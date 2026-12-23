import type { IncomingMessage, ServerResponse } from "node:http";
import { authorizeRequest } from "../src/billing.js";
import { clientIp, logEvent } from "../src/observability.js";
import { searchPermits } from "../src/engine.js";
import type { PermitCategory, SearchQuery } from "../src/schema.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const ip = clientIp(req);
  const auth = authorizeRequest(req.headers, ip);
  if (!auth.allowed) {
    const status = auth.statusCode ?? 402;
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(auth));
    logEvent(req, { route: "/v1/permits", status, eventType: "api_call", method: req.method, tier: auth.tier, quotaCounted: false });
    return;
  }
  const url = new URL(req.url ?? "/", "https://permitledger-lemon.vercel.app");
  const split = (v: string | null) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
  const query: SearchQuery = {
    metro: split(url.searchParams.get("metro")),
    state: split(url.searchParams.get("state")),
    category: split(url.searchParams.get("category")) as PermitCategory[] | undefined,
    min_valuation_usd: url.searchParams.get("min_valuation_usd") ? Number(url.searchParams.get("min_valuation_usd")) : undefined,
    since_date: url.searchParams.get("since_date") ?? undefined,
    keyword: url.searchParams.get("keyword") ?? undefined,
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : 25,
  };
  const result = await searchPermits(query);
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(result));
  logEvent(req, { route: "/v1/permits", status: 200, eventType: "api_call", method: req.method, tier: auth.tier, quotaCounted: auth.tier !== "rapidapi" });
}
