import { Actor } from "apify";
import { searchPermits } from "./core/engine.js";
import { METRO_BY_ID } from "./core/metros.js";
import type { PermitCategory } from "./core/schema.js";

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

  const unknown = (input.metros ?? []).filter((m) => {
    const id = m.trim().toLowerCase();
    return id !== "all" && !METRO_BY_ID.has(id);
  });
  if (unknown.length > 0) {
    throw new Error(`Unknown metro ID(s): ${unknown.join(", ")}. Use supported metro IDs such as austin or chicago.`);
  }

  const query = {
    metro: input.metros && input.metros.length > 0 ? input.metros : undefined,
    state: input.states && input.states.length > 0 ? input.states : undefined,
    category: input.categories && input.categories.length > 0 ? input.categories : undefined,
    min_valuation_usd: input.min_valuation_usd,
    since_date: input.since_date,
    keyword: input.keyword,
    limit: input.limit ?? 50,
  };

  let result = await searchPermits(query);

  const unfiltered =
    !input.states?.length &&
    !input.categories?.length &&
    input.min_valuation_usd === undefined &&
    !input.since_date &&
    !input.keyword;

  // Keep the default Store sample working if both of its sources are unavailable.
  const isDefaultSample =
    unfiltered && JSON.stringify(input.metros ?? []) === JSON.stringify(["austin", "chicago"]);
  if (result.permits.length === 0 && isDefaultSample) {
    console.warn("Default sample returned no permits; trying fallback metro nyc.");
    const fallback = await searchPermits({ metro: ["nyc"], limit: query.limit });
    result = {
      permits: fallback.permits,
      meta: {
        ...fallback.meta,
        metros_queried: [...result.meta.metros_queried, ...fallback.meta.metros_queried],
        metros_failed: [...result.meta.metros_failed, ...fallback.meta.metros_failed],
      },
    };
  }

  for (const failure of result.meta.metros_failed) {
    console.warn(`Metro ${failure.metro} failed: ${failure.error}`);
  }

  const sourceFailure =
    result.permits.length === 0 && (result.meta.metros_failed.length > 0 || unfiltered);

  let permits = result.permits;
  let budgetLimited = false;

  if (!sourceFailure && (result.permits.length > 0 || !unfiltered)) {
    const charging = Actor.getChargingManager();
    const pricing = charging.getPricingInfo();

    if (pricing.isPayPerEvent && charging.calculateMaxEventChargeCountWithinLimit("actor-start") < 1) {
      permits = [];
      budgetLimited = true;
    } else {
      if (pricing.isPayPerEvent) {
        await Actor.charge({ eventName: "actor-start", count: 1 });
        const available = charging.calculateMaxEventChargeCountWithinLimit("permit-record");
        if (permits.length > available) {
          permits = permits.slice(0, available);
          budgetLimited = true;
        }
      }
      if (permits.length > 0) {
        if (pricing.isPayPerEvent) {
          await Actor.pushData(permits, "permit-record");
        } else {
          await Actor.pushData(permits);
        }
      }
    }
  }

  await Actor.setValue("RUN_SUMMARY", {
    total_returned: permits.length,
    metros_queried: result.meta.metros_queried,
    metros_failed: result.meta.metros_failed,
    deduplicated_count: result.meta.deduplicated_count,
    queried_at: result.meta.queried_at,
    budget_limited: budgetLimited,
  });

  console.log(
    JSON.stringify({
      status: sourceFailure ? "error" : "ok",
      total_returned: permits.length,
      metros_queried: result.meta.metros_queried.length,
      metros_failed: result.meta.metros_failed.length,
    })
  );

  if (sourceFailure) {
    throw new Error("No permits could be retrieved from the selected municipal data sources. See RUN_SUMMARY for details.");
  }
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(message);
  await Actor.exit({ exitCode: 1, statusMessage: message });
}

await Actor.exit();
