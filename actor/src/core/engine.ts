import { METRO_BY_ID, METRO_CONNECTORS, type MetroConnector } from "./metros.js";
import {
  PERMIT_CATEGORIES,
  type MetroInfo,
  type MetroStats,
  type NormalizedPermit,
  type PermitCategory,
  type SearchQuery,
  type SearchResult,
} from "./schema.js";
import { deduplicatePermits } from "./utils.js";

const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_CONCURRENCY = 5;

function toArray<T>(val: T | T[] | undefined): T[] {
  if (val === undefined) return [];
  return Array.isArray(val) ? val : [val];
}

async function fetchJsonWithRetry(url: string, timeoutMs = DEFAULT_TIMEOUT_MS, retries = 1): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "PermitLedger/1.0 (+https://permitledger-lemon.vercel.app)",
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export function listMetros(stateFilter?: string): MetroInfo[] {
  const st = stateFilter?.trim().toUpperCase();
  return METRO_CONNECTORS.filter((m) => (!st ? true : m.state === st)).map((m) => ({
    id: m.id,
    name: m.name,
    city: m.city,
    state: m.state,
    portal_engine: m.portal_engine,
    source_portal: m.source_portal,
    source_url: m.source_url,
  }));
}

export function selectConnectors(query: SearchQuery): MetroConnector[] {
  const metroIds = toArray(query.metro).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const states = toArray(query.state).map((s) => s.trim().toUpperCase()).filter(Boolean);

  let selected: MetroConnector[] = [...METRO_CONNECTORS];
  if (metroIds.length > 0 && !metroIds.includes("all")) {
    selected = selected.filter((m) => metroIds.includes(m.id));
  }
  if (states.length > 0) {
    selected = selected.filter((m) => states.includes(m.state));
  }
  return selected;
}

export async function fetchMetroPermits(
  connector: MetroConnector,
  opts: { limit: number; sinceDate?: string; timeoutMs?: number }
): Promise<NormalizedPermit[]> {
  const url = connector.buildUrl({ limit: opts.limit, sinceDate: opts.sinceDate });
  const payload = await fetchJsonWithRetry(url, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1);
  const rows = connector.extractRows(payload);
  const permits: NormalizedPermit[] = [];
  for (const row of rows) {
    const mapped = connector.mapRow(row);
    if (mapped) permits.push(mapped);
  }
  return permits;
}

export async function searchPermits(
  query: SearchQuery = {},
  options: { concurrency?: number; timeoutMs?: number } = {}
): Promise<SearchResult> {
  const limit = Math.max(1, Math.min(query.limit ?? 50, 500));
  const connectors = selectConnectors(query);
  const categories = toArray(query.category).map((c) => c.toLowerCase() as PermitCategory);
  const keyword = query.keyword?.trim().toLowerCase();
  const minVal = typeof query.min_valuation_usd === "number" ? query.min_valuation_usd : undefined;
  const sinceDate = query.since_date?.trim();

  // Over-fetch per metro when post-filters are active so callers still get enough matches
  const hasPostFilters = Boolean(categories.length || keyword || minVal !== undefined);
  const perMetroLimit = Math.min(
    250,
    Math.max(15, Math.ceil((limit * (hasPostFilters ? 3 : 1.25)) / Math.max(1, connectors.length)))
  );

  const failed: { metro: string; error: string }[] = [];
  const rawResults = await mapWithConcurrency(
    connectors,
    options.concurrency ?? DEFAULT_CONCURRENCY,
    async (c) => {
      try {
        return await fetchMetroPermits(c, {
          limit: perMetroLimit,
          sinceDate,
          timeoutMs: options.timeoutMs,
        });
      } catch (err) {
        failed.push({ metro: c.id, error: err instanceof Error ? err.message : String(err) });
        return [] as NormalizedPermit[];
      }
    }
  );

  const all = rawResults.flat();
  const filtered = all.filter((p) => {
    if (categories.length > 0 && !categories.includes(p.category)) return false;
    if (minVal !== undefined && (p.valuation_usd === null || p.valuation_usd < minVal)) return false;
    if (sinceDate && p.issued_date && p.issued_date < sinceDate) return false;
    if (keyword) {
      const hay = `${p.description ?? ""} ${p.raw_type ?? ""} ${p.address ?? ""} ${p.contractor_name ?? ""} ${p.owner_or_applicant ?? ""}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });

  const { items, deduplicatedCount } = deduplicatePermits(filtered);
  items.sort((a, b) => {
    const da = a.issued_date ?? "0000-00-00";
    const db = b.issued_date ?? "0000-00-00";
    if (db !== da) return db.localeCompare(da);
    return (b.valuation_usd ?? 0) - (a.valuation_usd ?? 0);
  });

  const sliced = items.slice(0, limit);
  return {
    permits: sliced,
    meta: {
      total_returned: sliced.length,
      metros_queried: connectors.map((c) => c.id),
      metros_failed: failed,
      deduplicated_count: deduplicatedCount,
      queried_at: new Date().toISOString(),
    },
  };
}

export async function getMetroStats(metroId: string, sampleSize = 50): Promise<MetroStats> {
  const connector = METRO_BY_ID.get(metroId.trim().toLowerCase());
  if (!connector) {
    throw new Error(`Unknown metro: ${metroId}. Call list_metros for supported IDs.`);
  }
  const permits = await fetchMetroPermits(connector, { limit: Math.min(200, Math.max(5, sampleSize)) });
  const byCategory = Object.fromEntries(PERMIT_CATEGORIES.map((c) => [c, 0])) as Record<PermitCategory, number>;

  let newest: string | null = null;
  let oldest: string | null = null;
  let totalVal = 0;
  let valCount = 0;

  for (const p of permits) {
    byCategory[p.category] = (byCategory[p.category] ?? 0) + 1;
    if (p.issued_date) {
      if (!newest || p.issued_date > newest) newest = p.issued_date;
      if (!oldest || p.issued_date < oldest) oldest = p.issued_date;
    }
    if (p.valuation_usd !== null && p.valuation_usd > 0) {
      totalVal += p.valuation_usd;
      valCount++;
    }
  }

  return {
    metro: {
      id: connector.id,
      name: connector.name,
      city: connector.city,
      state: connector.state,
      portal_engine: connector.portal_engine,
      source_portal: connector.source_portal,
      source_url: connector.source_url,
    },
    sample_size: permits.length,
    newest_issued_date: newest,
    oldest_issued_date: oldest,
    total_valuation_usd: Math.round(totalVal * 100) / 100,
    average_valuation_usd: valCount > 0 ? Math.round((totalVal / valCount) * 100) / 100 : null,
    by_category: byCategory,
    fetched_at: new Date().toISOString(),
  };
}
