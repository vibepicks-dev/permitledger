import type { IncomingMessage, ServerResponse } from "node:http";
import { readRawBody } from "../src/body.js";
import { provisionApiKey, verifyStripeSignature } from "../src/billing.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const raw = await readRawBody(req);
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const sig = String(req.headers["stripe-signature"] ?? "");
  if (secret && !verifyStripeSignature(raw, sig, secret)) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Invalid Stripe signature" }));
    return;
  }
  let event: { type?: string; data?: { object?: { id?: string; amount_total?: number } } };
  try {
    event = JSON.parse(raw);
  } catch {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Invalid JSON" }));
    return;
  }
  if (event.type === "checkout.session.completed") {
    const plan = (event.data?.object?.amount_total ?? 7900) >= 19900 ? "growth" : "starter";
    const { key } = provisionApiKey(plan, event.data?.object?.id);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ received: true, plan, key_prefix: key.slice(0, 12) + "..." }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ received: true }));
}
