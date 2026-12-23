import type { IncomingMessage, ServerResponse } from "node:http";
import { listMetros } from "../src/engine.js";

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "https://permitledger-lemon.vercel.app");
  const metros = listMetros(url.searchParams.get("state") ?? undefined);
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify({ count: metros.length, metros }));
}
