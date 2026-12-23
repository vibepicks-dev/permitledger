export type PermitCategory =
  | "solar"
  | "roofing"
  | "hvac"
  | "electrical"
  | "plumbing"
  | "commercial"
  | "remodel"
  | "new_construction"
  | "demolition"
  | "adu"
  | "other";

export const PERMIT_CATEGORIES: readonly PermitCategory[] = [
  "solar",
  "roofing",
  "hvac",
  "electrical",
  "plumbing",
  "commercial",
  "remodel",
  "new_construction",
  "demolition",
  "adu",
  "other",
] as const;

export type PortalEngine = "socrata" | "ckan" | "carto";

export interface NormalizedPermit {
  id: string;
  metro: string;
  city: string;
  state: string;
  zip: string | null;
  permit_number: string;
  status: string | null;
  issued_date: string | null;
  applied_date: string | null;
  category: PermitCategory;
  raw_type: string | null;
  address: string | null;
  valuation_usd: number | null;
  contractor_name: string | null;
  contractor_license: string | null;
  owner_or_applicant: string | null;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  source_portal: string;
  source_url: string;
}

export interface SearchQuery {
  metro?: string | string[];
  state?: string | string[];
  category?: PermitCategory | PermitCategory[];
  min_valuation_usd?: number;
  since_date?: string; // YYYY-MM-DD
  keyword?: string;
  limit?: number;
}

export interface MetroInfo {
  id: string;
  name: string;
  city: string;
  state: string;
  portal_engine: PortalEngine;
  source_portal: string;
  source_url: string;
}

export interface SearchMeta {
  total_returned: number;
  metros_queried: string[];
  metros_failed: { metro: string; error: string }[];
  deduplicated_count: number;
  queried_at: string;
}

export interface SearchResult {
  permits: NormalizedPermit[];
  meta: SearchMeta;
}

export interface MetroStats {
  metro: MetroInfo;
  sample_size: number;
  newest_issued_date: string | null;
  oldest_issued_date: string | null;
  total_valuation_usd: number;
  average_valuation_usd: number | null;
  by_category: Record<PermitCategory, number>;
  fetched_at: string;
}
