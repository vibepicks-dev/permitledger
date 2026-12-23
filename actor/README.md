# PermitLedger — US Building Permits & Contractor Leads (23 Metros)

Extract **live, normalized US municipal building permits** across **23 major US metros** in one unified JSON schema — with deterministic trade classification (`solar`, `roofing`, `hvac`, `electrical`, `plumbing`, `commercial`, `remodel`, `new_construction`, `demolition`, `adu`), declared valuation filtering, contractor names/licenses, and zero scraping fragility.

## Why PermitLedger?

- **Official open-data sources only:** Powered directly by live municipal Socrata (SODA), CKAN, and Carto open-data portals — 100% legal public records with no proxy failures.
- **23 Live US Metros:** New York City, Los Angeles, Chicago, Philadelphia, Dallas, San Antonio, Austin, Seattle, San Francisco, Boston, San Diego County, Mesa, New Orleans, Pittsburgh, Cincinnati, Buffalo, Montgomery County MD, Baton Rouge, Cambridge, Marin County, Norfolk, Collin County TX, and Corona.
- **AI Agent & MCP Ready:** Call directly via `mcp.apify.com` or REST to feed solar, roofing, HVAC, construction-supply, and prop-tech outbound pipelines.
- **Pay-Per-Event Pricing:** **$0.01** run start + **$0.03 per normalized permit record**. Pay only for clean, deduplicated permits.

## Example Input

```json
{
  "metros": ["austin", "chicago", "boston"],
  "categories": ["solar", "roofing", "commercial"],
  "min_valuation_usd": 50000,
  "since_date": "2026-12-01",
  "limit": 50
}
```

## Output Fields

Every record returns: `id`, `metro`, `city`, `state`, `zip`, `permit_number`, `status`, `issued_date`, `applied_date`, `category`, `raw_type`, `address`, `valuation_usd`, `contractor_name`, `contractor_license`, `owner_or_applicant`, `description`, `latitude`, `longitude`, `source_portal`, `source_url`.

Source and docs: https://github.com/vibepicks-dev/permitledger · API & MCP: https://permitledger-lemon.vercel.app
