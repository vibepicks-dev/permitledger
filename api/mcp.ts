import type { IncomingMessage, ServerResponse } from "node:http";
import { authorizeRequest } from "../src/billing.js";
import { readRawBody } from "../src/body.js";
import { handleMcpRequest, type JsonRpcRequest } from "../src/mcp.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-RapidAPI-Proxy-Secret, Mcp-Session-Id, MCP-Protocol-Version");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "POST, OPTIONS" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Use POST with a JSON-RPC 2.0 body (initialize, tools/list, tools/call)." } }));
    return;
  }
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "unknown").split(",")[0].trim();
  const auth = authorizeRequest(req.headers, ip);
  if (!auth.allowed) {
    res.writeHead(auth.statusCode ?? 402, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(auth));
    return;
  }
  let parsed: JsonRpcRequest | JsonRpcRequest[];
  try {
    parsed = JSON.parse(await readRawBody(req)) as JsonRpcRequest | JsonRpcRequest[];
  } catch {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
    return;
  }
  if (Array.isArray(parsed)) {
    const out = await Promise.all(parsed.map((r) => handleMcpRequest(r)));
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(out));
    return;
  }
  const rpcRes = await handleMcpRequest(parsed);
  if (parsed.id === undefined) {
    res.writeHead(202);
    res.end();
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(rpcRes));
}
