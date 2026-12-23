import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";

/**
 * Structured JSON logging for funnel + API routes.
 * Never logs API keys, secrets, request bodies, query strings, or raw IPs.
 */
export type EventType = "page_view" | "api_call" | "mcp_probe" | "mcp_call" | "mcp_batch" | "mcp_error" | "webhook";

const IP_SALT = process.env.PERMITLEDGER_LOG_SALT ?? "permitledger-log-v1";

export function clientIp(req: IncomingMessage): string {
  return String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "unknown").split(",")[0].trim();
}

/** Short salted hash so repeat visitors can be counted without storing raw IPs. */
export function hashIp(ip: string): string {
  return crypto.createHash("sha256").update(IP_SALT + ":" + ip).digest("hex").slice(0, 16);
}

function headerStr(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s ? s.slice(0, 200) : undefined;
}

function referrerHost(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s) return undefined;
  try {
    return new URL(s).host;
  } catch {
    return undefined;
  }
}

export interface LogFields {
  route: string;
  status: number;
  eventType: EventType;
  method?: string;
  tier?: string;
  quotaCounted?: boolean;
  mcpMethod?: string;
  tool?: string;
  [key: string]: unknown;
}

export function logEvent(req: IncomingMessage, fields: LogFields): void {
  try {
    const entry = {
      ts: new Date().toISOString(),
      level: "info",
      service: "permitledger",
      ...fields,
      ipHash: hashIp(clientIp(req)),
      ua: headerStr(req.headers["user-agent"]),
      referrerHost: referrerHost(req.headers["referer"]),
      hasApiKey: Boolean(req.headers["authorization"] || req.headers["x-api-key"]),
      viaRapidApi: Boolean(req.headers["x-rapidapi-proxy-secret"]),
    };
    console.log(JSON.stringify(entry));
  } catch {
    // logging must never break a request
  }
}

const MCP_PROBE_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "tools/list",
  "ping",
  "resources/list",
  "resources/templates/list",
  "prompts/list",
]);

export function isMcpProbeMethod(method: unknown): boolean {
  return typeof method === "string" && (MCP_PROBE_METHODS.has(method) || method.startsWith("notifications/"));
}

/**
 * Classify a parsed JSON-RPC body. Only bodies that contain at least one
 * tools/call are billable ("mcp_call"); discovery/handshake traffic is a probe
 * and never consumes the free-tier quota.
 */
export function classifyMcpBody(parsed: unknown): { eventType: EventType; billable: boolean; mcpMethod?: string; tool?: string } {
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const methods = items.map((i) => (i && typeof i === "object" ? (i as { method?: unknown }).method : undefined));
  const calls = items.filter((i) => i && typeof i === "object" && (i as { method?: unknown }).method === "tools/call") as {
    params?: { name?: unknown };
  }[];
  if (calls.length > 0) {
    const tool = typeof calls[0].params?.name === "string" ? (calls[0].params!.name as string).slice(0, 64) : undefined;
    return { eventType: items.length > 1 ? "mcp_batch" : "mcp_call", billable: true, mcpMethod: "tools/call", tool };
  }
  const first = typeof methods[0] === "string" ? (methods[0] as string).slice(0, 64) : undefined;
  return { eventType: "mcp_probe", billable: false, mcpMethod: items.length > 1 ? "batch:" + methods.length : first };
}
