import type { IncomingMessage, ServerResponse } from "node:http";
import { listMetros } from "../src/engine.js";
import { logEvent } from "../src/observability.js";

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "https://permitledger-lemon.vercel.app");
  const metros = listMetros(url.searchParams.get("state") ?? undefined);
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify({ count: metros.length, metros }));
  logEvent(req, { route: "/v1/metros", status: 200, eventType: "api_call", method: req.method, count: metros.length });
}
