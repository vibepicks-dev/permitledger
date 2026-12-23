import { describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { fetchMetroPermits, searchPermits } from "../src/engine.js";
import { METRO_CONNECTORS } from "../src/metros.js";
import { createPermitLedgerServer } from "../src/local-server.js";

describe("Live verification of all 23 US municipal permit portals", () => {
  it("fetches real 2026 normalized permits from every supported metro", async () => {
    const results = await Promise.all(
      METRO_CONNECTORS.map(async (c) => {
        const permits = await fetchMetroPermits(c, { limit: 5, timeoutMs: 15_000 });
        const newest = permits
          .map((p) => p.issued_date)
          .filter((d): d is string => Boolean(d))
          .sort()
          .pop() ?? null;
        return {
          id: c.id,
          name: c.name,
          engine: c.portal_engine,
          count: permits.length,
          newest,
          sample: permits[0] ?? null,
        };
      })
    );

    console.log("\n=== LIVE 23-METRO VERIFICATION TABLE ===");
    for (const r of results) {
      console.log(`${r.id} | ${r.name} | ${r.engine} | count=${r.count} | newest=${r.newest}`);
    }

    for (const r of results) {
      expect(r.count, `Expected permits from ${r.id}`).toBeGreaterThan(0);
      expect(r.newest, `Expected 2026 issued_date from ${r.id}`).toMatch(/^2026-/);
    }
  }, 60_000);

  it("serves live REST API & MCP JSON-RPC requests locally", async () => {
    const server = createPermitLedgerServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const health = await fetch(`${base}/health`).then((r) => r.json() as Promise<{ status: string; metros_supported: number }>);
      expect(health.status).toBe("ok");
      expect(health.metros_supported).toBe(23);

      const permitsRes = await fetch(`${base}/v1/permits?metro=austin,chicago&limit=4`).then(
        (r) => r.json() as Promise<{ permits: unknown[]; meta: { total_returned: number } }>
      );
      expect(permitsRes.permits.length).toBeGreaterThan(0);

      const statsRes = await fetch(`${base}/v1/stats?metro=boston&sample_size=10`).then(
        (r) => r.json() as Promise<{ sample_size: number; newest_issued_date: string }>
      );
      expect(statsRes.sample_size).toBeGreaterThan(0);
      expect(statsRes.newest_issued_date).toMatch(/^2026-/);

      const mcpRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: { name: "search_permits", arguments: { metro: "chicago", limit: 3 } },
        }),
      }).then((r) => r.json() as Promise<{ result: { content: { text: string }[] } }>);
      const mcpData = JSON.parse(mcpRes.result.content[0].text) as { permits: unknown[] };
      expect(mcpData.permits.length).toBeGreaterThan(0);

      // Print 2 live normalized permits for verification
      const sampleSearch = await searchPermits({ metro: ["chicago", "austin"], min_valuation_usd: 25000, limit: 2 });
      console.log("\n=== SAMPLE LIVE NORMALIZED PERMITS ===");
      console.log(JSON.stringify(sampleSearch.permits, null, 2));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 45_000);
});
