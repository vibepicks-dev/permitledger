import type { IncomingMessage, ServerResponse } from "node:http";
import { listMetros } from "../src/engine.js";

export default function handler(_req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ status: "ok", service: "permitledger", metros_supported: listMetros().length, timestamp: new Date().toISOString() }));
}
