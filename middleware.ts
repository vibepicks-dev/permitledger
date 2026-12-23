import crypto from "node:crypto";
import { next } from "@vercel/functions/middleware";

/**
 * Routing Middleware: structured page_view logging for the static funnel pages
 * (/, /llms.txt, /openapi.json), which are served from public/ and would
 * otherwise produce no function logs. Logs a salted IP hash, never the raw IP.
 */
export const config = {
  matcher: ["/", "/index.html", "/llms.txt", "/openapi.json"],
};

const IP_SALT = process.env.PERMITLEDGER_LOG_SALT ?? "permitledger-log-v1";

function referrerHost(s: string | null): string | undefined {
  if (!s) return undefined;
  try {
    return new URL(s).host;
  } catch {
    return undefined;
  }
}

export default function middleware(request: Request) {
  try {
    const url = new URL(request.url);
    const ip = (request.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "info",
        service: "permitledger",
        route: url.pathname === "/index.html" ? "/" : url.pathname,
        status: 200,
        eventType: "page_view",
        method: request.method,
        ipHash: crypto.createHash("sha256").update(IP_SALT + ":" + ip).digest("hex").slice(0, 16),
        ua: request.headers.get("user-agent")?.slice(0, 200) ?? undefined,
        referrerHost: referrerHost(request.headers.get("referer")),
        utmSource: url.searchParams.get("utm_source")?.slice(0, 64) ?? undefined,
      })
    );
  } catch {
    // never block a page view because of logging
  }
  return next();
}
