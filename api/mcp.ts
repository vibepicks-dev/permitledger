import type { IncomingMessage, ServerResponse } from "node:http";
import { authorizeRequest, type AuthResult } from "../src/billing.js";
import { readRawBody } from "../src/body.js";
import { handleMcpRequest, type JsonRpcRequest } from "../src/mcp.js";
import { classifyMcpBody, clientIp, logEvent, type EventType } from "../src/observability.js";

function quotaHeaders(auth: AuthResult | null, counted: boolean): Record<string, string> {
  const h: Record<string, string> = { "X-PermitLedger-Quota-Counted": counted ? "1" : "0" };
  if (auth?.tier) h["X-PermitLedger-Tier"] = auth.tier;
  if (auth?.remaining !== undefined) h["X-PermitLedger-Free-Remaining"] = String(auth.remaining);
  return h;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-RapidAPI-Proxy-Secret, Mcp-Session-Id, MCP-Protocol-Version");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "X-PermitLedger-Quota-Counted, X-PermitLedger-Tier, X-PermitLedger-Free-Remaining");
  const ip = clientIp(req);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "POST") {
    // GET/HEAD etc. are discovery probes (e.g. SSE stream attempts): never metered.
    res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "POST, OPTIONS", ...quotaHeaders(null, false) });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Use POST with a JSON-RPC 2.0 body (initialize, tools/list, tools/call)." } }));
    logEvent(req, { route: "/mcp", status: 405, eventType: "mcp_probe", method: req.method, quotaCounted: false });
    return;
  }

  // Read and classify the body BEFORE authorizing so discovery probes are not metered.
  let parsed: JsonRpcRequest | JsonRpcRequest[] | undefined;
  let parseError = false;
  try {
    parsed = JSON.parse(await readRawBody(req)) as JsonRpcRequest | JsonRpcRequest[];
  } catch {
    parseError = true;
  }
  const cls = parseError ? { eventType: "mcp_error" as EventType, billable: false, mcpMethod: undefined, tool: undefined } : classifyMcpBody(parsed);
  const billable = cls.billable;

  const auth = authorizeRequest(req.headers, ip, billable);
  const counted = billable && auth.allowed && auth.tier !== "rapidapi";
  const base = { route: "/mcp", eventType: cls.eventType, method: req.method, mcpMethod: cls.mcpMethod, tool: cls.tool, tier: auth.tier, quotaCounted: counted };

  if (!auth.allowed) {
    const status = auth.statusCode ?? 402;
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...quotaHeaders(auth, false) });
    res.end(JSON.stringify(auth));
    logEvent(req, { ...base, status, quotaCounted: false });
    return;
  }
  if (parseError) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8", ...quotaHeaders(auth, false) });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
    logEvent(req, { ...base, status: 400 });
    return;
  }
  if (Array.isArray(parsed)) {
    const out = await Promise.all(parsed.map((r) => handleMcpRequest(r)));
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", ...quotaHeaders(auth, counted) });
    res.end(JSON.stringify(out));
    logEvent(req, { ...base, status: 200 });
    return;
  }
  const single = parsed as JsonRpcRequest;
  const rpcRes = await handleMcpRequest(single);
  if (!single || typeof single !== "object" || single.id === undefined) {
    res.writeHead(202, quotaHeaders(auth, counted));
    res.end();
    logEvent(req, { ...base, status: 202 });
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", ...quotaHeaders(auth, counted) });
  res.end(JSON.stringify(rpcRes));
  logEvent(req, { ...base, status: 200 });
}
