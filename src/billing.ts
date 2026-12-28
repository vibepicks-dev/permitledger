import crypto from "node:crypto";

export interface AuthResult {
  allowed: boolean;
  statusCode?: number;
  tier: "rapidapi" | "paid" | "free";
  remaining?: number;
  error?: string;
  checkoutUrls?: ReturnType<typeof getCheckoutUrls>;
}

interface KeyRecord {
  plan: "starter" | "growth";
  monthlyLimit: number;
  used: number;
  createdAt: string;
}

const FREE_DAILY_LIMIT = Number(process.env.PERMITLEDGER_FREE_DAILY_LIMIT ?? 50);
const freeUsageByIpDay = new Map<string, number>();
const apiKeys = new Map<string, KeyRecord>();

// Optional pre-provisioned API keys via env (comma-separated)
for (const k of (process.env.PERMITLEDGER_API_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
  apiKeys.set(k, { plan: "growth", monthlyLimit: 50_000, used: 0, createdAt: new Date().toISOString() });
}

export const RAPIDAPI_LISTING_URL = "https://rapidapi.com/permitledger/api/permitledger-us-building-permits2";
export const APIFY_STORE_URL = "https://apify.com/permitledger/permitledger-us-building-permits";

/**
 * Upgrade links returned with 402 responses. When Stripe payment links are not
 * configured, fall back to the live RapidAPI listing (API plans) and Apify
 * Store (pay-per-event) instead of an in-page anchor.
 */
export function getCheckoutUrls() {
  return {
    starter_79_mo: process.env.STRIPE_STARTER_PAYMENT_LINK || RAPIDAPI_LISTING_URL,
    growth_199_mo: process.env.STRIPE_GROWTH_PAYMENT_LINK || RAPIDAPI_LISTING_URL,
    rapidapi: RAPIDAPI_LISTING_URL,
    apify: APIFY_STORE_URL,
    pricing: "https://permitledger-lemon.vercel.app/#pricing",
  };
}

export function provisionApiKey(plan: "starter" | "growth", seed?: string): { key: string; record: KeyRecord } {
  const token = seed
    ? crypto.createHash("sha256").update(seed).digest("hex").slice(0, 32)
    : crypto.randomBytes(16).toString("hex");
  const key = `pl_${plan === "growth" ? "live_g_" : "live_s_"}${token}`;
  const existing = apiKeys.get(key);
  if (existing) return { key, record: existing };
  const record: KeyRecord = {
    plan,
    monthlyLimit: plan === "growth" ? 50_000 : 10_000,
    used: 0,
    createdAt: new Date().toISOString(),
  };
  apiKeys.set(key, record);
  return { key, record };
}

/**
 * @param meter When false (e.g. MCP discovery/handshake probes), credentials are
 * still validated but the free-tier per-IP daily quota and paid monthly counters
 * are neither checked for exhaustion nor decremented.
 */
export function authorizeRequest(
  headers: Record<string, string | string[] | undefined>,
  clientIp = "unknown",
  meter = true
): AuthResult {
  const getHeader = (name: string): string | undefined => {
    const val = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(val) ? val[0] : val;
  };

  // 1. RapidAPI proxy authentication
  const expectedRapidSecret = process.env.RAPIDAPI_PROXY_SECRET;
  const incomingRapidSecret = getHeader("x-rapidapi-proxy-secret");
  if (expectedRapidSecret && incomingRapidSecret && incomingRapidSecret === expectedRapidSecret) {
    return { allowed: true, tier: "rapidapi" };
  }

  // 2. Bearer API key authentication
  const authHeader = getHeader("authorization") ?? "";
  const apiKeyHeader = getHeader("x-api-key");
  const rawKey = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : apiKeyHeader?.trim();
  if (rawKey) {
    const rec = apiKeys.get(rawKey);
    if (!rec) {
      return {
        allowed: false,
        statusCode: 401,
        tier: "paid",
        error: "Invalid PermitLedger API key.",
      };
    }
    if (meter && rec.used >= rec.monthlyLimit) {
      return {
        allowed: false,
        statusCode: 402,
        tier: "paid",
        remaining: 0,
        error: "Monthly PermitLedger quota reached. Upgrade your plan to continue.",
        checkoutUrls: getCheckoutUrls(),
      };
    }
    if (meter) rec.used += 1;
    return { allowed: true, tier: "paid", remaining: rec.monthlyLimit - rec.used };
  }

  // 3. Free tier per-IP daily metering
  const dayKey = `${clientIp}:${new Date().toISOString().slice(0, 10)}`;
  const used = freeUsageByIpDay.get(dayKey) ?? 0;
  if (!meter) {
    return { allowed: true, tier: "free", remaining: Math.max(0, FREE_DAILY_LIMIT - used) };
  }
  if (used >= FREE_DAILY_LIMIT) {
    return {
      allowed: false,
      statusCode: 402,
      tier: "free",
      remaining: 0,
      error: `Free daily limit (${FREE_DAILY_LIMIT} calls/day) reached. To keep going, subscribe to PermitLedger Starter ($79/mo) or Growth ($199/mo) on RapidAPI, or pay per record on Apify with no monthly subscription ($0.03 per permit record + $0.01 per run). Links: see checkoutUrls.`,
      checkoutUrls: getCheckoutUrls(),
    };
  }
  freeUsageByIpDay.set(dayKey, used + 1);
  return { allowed: true, tier: "free", remaining: FREE_DAILY_LIMIT - (used + 1) };
}

export function verifyStripeSignature(rawBody: string, sigHeader: string, secret: string): boolean {
  const parts = Object.fromEntries(
    sigHeader.split(",").map((kv) => {
      const [k, v] = kv.split("=");
      return [k?.trim(), v?.trim()];
    })
  );
  const timestamp = parts.t;
  const sig = parts.v1;
  if (!timestamp || !sig) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function resetBillingStateForTests(): void {
  freeUsageByIpDay.clear();
  apiKeys.clear();
}
