import crypto from "node:crypto";
import { describe, expect, it, beforeEach } from "vitest";
import { classifyPermit } from "../src/classifier.js";
import {
  cleanZip,
  deduplicatePermits,
  normalizeDate,
  parseValuation,
} from "../src/utils.js";
import {
  authorizeRequest,
  provisionApiKey,
  resetBillingStateForTests,
  verifyStripeSignature,
} from "../src/billing.js";
import { handleMcpRequest } from "../src/mcp.js";
import { listMetros } from "../src/engine.js";
import type { NormalizedPermit } from "../src/schema.js";

describe("PermitLedger trade classifier", () => {
  it("classifies all core trade categories deterministically", () => {
    expect(classifyPermit("Building", "Install 12kW rooftop solar PV array")).toBe("solar");
    expect(classifyPermit("Reroof", "Tear off and replace asphalt shingle roof")).toBe("roofing");
    expect(classifyPermit("Mechanical", "Replace 3-ton heat pump HVAC condenser")).toBe("hvac");
    expect(classifyPermit("Electrical", "200 amp panel upgrade and EV charger")).toBe("electrical");
    expect(classifyPermit("Plumbing", "Install tankless water heater and sewer line")).toBe("plumbing");
    expect(classifyPermit("Building", "Detached 650 sqft accessory dwelling unit (ADU)")).toBe("adu");
    expect(classifyPermit("Wrecking", "Full demolition of existing garage")).toBe("demolition");
    expect(classifyPermit("Building", "New single family residence ground up")).toBe("new_construction");
    expect(classifyPermit("Commercial", "Office tenant improvement suite 400")).toBe("commercial");
    expect(classifyPermit("Alteration", "Kitchen and master bathroom remodel")).toBe("remodel");
    expect(classifyPermit("Misc", "Temporary fence permit")).toBe("other");
  });
});

describe("Normalization utilities", () => {
  it("normalizes dates and rejects bogus future typo dates", () => {
    expect(normalizeDate("2026-12-21T16:56:34.000")).toBe("2026-12-21");
    expect(normalizeDate("12/01/26")).toBe("2026-12-01");
    expect(normalizeDate("04/02/2026")).toBe("2026-04-02");
    expect(normalizeDate("2099-05-03T00:00:00")).toBeNull();
    expect(normalizeDate("2206-08-19T00:00:00")).toBeNull();
  });

  it("parses valuations and zip codes cleanly", () => {
    expect(parseValuation("$185,500.50")).toBe(185500.5);
    expect(parseValuation("0")).toBe(0);
    expect(parseValuation("N/A")).toBeNull();
    expect(cleanZip("78701-1234")).toBe("78701");
    expect(cleanZip("invalid")).toBeNull();
  });

  it("deduplicates permits keeping the richer record", () => {
    const base: NormalizedPermit = {
      id: "austin:bp-123",
      metro: "austin",
      city: "Austin",
      state: "TX",
      zip: "78701",
      permit_number: "BP-123",
      status: "Issued",
      issued_date: "2026-12-20",
      applied_date: null,
      category: "solar",
      raw_type: "Solar",
      address: "100 Main St",
      valuation_usd: null,
      contractor_name: null,
      contractor_license: null,
      owner_or_applicant: null,
      description: "Solar PV",
      latitude: null,
      longitude: null,
      source_portal: "Austin Open Data",
      source_url: "https://data.austintexas.gov/resource/3syk-w9eu.json",
    };
    const richer = { ...base, valuation_usd: 45000, contractor_name: "SunWorks LLC" };
    const { items, deduplicatedCount } = deduplicatePermits([base, richer]);
    expect(items).toHaveLength(1);
    expect(deduplicatedCount).toBe(1);
    expect(items[0].valuation_usd).toBe(45000);
    expect(items[0].contractor_name).toBe("SunWorks LLC");
  });
});

describe("Billing, RapidAPI & Stripe webhook auth", () => {
  beforeEach(() => resetBillingStateForTests());

  it("provisions Bearer keys and validates RapidAPI secret", () => {
    const { key } = provisionApiKey("starter", "cs_test_123");
    expect(key.startsWith("pl_live_s_")).toBe(true);
    const ok = authorizeRequest({ authorization: `Bearer ${key}` }, "1.2.3.4");
    expect(ok.allowed).toBe(true);
    expect(ok.tier).toBe("paid");

    const bad = authorizeRequest({ authorization: "Bearer pl_invalid" }, "1.2.3.4");
    expect(bad.allowed).toBe(false);
    expect(bad.statusCode).toBe(401);

    process.env.RAPIDAPI_PROXY_SECRET = "rapid_secret_xyz";
    const rapid = authorizeRequest({ "x-rapidapi-proxy-secret": "rapid_secret_xyz" }, "1.2.3.4");
    expect(rapid.allowed).toBe(true);
    expect(rapid.tier).toBe("rapidapi");
    delete process.env.RAPIDAPI_PROXY_SECRET;
  });

  it("verifies Stripe HMAC-SHA256 webhook signatures", () => {
    const secret = "whsec_test_123";
    const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_1", amount_total: 19900 } } });
    const ts = "1734900000";
    const sig = crypto.createHmac("sha256", secret).update(`${ts}.${payload}`).digest("hex");
    expect(verifyStripeSignature(payload, `t=${ts},v1=${sig}`, secret)).toBe(true);
    expect(verifyStripeSignature(payload, `t=${ts},v1=deadbeef`, secret)).toBe(false);
  });
});

describe("MCP protocol & metro registry", () => {
  it("lists all 23 metros and responds to initialize + tools/list + list_metros", async () => {
    expect(listMetros()).toHaveLength(23);
    const init = await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe("permitledger-mcp");

    const tools = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const toolNames = ((tools.result as { tools: { name: string }[] }).tools).map((t) => t.name);
    expect(toolNames).toEqual(["search_permits", "list_metros", "get_metro_stats"]);

    const txMetros = await handleMcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_metros", arguments: { state: "TX" } },
    });
    const text = (txMetros.result as { content: { text: string }[] }).content[0].text;
    const parsed = JSON.parse(text) as { count: number };
    expect(parsed.count).toBe(4);
  });
});

describe("v1.1: MCP probe classification, quota metering, checkout fallbacks", () => {
  beforeEach(() => resetBillingStateForTests());

  it("classifies discovery methods as unmetered probes and tools/call as billable", async () => {
    const { classifyMcpBody } = await import("../src/observability.js");
    for (const m of ["initialize", "notifications/initialized", "tools/list", "ping", "resources/list", "prompts/list"]) {
      const c = classifyMcpBody({ jsonrpc: "2.0", id: 1, method: m });
      expect(c.eventType).toBe("mcp_probe");
      expect(c.billable).toBe(false);
    }
    const call = classifyMcpBody({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_metros" } });
    expect(call.eventType).toBe("mcp_call");
    expect(call.billable).toBe(true);
    expect(call.tool).toBe("list_metros");
    expect(classifyMcpBody([{ jsonrpc: "2.0", method: "tools/list" }, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "x" } }]).billable).toBe(true);
  });

  it("does not decrement the free tier when meter=false", () => {
    for (let i = 0; i < 200; i++) {
      const probe = authorizeRequest({}, "9.9.9.9", false);
      expect(probe.allowed).toBe(true);
      expect(probe.remaining).toBe(50);
    }
    const first = authorizeRequest({}, "9.9.9.9");
    expect(first.remaining).toBe(49);
  });

  it("explains RapidAPI subscriptions and the Apify pay-per-record option in the free-limit 402", () => {
    for (let i = 0; i < 50; i++) {
      expect(authorizeRequest({}, "7.7.7.7").allowed).toBe(true);
    }
    const blocked = authorizeRequest({}, "7.7.7.7");
    expect(blocked.allowed).toBe(false);
    expect(blocked.statusCode).toBe(402);
    expect(blocked.tier).toBe("free");
    expect(blocked.error).toBe(
      "Free daily limit (50 calls/day) reached. To keep going, subscribe to PermitLedger Starter ($79/mo) or Growth ($199/mo) on RapidAPI, or pay per record on Apify with no monthly subscription ($0.03 per permit record + $0.01 per run). Links: see checkoutUrls."
    );
    for (const phrase of ["Starter ($79/mo)", "Growth ($199/mo)", "RapidAPI", "Apify", "$0.03 per permit record", "$0.01 per run", "no monthly subscription", "checkoutUrls"]) {
      expect(blocked.error).toContain(phrase);
    }
    expect(blocked.error).not.toMatch(/jed|j cox/i);
    expect(blocked.checkoutUrls?.rapidapi).toContain("rapidapi.com/permitledger/");
    expect(blocked.checkoutUrls?.apify).toContain("apify.com/permitledger/");
  });

  it("falls back to RapidAPI/Apify URLs when Stripe payment links are unset", async () => {
    const { getCheckoutUrls } = await import("../src/billing.js");
    delete process.env.STRIPE_STARTER_PAYMENT_LINK;
    delete process.env.STRIPE_GROWTH_PAYMENT_LINK;
    const u = getCheckoutUrls();
    expect(u.starter_79_mo).toContain("rapidapi.com/permitledger/");
    expect(u.growth_199_mo).toContain("rapidapi.com/permitledger/");
    expect(u.apify).toContain("apify.com/permitledger/");
  });
});
