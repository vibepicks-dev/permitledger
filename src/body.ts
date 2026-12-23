import type { IncomingMessage } from "node:http";

type WithBody = IncomingMessage & { body?: unknown };

/**
 * Read the raw request body. Vercel's Node runtime may pre-parse JSON bodies
 * onto req.body (consuming the stream), so prefer that when present.
 */
export async function readRawBody(req: IncomingMessage): Promise<string> {
  const pre = (req as WithBody).body;
  if (pre !== undefined && pre !== null) {
    if (typeof pre === "string") return pre;
    if (Buffer.isBuffer(pre)) return pre.toString("utf8");
    return JSON.stringify(pre);
  }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString("utf8");
}
