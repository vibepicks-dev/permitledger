import type { IncomingMessage, ServerResponse } from "node:http";
import { readRawBody } from "../src/body.js";
import { provisionApiKey, verifyStripeSignature } from "../src/billing.js";

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "Method not allowed" });
  }
  // Fail closed: never process a webhook unless a signing secret is configured
  // and the Stripe signature verifies.
  const secret = (process.env.STRIPE_WEBHOOK_SECRET ?? "").trim();
  if (!secret) {
    return send(res, 503, { error: "Webhook verification not configured" });
  }
  const raw = await readRawBody(req);
  const sig = String(req.headers["stripe-signature"] ?? "");
  if (!verifyStripeSignature(raw, sig, secret)) {
    return send(res, 400, { error: "Invalid Stripe signature" });
  }
  let event: { type?: string; data?: { object?: { id?: string; amount_total?: number } } };
  try {
    event = JSON.parse(raw);
  } catch {
    return send(res, 400, { error: "Invalid JSON" });
  }
  if (event.type === "checkout.session.completed") {
    const plan = (event.data?.object?.amount_total ?? 7900) >= 19900 ? "growth" : "starter";
    const { key } = provisionApiKey(plan, event.data?.object?.id);
    return send(res, 200, { received: true, plan, key_prefix: key.slice(0, 12) + "..." });
  }
  return send(res, 200, { received: true });
}
