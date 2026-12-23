import type { NormalizedPermit } from "./schema.js";

export function cleanString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).replace(/\s+/g, " ").trim();
  if (!s || /^(null|none|n\/a|na|undefined|-)$/i.test(s)) return null;
  return s;
}

export function cleanZip(val: unknown): string | null {
  const s = cleanString(val);
  if (!s) return null;
  const m = s.match(/\b(\d{5})(?:-\d{4})?\b/);
  return m ? m[1] : null;
}

export function parseValuation(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") {
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
  }
  const cleaned = String(val).replace(/[$,\s]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

export function parseCoord(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = typeof val === "number" ? val : Number(String(val).trim());
  if (!Number.isFinite(n) || n === 0) return null;
  return Math.round(n * 1e6) / 1e6;
}

export function normalizeDate(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;

  let iso: string | null = null;
  if (typeof val === "number" && Number.isFinite(val) && val > 1e11) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) iso = d.toISOString().slice(0, 10);
  } else {
    const s = String(val).trim();
    if (!s) return null;

    // YYYY-MM-DD or ISO timestamp
    const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      iso = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    } else {
      // MM/DD/YY or MM/DD/YYYY
      const usMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
      if (usMatch) {
        const mm = usMatch[1].padStart(2, "0");
        const dd = usMatch[2].padStart(2, "0");
        let yyyy = usMatch[3];
        if (yyyy.length === 2) {
          const yy = Number(yyyy);
          yyyy = yy >= 70 ? `19${yyyy}` : `20${yyyy}`;
        }
        iso = `${yyyy}-${mm}-${dd}`;
      } else {
        const parsed = new Date(s);
        if (!Number.isNaN(parsed.getTime())) {
          iso = parsed.toISOString().slice(0, 10);
        }
      }
    }
  }

  if (!iso) return null;
  // Reject implausible typo dates (before 1990 or > 14 days in the future)
  const year = Number(iso.slice(0, 4));
  const maxDate = new Date(Date.now() + 14 * 86400 * 1000).toISOString().slice(0, 10);
  if (year < 1990 || iso > maxDate) return null;
  return iso;
}

export function joinAddress(parts: unknown[]): string | null {
  const tokens = parts
    .map((p) => cleanString(p))
    .filter((p): p is string => Boolean(p));
  if (tokens.length === 0) return null;
  return tokens.join(" ").replace(/\s+,/g, ",").trim();
}

export function makePermitId(metroId: string, permitNumber: string): string {
  const slug = permitNumber.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${metroId}:${slug || "unknown"}`;
}

export function deduplicatePermits(permits: NormalizedPermit[]): {
  items: NormalizedPermit[];
  deduplicatedCount: number;
} {
  const seen = new Map<string, NormalizedPermit>();
  for (const p of permits) {
    const key = p.id;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, p);
    } else {
      // Keep the richer record (with valuation or issued_date)
      const existingScore =
        (existing.valuation_usd !== null ? 2 : 0) +
        (existing.issued_date ? 2 : 0) +
        (existing.contractor_name ? 1 : 0);
      const nextScore =
        (p.valuation_usd !== null ? 2 : 0) +
        (p.issued_date ? 2 : 0) +
        (p.contractor_name ? 1 : 0);
      if (nextScore > existingScore) {
        seen.set(key, p);
      }
    }
  }
  const items = Array.from(seen.values());
  return { items, deduplicatedCount: permits.length - items.length };
}

export function todayPlusDays(days: number): string {
  return new Date(Date.now() + days * 86400 * 1000).toISOString().slice(0, 10);
}
