import type { IncomingMessage, ServerResponse } from "node:http";
import { authorizeRequest } from "../src/billing.js";
import { getMetroStats } from "../src/engine.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "unknown").split(",")[0].trim();
  const auth = authorizeRequest(req.headers, ip);
  if (!auth.allowed) {
    res.writeHead(auth.statusCode ?? 402, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(auth));
    return;
  }
  const url = new URL(req.url ?? "/", "https://permitledger-lemon.vercel.app");
  const metro = url.searchParams.get("metro");
  if (!metro) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Missing required query param: metro" }));
    return;
  }
  const stats = await getMetroStats(metro, Number(url.searchParams.get("sample_size") ?? 50));
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(stats));
}
