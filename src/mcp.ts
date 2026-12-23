import { getMetroStats, listMetros, searchPermits } from "./engine.js";
import { PERMIT_CATEGORIES, type PermitCategory } from "./schema.js";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export const MCP_TOOLS = [
  {
    name: "search_permits",
    description:
      "Search live normalized US municipal building permits across 23 major metros (NYC, LA, Chicago, Philadelphia, Dallas, San Antonio, Austin, Seattle, San Francisco, Boston, and more). Filter by metro, state, trade category, minimum valuation, date, or keyword.",
    inputSchema: {
      type: "object",
      properties: {
        metro: {
          oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
          description: "Metro ID(s) from list_metros (e.g. 'austin', 'chicago', 'nyc'). Omit for all metros.",
        },
        state: {
          oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
          description: "2-letter US state code(s) (e.g. 'TX', 'CA', 'IL').",
        },
        category: {
          oneOf: [
            { type: "string", enum: [...PERMIT_CATEGORIES] },
            { type: "array", items: { type: "string", enum: [...PERMIT_CATEGORIES] } },
          ],
          description: "Normalized trade/project category.",
        },
        min_valuation_usd: {
          type: "number",
          description: "Minimum declared project valuation in USD (e.g. 50000).",
        },
        since_date: {
          type: "string",
          description: "ISO date lower bound YYYY-MM-DD (e.g. '2026-12-01').",
        },
        keyword: {
          type: "string",
          description: "Case-insensitive keyword match across description, raw type, address, and contractor.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          default: 25,
          description: "Max number of permits to return (1–500).",
        },
      },
    },
  },
  {
    name: "list_metros",
    description: "List all 23 live-verified US municipal open-data building permit metros supported by PermitLedger.",
    inputSchema: {
      type: "object",
      properties: {
        state: { type: "string", description: "Optional 2-letter US state code filter (e.g. 'CA', 'TX')." },
      },
    },
  },
  {
    name: "get_metro_stats",
    description: "Return live permit volume, newest issued date, valuation totals, and trade-category breakdown for one supported metro.",
    inputSchema: {
      type: "object",
      properties: {
        metro: { type: "string", description: "Metro ID from list_metros (e.g. 'austin', 'chicago', 'boston')." },
        sample_size: { type: "integer", minimum: 5, maximum: 200, default: 50 },
      },
      required: ["metro"],
    },
  },
] as const;

export async function handleMcpRequest(req: JsonRpcRequest): Promise<JsonRpcResponse> {
  const id = req.id ?? null;
  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } };
  }

  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "permitledger-mcp", version: "1.0.0" },
      },
    };
  }

  if (req.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }

  if (req.method === "tools/call") {
    const name = String(req.params?.name ?? "");
    const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
    try {
      if (name === "list_metros") {
        const metros = listMetros(typeof args.state === "string" ? args.state : undefined);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ count: metros.length, metros }, null, 2) }],
          },
        };
      }
      if (name === "get_metro_stats") {
        if (typeof args.metro !== "string" || !args.metro.trim()) {
          return { jsonrpc: "2.0", id, error: { code: -32602, message: "Missing required argument: metro" } };
        }
        const sampleSize = typeof args.sample_size === "number" ? args.sample_size : 50;
        const stats = await getMetroStats(args.metro, sampleSize);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(stats, null, 2) }],
          },
        };
      }
      if (name === "search_permits") {
        const data = await searchPermits({
          metro: args.metro as string | string[] | undefined,
          state: args.state as string | string[] | undefined,
          category: args.category as PermitCategory | PermitCategory[] | undefined,
          min_valuation_usd: typeof args.min_valuation_usd === "number" ? args.min_valuation_usd : undefined,
          since_date: typeof args.since_date === "string" ? args.since_date : undefined,
          keyword: typeof args.keyword === "string" ? args.keyword : undefined,
          limit: typeof args.limit === "number" ? args.limit : 25,
        });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          },
        };
      }
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: ${name}` } };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${req.method}` } };
}
