import type { IncomingMessage, ServerResponse } from "node:http";
import { authorizeRequest } from "../src/billing.js";
import { clientIp, logEvent } from "../src/observability.js";
import { getMetroStats } from "../src/engine.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const ip = clientIp(req);
  const auth = authorizeRequest(req.headers, ip);
  if (!auth.allowed) {
    const status = auth.statusCode ?? 402;
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(auth));
    logEvent(req, { route: "/v1/stats", status, eventType: "api_call", method: req.method, tier: auth.tier, quotaCounted: false });
    return;
  }
  const url = new URL(req.url ?? "/", "https://permitledger-lemon.vercel.app");
  const metro = url.searchParams.get("metro");
  if (!metro) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Missing required query param: metro" }));
    logEvent(req, { route: "/v1/stats", status: 400, eventType: "api_call", method: req.method, tier: auth.tier });
    return;
  }
  const stats = await getMetroStats(metro, Number(url.searchParams.get("sample_size") ?? 50));
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(stats));
  logEvent(req, { route: "/v1/stats", status: 200, eventType: "api_call", method: req.method, tier: auth.tier, quotaCounted: auth.tier !== "rapidapi" });
}
