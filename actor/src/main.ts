import { Actor } from "apify";
import { searchPermits } from "../../src/engine.js";
import type { PermitCategory } from "../../src/schema.js";

interface ActorInput {
  metros?: string[];
  states?: string[];
  categories?: PermitCategory[];
  min_valuation_usd?: number;
  since_date?: string;
  keyword?: string;
  limit?: number;
}

await Actor.init();

try {
  const input = ((await Actor.getInput<ActorInput>()) ?? {}) as ActorInput;

  // Charge flat start event (no-op locally when not running under Apify PPE billing)
  await Actor.charge({ eventName: "actor-start", count: 1 }).catch(() => undefined);

  const result = await searchPermits({
    metro: input.metros && input.metros.length > 0 ? input.metros : undefined,
    state: input.states && input.states.length > 0 ? input.states : undefined,
    category: input.categories && input.categories.length > 0 ? input.categories : undefined,
    min_valuation_usd: input.min_valuation_usd,
    since_date: input.since_date,
    keyword: input.keyword,
    limit: input.limit ?? 25,
  });

  if (result.permits.length > 0) {
    await Actor.pushData(result.permits);
    await Actor.charge({ eventName: "permit-record", count: result.permits.length }).catch(() => undefined);
  }

  await Actor.setValue("RUN_SUMMARY", {
    total_returned: result.meta.total_returned,
    metros_queried: result.meta.metros_queried,
    metros_failed: result.meta.metros_failed,
    deduplicated_count: result.meta.deduplicated_count,
    queried_at: result.meta.queried_at,
  });

  console.log(
    JSON.stringify({
      status: "ok",
      total_returned: result.meta.total_returned,
      metros_queried: result.meta.metros_queried.length,
      metros_failed: result.meta.metros_failed.length,
    })
  );
} finally {
  await Actor.exit();
}
