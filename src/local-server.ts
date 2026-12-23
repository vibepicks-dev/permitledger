import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { authorizeRequest, provisionApiKey, verifyStripeSignature } from "./billing.js";
import { getMetroStats, listMetros, searchPermits } from "./engine.js";
import { handleMcpRequest, type JsonRpcRequest } from "./mcp.js";
import type { PermitCategory, SearchQuery } from "./schema.js";

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key, X-RapidAPI-Proxy-Secret",
  });
  res.end(JSON.stringify(body, null, 2));
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString("utf8");
}

function parseQueryParams(url: URL): SearchQuery {
  const splitList = (v: string | null) =>
    v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const minValRaw = url.searchParams.get("min_valuation_usd");
  const limitRaw = url.searchParams.get("limit");
  return {
    metro: splitList(url.searchParams.get("metro")),
    state: splitList(url.searchParams.get("state")),
    category: splitList(url.searchParams.get("category")) as PermitCategory[] | undefined,
    min_valuation_usd: minValRaw !== null && minValRaw !== "" ? Number(minValRaw) : undefined,
    since_date: url.searchParams.get("since_date") ?? undefined,
    keyword: url.searchParams.get("keyword") ?? undefined,
    limit: limitRaw !== null && limitRaw !== "" ? Number(limitRaw) : 25,
  };
}

export function createPermitLedgerServer() {
  const rootDir = process.cwd();
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const method = req.method ?? "GET";

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key, X-RapidAPI-Proxy-Secret",
      });
      res.end();
      return;
    }

    if (url.pathname === "/health") {
      return sendJson(res, 200, {
        status: "ok",
        service: "permitledger",
        metros_supported: listMetros().length,
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === "/v1/metros") {
      const state = url.searchParams.get("state") ?? undefined;
      const metros = listMetros(state);
      return sendJson(res, 200, { count: metros.length, metros });
    }

    if (url.pathname === "/v1/stats") {
      const auth = authorizeRequest(req.headers, req.socket.remoteAddress ?? "local");
      if (!auth.allowed) return sendJson(res, auth.statusCode ?? 402, auth);
      const metro = url.searchParams.get("metro");
      if (!metro) return sendJson(res, 400, { error: "Missing required query param: metro" });
      try {
        const sample = Number(url.searchParams.get("sample_size") ?? 50);
        const stats = await getMetroStats(metro, sample);
        return sendJson(res, 200, stats);
      } catch (err) {
        return sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (url.pathname === "/v1/permits") {
      const auth = authorizeRequest(req.headers, req.socket.remoteAddress ?? "local");
      if (!auth.allowed) return sendJson(res, auth.statusCode ?? 402, auth);
      try {
        let query: SearchQuery;
        if (method === "POST") {
          const raw = await readBody(req);
          query = raw ? (JSON.parse(raw) as SearchQuery) : {};
        } else {
          query = parseQueryParams(url);
        }
        const data = await searchPermits(query);
        return sendJson(res, 200, data);
      } catch (err) {
        return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (url.pathname === "/mcp" && method === "POST") {
      const auth = authorizeRequest(req.headers, req.socket.remoteAddress ?? "local");
      if (!auth.allowed) return sendJson(res, auth.statusCode ?? 402, auth);
      try {
        const raw = await readBody(req);
        const rpcReq = JSON.parse(raw) as JsonRpcRequest;
        const rpcRes = await handleMcpRequest(rpcReq);
        return sendJson(res, 200, rpcRes);
      } catch (err) {
        return sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" },
        });
      }
    }

    if (url.pathname === "/stripe/webhook" && method === "POST") {
      const raw = await readBody(req);
      const secret = process.env.STRIPE_WEBHOOK_SECRET;
      const sig = String(req.headers["stripe-signature"] ?? "");
      if (secret && !verifyStripeSignature(raw, sig, secret)) {
        return sendJson(res, 400, { error: "Invalid Stripe signature" });
      }
      const event = JSON.parse(raw) as { type?: string; data?: { object?: { id?: string; amount_total?: number } } };
      if (event.type === "checkout.session.completed") {
        const sessionId = event.data?.object?.id ?? "unknown";
        const amount = event.data?.object?.amount_total ?? 7900;
        const plan = amount >= 19900 ? "growth" : "starter";
        const provisioned = provisionApiKey(plan, sessionId);
        return sendJson(res, 200, { received: true, plan, key_prefix: provisioned.key.slice(0, 12) + "..." });
      }
      return sendJson(res, 200, { received: true, ignored: event.type ?? "unknown" });
    }

    if (url.pathname === "/openapi.json") {
      const fp = path.join(rootDir, "openapi.json");
      if (fs.existsSync(fp)) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(fs.readFileSync(fp, "utf8"));
        return;
      }
    }

    if (url.pathname === "/llms.txt") {
      const fp = path.join(rootDir, "web", "llms.txt");
      if (fs.existsSync(fp)) {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(fs.readFileSync(fp, "utf8"));
        return;
      }
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      const fp = path.join(rootDir, "web", "index.html");
      if (fs.existsSync(fp)) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(fs.readFileSync(fp, "utf8"));
        return;
      }
    }

    return sendJson(res, 404, { error: "Not found" });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createPermitLedgerServer();
  server.listen(port, () => {
    console.log(`PermitLedger server listening on http://localhost:${port}`);
  });
}
