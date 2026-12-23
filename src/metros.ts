import { classifyPermit } from "./classifier.js";
import type { MetroInfo, NormalizedPermit, PortalEngine } from "./schema.js";
import {
  cleanString,
  cleanZip,
  joinAddress,
  makePermitId,
  normalizeDate,
  parseCoord,
  parseValuation,
  todayPlusDays,
} from "./utils.js";

export type RawRow = Record<string, unknown>;

export interface MetroConnector extends MetroInfo {
  buildUrl(opts: { limit: number; sinceDate?: string }): string;
  extractRows(payload: unknown): RawRow[];
  mapRow(row: RawRow): NormalizedPermit | null;
}

function getLatLon(row: RawRow, latKeys: string[], lonKeys: string[]): { lat: number | null; lon: number | null } {
  for (const k of latKeys) {
    const v = parseCoord(row[k]);
    if (v !== null && v >= -90 && v <= 90) {
      for (const lk of lonKeys) {
        const lv = parseCoord(row[lk]);
        if (lv !== null && lv >= -180 && lv <= 180) {
          return { lat: v, lon: lv };
        }
      }
    }
  }
  // Handle nested Socrata location objects
  const loc = (row.location ?? row.location_1 ?? row.geocoded_column) as Record<string, unknown> | undefined;
  if (loc && typeof loc === "object") {
    const lat = parseCoord(loc.latitude ?? (Array.isArray(loc.coordinates) ? loc.coordinates[1] : null));
    const lon = parseCoord(loc.longitude ?? (Array.isArray(loc.coordinates) ? loc.coordinates[0] : null));
    if (lat !== null && lon !== null) return { lat, lon };
  }
  return { lat: null, lon: null };
}

function socrataUrl(
  baseUrl: string,
  dateField: string,
  opts: { limit: number; sinceDate?: string; isStringUsDate?: boolean }
): string {
  const maxDate = `${todayPlusDays(7)}T23:59:59`;
  const params = new URLSearchParams();
  params.set("$limit", String(opts.limit));
  if (opts.isStringUsDate) {
    params.set("$where", `${dateField} like '%/26' OR ${dateField} like '%/2026'`);
  } else {
    const clauses = [`${dateField} IS NOT NULL`, `${dateField} <= '${maxDate}'`];
    if (opts.sinceDate) {
      clauses.push(`${dateField} >= '${opts.sinceDate}T00:00:00'`);
    }
    params.set("$where", clauses.join(" AND "));
    params.set("$order", `${dateField} DESC`);
  }
  return `${baseUrl}?${params.toString()}`;
}

function makeStandardPermit(
  info: MetroInfo,
  fields: {
    permitNumber: unknown;
    city?: unknown;
    zip?: unknown;
    status?: unknown;
    issuedDate?: unknown;
    appliedDate?: unknown;
    rawType?: unknown;
    address?: unknown;
    valuation?: unknown;
    contractorName?: unknown;
    contractorLicense?: unknown;
    ownerOrApplicant?: unknown;
    description?: unknown;
    lat?: number | null;
    lon?: number | null;
  }
): NormalizedPermit | null {
  const permitNum = cleanString(fields.permitNumber);
  if (!permitNum) return null;
  const rawType = cleanString(fields.rawType);
  const description = cleanString(fields.description);
  return {
    id: makePermitId(info.id, permitNum),
    metro: info.id,
    city: cleanString(fields.city) ?? info.city,
    state: info.state,
    zip: cleanZip(fields.zip),
    permit_number: permitNum,
    status: cleanString(fields.status),
    issued_date: normalizeDate(fields.issuedDate),
    applied_date: normalizeDate(fields.appliedDate),
    category: classifyPermit(rawType, description),
    raw_type: rawType,
    address: cleanString(fields.address),
    valuation_usd: parseValuation(fields.valuation),
    contractor_name: cleanString(fields.contractorName),
    contractor_license: cleanString(fields.contractorLicense),
    owner_or_applicant: cleanString(fields.ownerOrApplicant),
    description,
    latitude: fields.lat ?? null,
    longitude: fields.lon ?? null,
    source_portal: info.source_portal,
    source_url: info.source_url,
  };
}

function socrataRows(payload: unknown): RawRow[] {
  return Array.isArray(payload) ? (payload as RawRow[]) : [];
}

function ckanRows(payload: unknown): RawRow[] {
  const p = payload as { result?: { records?: RawRow[] } };
  return Array.isArray(p?.result?.records) ? p.result.records : [];
}

function cartoRows(payload: unknown): RawRow[] {
  const p = payload as { rows?: RawRow[] };
  return Array.isArray(p?.rows) ? p.rows : [];
}

export const METRO_CONNECTORS: readonly MetroConnector[] = [
  // 1. New York City, NY
  {
    id: "nyc",
    name: "New York City, NY",
    city: "New York",
    state: "NY",
    portal_engine: "socrata",
    source_portal: "NYC Open Data (DOB NOW: Build Approved Permits)",
    source_url: "https://data.cityofnewyork.us/resource/rbx6-tga4.json",
    buildUrl: (opts) => socrataUrl("https://data.cityofnewyork.us/resource/rbx6-tga4.json", "issued_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      const applicant = joinAddress([r.applicant_first_name, r.applicant_last_name]);
      return makeStandardPermit(this, {
        permitNumber: r.work_permit ?? r.job_filing_number,
        city: r.borough ?? "New York",
        zip: r.zip_code,
        status: r.permit_status ?? r.filing_reason ?? "Issued",
        issuedDate: r.issued_date,
        appliedDate: r.approved_date,
        rawType: r.work_type,
        address: joinAddress([r.house_no, r.street_name]),
        valuation: r.estimated_job_costs,
        contractorName: r.applicant_business_name ?? applicant,
        contractorLicense: r.applicant_license,
        ownerOrApplicant: r.owner_business_name ?? r.owner_name ?? applicant,
        description: r.job_description ?? r.work_type,
        lat,
        lon,
      });
    },
  },
  // 2. Los Angeles, CA
  {
    id: "los-angeles",
    name: "Los Angeles, CA",
    city: "Los Angeles",
    state: "CA",
    portal_engine: "socrata",
    source_portal: "Los Angeles Open Data (LADBS Building Permits)",
    source_url: "https://data.lacity.org/resource/pi9x-tg5x.json",
    buildUrl: (opts) => socrataUrl("https://data.lacity.org/resource/pi9x-tg5x.json", "issue_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["lat", "latitude"], ["lon", "longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permit_nbr,
        zip: r.zip_code,
        status: r.status_desc,
        issuedDate: r.issue_date,
        appliedDate: r.submitted_date ?? r.status_date,
        rawType: joinAddress([r.permit_type, r.permit_sub_type]),
        address: r.primary_address,
        valuation: r.valuation,
        contractorName: r.contractor_business_name ?? r.contractors_business_name,
        contractorLicense: r.license_nbr,
        ownerOrApplicant: r.applicant_name,
        description: r.work_desc ?? r.use_desc,
        lat,
        lon,
      });
    },
  },
  // 3. Chicago, IL
  {
    id: "chicago",
    name: "Chicago, IL",
    city: "Chicago",
    state: "IL",
    portal_engine: "socrata",
    source_portal: "Chicago Data Portal (Building Permits)",
    source_url: "https://data.cityofchicago.org/resource/ydr8-5enu.json",
    buildUrl: (opts) => socrataUrl("https://data.cityofchicago.org/resource/ydr8-5enu.json", "issue_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permit_ ?? r.id,
        zip: r.contact_1_zipcode,
        status: r.permit_status,
        issuedDate: r.issue_date,
        appliedDate: r.application_start_date,
        rawType: r.permit_type ?? r.work_type,
        address: joinAddress([r.street_number, r.street_direction, r.street_name]),
        valuation: r.reported_cost,
        contractorName: r.contact_1_name,
        ownerOrApplicant: r.contact_2_name ?? r.contact_1_name,
        description: r.work_description,
        lat,
        lon,
      });
    },
  },
  // 4. Philadelphia, PA
  {
    id: "philadelphia",
    name: "Philadelphia, PA",
    city: "Philadelphia",
    state: "PA",
    portal_engine: "carto",
    source_portal: "OpenDataPhilly (L&I Building Permits)",
    source_url: "https://phl.carto.com/api/v2/sql",
    buildUrl(opts) {
      const maxDate = `${todayPlusDays(7)}`;
      const clauses = ["permitissuedate IS NOT NULL", `permitissuedate <= '${maxDate}'`];
      if (opts.sinceDate) clauses.push(`permitissuedate >= '${opts.sinceDate}'`);
      const sql = `SELECT permitnumber, status, permitissuedate, permittype, typeofwork, approvedscopeofwork, address, zip, contractorname, commercialorresidential, geocode_y, geocode_x FROM permits WHERE ${clauses.join(" AND ")} ORDER BY permitissuedate DESC LIMIT ${opts.limit}`;
      return `https://phl.carto.com/api/v2/sql?q=${encodeURIComponent(sql)}`;
    },
    extractRows: cartoRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["geocode_y"], ["geocode_x"]);
      return makeStandardPermit(this, {
        permitNumber: r.permitnumber,
        zip: r.zip,
        status: r.status,
        issuedDate: r.permitissuedate,
        rawType: joinAddress([r.permittype, r.typeofwork, r.commercialorresidential]),
        address: r.address,
        contractorName: r.contractorname,
        description: r.approvedscopeofwork,
        lat,
        lon,
      });
    },
  },
  // 5. Dallas, TX
  {
    id: "dallas",
    name: "Dallas, TX",
    city: "Dallas",
    state: "TX",
    portal_engine: "socrata",
    source_portal: "Dallas OpenData (Building Permits)",
    source_url: "https://www.dallasopendata.com/resource/e7gq-4sah.json",
    buildUrl: (opts) => socrataUrl("https://www.dallasopendata.com/resource/e7gq-4sah.json", "issued_date", { ...opts, isStringUsDate: true }),
    extractRows: socrataRows,
    mapRow(r) {
      return makeStandardPermit(this, {
        permitNumber: r.permit_number,
        zip: r.zip_code,
        status: "Issued",
        issuedDate: r.issued_date,
        rawType: r.permit_type,
        address: r.street_address,
        valuation: r.value,
        contractorName: r.contractor,
        description: r.work_description,
      });
    },
  },
  // 6. San Antonio, TX
  {
    id: "san-antonio",
    name: "San Antonio, TX",
    city: "San Antonio",
    state: "TX",
    portal_engine: "ckan",
    source_portal: "San Antonio Open Data (Development Services Permits)",
    source_url: "https://data.sanantonio.gov/api/3/action/datastore_search_sql",
    buildUrl(opts) {
      const clauses = ['"DATE ISSUED" IS NOT NULL'];
      if (opts.sinceDate) clauses.push(`"DATE ISSUED" >= '${opts.sinceDate}'`);
      const sql = `SELECT * FROM "c21106f9-3ef5-4f3a-8604-f992b4db7512" WHERE ${clauses.join(" AND ")} ORDER BY "DATE ISSUED" DESC LIMIT ${opts.limit}`;
      return `https://data.sanantonio.gov/api/3/action/datastore_search_sql?sql=${encodeURIComponent(sql)}`;
    },
    extractRows: ckanRows,
    mapRow(r) {
      return makeStandardPermit(this, {
        permitNumber: r["PERMIT #"],
        status: "Issued",
        issuedDate: r["DATE ISSUED"],
        appliedDate: r["DATE SUBMITTED"],
        rawType: joinAddress([r["PERMIT TYPE"], r["WORK TYPE"]]),
        address: r["ADDRESS"],
        valuation: r["DECLARED VALUATION"],
        contractorName: r["PRIMARY CONTACT"],
        description: r["PROJECT NAME"] ?? r["WORK TYPE"],
      });
    },
  },
  // 7. Austin, TX
  {
    id: "austin",
    name: "Austin, TX",
    city: "Austin",
    state: "TX",
    portal_engine: "socrata",
    source_portal: "Austin Open Data (Issued Construction Permits)",
    source_url: "https://data.austintexas.gov/resource/3syk-w9eu.json",
    buildUrl: (opts) => socrataUrl("https://data.austintexas.gov/resource/3syk-w9eu.json", "issue_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permit_number,
        zip: r.original_zip,
        status: r.status_current,
        issuedDate: r.issue_date,
        appliedDate: r.applieddate,
        rawType: joinAddress([r.permit_type_desc, r.work_class, r.permit_class_mapped]),
        address: r.permit_location ?? r.original_address1,
        valuation: r.total_job_valuation ?? r.total_valuation_remodel ?? r.building_valuation,
        contractorName: r.contractor_company_name ?? r.contractor_full_name,
        ownerOrApplicant: r.applicant_full_name ?? r.applicant_org,
        description: r.description,
        lat,
        lon,
      });
    },
  },
  // 8. Seattle, WA
  {
    id: "seattle",
    name: "Seattle, WA",
    city: "Seattle",
    state: "WA",
    portal_engine: "socrata",
    source_portal: "Seattle Open Data (SDCI Building Permits)",
    source_url: "https://data.seattle.gov/resource/76t5-zqzr.json",
    buildUrl: (opts) => socrataUrl("https://data.seattle.gov/resource/76t5-zqzr.json", "issueddate", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permitnum,
        zip: r.originalzip,
        status: r.statuscurrent,
        issuedDate: r.issueddate,
        appliedDate: r.applieddate,
        rawType: joinAddress([r.permittypedesc, r.permitclassmapped]),
        address: r.originaladdress1,
        valuation: r.estprojectcost,
        contractorName: r.contractorcompanyname,
        description: r.description,
        lat,
        lon,
      });
    },
  },
  // 9. San Francisco, CA
  {
    id: "san-francisco",
    name: "San Francisco, CA",
    city: "San Francisco",
    state: "CA",
    portal_engine: "socrata",
    source_portal: "DataSF (DBI Building Permits)",
    source_url: "https://data.sfgov.org/resource/i98e-djp9.json",
    buildUrl: (opts) => socrataUrl("https://data.sfgov.org/resource/i98e-djp9.json", "issued_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permit_number,
        zip: r.zipcode,
        status: r.status,
        issuedDate: r.issued_date,
        appliedDate: r.filed_date ?? r.permit_creation_date,
        rawType: r.permit_type_definition,
        address: joinAddress([r.street_number, r.street_name, r.street_suffix]),
        valuation: r.revised_cost ?? r.estimated_cost,
        description: r.description,
        lat,
        lon,
      });
    },
  },
  // 10. Boston, MA
  {
    id: "boston",
    name: "Boston, MA",
    city: "Boston",
    state: "MA",
    portal_engine: "ckan",
    source_portal: "Analyze Boston (Approved Building Permits)",
    source_url: "https://data.boston.gov/api/3/action/datastore_search",
    buildUrl: (opts) =>
      `https://data.boston.gov/api/3/action/datastore_search?resource_id=6ddcd912-32a0-43df-9908-63574f8c7e77&sort=issued_date%20desc&limit=${opts.limit}`,
    extractRows: ckanRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["y_latitude", "latitude"], ["x_longitude", "longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permitnumber,
        city: r.city ?? "Boston",
        zip: r.zip,
        status: r.status,
        issuedDate: r.issued_date,
        rawType: joinAddress([r.permittypedescr, r.worktype]),
        address: r.address,
        valuation: r.declared_valuation,
        ownerOrApplicant: r.applicant,
        description: joinAddress([r.description, r.comments]),
        lat,
        lon,
      });
    },
  },
  // 11. San Diego County, CA
  {
    id: "san-diego-county",
    name: "San Diego County, CA",
    city: "San Diego",
    state: "CA",
    portal_engine: "socrata",
    source_portal: "San Diego County Open Data (PDS Building Permits)",
    source_url: "https://internal-sandiegocounty.data.socrata.com/resource/red2-qccu.json",
    buildUrl: (opts) => socrataUrl("https://internal-sandiegocounty.data.socrata.com/resource/red2-qccu.json", "issued_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      return makeStandardPermit(this, {
        permitNumber: r.record_id,
        city: r.city ?? "San Diego",
        zip: r.zip_code,
        status: r.record_status,
        issuedDate: r.issued_date,
        appliedDate: r.open_date,
        rawType: joinAddress([r.record_type, r.record_subtype, r.record_category]),
        address: r.street_address,
        description: joinAddress([r.primary_scope_code, r.use]),
      });
    },
  },
  // 12. Mesa, AZ
  {
    id: "mesa",
    name: "Mesa, AZ",
    city: "Mesa",
    state: "AZ",
    portal_engine: "socrata",
    source_portal: "Mesa Open Data (Building Permits)",
    source_url: "https://data.mesaaz.gov/resource/dzpk-hxfb.json",
    buildUrl: (opts) => socrataUrl("https://data.mesaaz.gov/resource/dzpk-hxfb.json", "issued_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permit_number,
        zip: r.zip_code,
        status: r.status ?? r.permit_status,
        issuedDate: r.issued_date,
        appliedDate: r.opened_date,
        rawType: r.permit_type ?? r.work_class,
        address: r.property_address,
        valuation: r.valuation ?? r.job_value,
        contractorName: r.contractor_name,
        description: r.description ?? r.work_description ?? r.project_name,
        lat,
        lon,
      });
    },
  },
  // 13. New Orleans, LA
  {
    id: "new-orleans",
    name: "New Orleans, LA",
    city: "New Orleans",
    state: "LA",
    portal_engine: "socrata",
    source_portal: "Data NOLA (Building Permits)",
    source_url: "https://data.nola.gov/resource/rcm3-fn58.json",
    buildUrl: (opts) => socrataUrl("https://data.nola.gov/resource/rcm3-fn58.json", "issuedate", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.numstring,
        status: r.currentstatus,
        issuedDate: r.issuedate,
        appliedDate: r.filingdate,
        rawType: joinAddress([r.type, r.division]),
        address: r.address,
        valuation: r.constrval,
        contractorName: r.contractors,
        ownerOrApplicant: r.owner,
        description: r.description,
        lat,
        lon,
      });
    },
  },
  // 14. Pittsburgh, PA
  {
    id: "pittsburgh",
    name: "Pittsburgh, PA",
    city: "Pittsburgh",
    state: "PA",
    portal_engine: "ckan",
    source_portal: "WPRDC (City of Pittsburgh PLI Permits)",
    source_url: "https://data.wprdc.org/api/3/action/datastore_search",
    buildUrl: (opts) =>
      `https://data.wprdc.org/api/3/action/datastore_search?resource_id=f4d1177a-f597-4c32-8cbf-7885f56253f6&sort=issue_date%20desc&limit=${opts.limit}`,
    extractRows: ckanRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permit_id,
        status: "Issued",
        issuedDate: r.issue_date,
        rawType: joinAddress([r.permit_type, r.work_type, r.commercial_or_residential]),
        address: r.address,
        valuation: r.total_project_value,
        contractorName: r.contractor_name,
        ownerOrApplicant: r.owner_name,
        description: r.work_description,
        lat,
        lon,
      });
    },
  },
  // 15. Cincinnati, OH
  {
    id: "cincinnati",
    name: "Cincinnati, OH",
    city: "Cincinnati",
    state: "OH",
    portal_engine: "socrata",
    source_portal: "Open Data Cincinnati (Building Permits)",
    source_url: "https://data.cincinnati-oh.gov/resource/cfkj-xb9y.json",
    buildUrl: (opts) => socrataUrl("https://data.cincinnati-oh.gov/resource/cfkj-xb9y.json", "issueddate", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permitnum,
        zip: r.originalzip,
        status: r.statuscurrent,
        issuedDate: r.issueddate,
        appliedDate: r.applieddate,
        rawType: r.permittypedesc ?? r.permitclassmapped,
        address: r.originaladdress1,
        valuation: r.estprojectcost,
        contractorName: r.contractorname,
        description: r.description,
        lat,
        lon,
      });
    },
  },
  // 16. Buffalo, NY
  {
    id: "buffalo",
    name: "Buffalo, NY",
    city: "Buffalo",
    state: "NY",
    portal_engine: "socrata",
    source_portal: "Open Data Buffalo (Permits)",
    source_url: "https://data.buffalony.gov/resource/9p2d-f3yt.json",
    buildUrl: (opts) => socrataUrl("https://data.buffalony.gov/resource/9p2d-f3yt.json", "issued", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.apno,
        zip: r.zip,
        status: "Issued",
        issuedDate: r.issued,
        rawType: r.aptype,
        address: r.stname,
        valuation: r.value,
        contractorName: r.applicant,
        contractorLicense: r.licno,
        ownerOrApplicant: r.applicant,
        description: r.description ?? r.aptype,
        lat,
        lon,
      });
    },
  },
  // 17. Montgomery County, MD
  {
    id: "montgomery-county-md",
    name: "Montgomery County, MD",
    city: "Rockville",
    state: "MD",
    portal_engine: "socrata",
    source_portal: "dataMontgomery (Residential & Commercial Building Permits)",
    source_url: "https://data.montgomerycountymd.gov/resource/m88u-pqki.json",
    buildUrl: (opts) => socrataUrl("https://data.montgomerycountymd.gov/resource/m88u-pqki.json", "issueddate", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permitno,
        city: r.city ?? "Rockville",
        zip: r.zip,
        status: r.status,
        issuedDate: r.issueddate,
        appliedDate: r.addeddate,
        rawType: r.applicationtype ?? r.worktype,
        address: joinAddress([r.stno, r.stname, r.suffix]),
        valuation: r.declaredvaluation,
        description: r.description,
        lat,
        lon,
      });
    },
  },
  // 18. Baton Rouge, LA
  {
    id: "baton-rouge",
    name: "Baton Rouge, LA",
    city: "Baton Rouge",
    state: "LA",
    portal_engine: "socrata",
    source_portal: "Open Data BR (EBR Building Permits)",
    source_url: "https://data.brla.gov/resource/7fq7-8j7r.json",
    buildUrl: (opts) => socrataUrl("https://data.brla.gov/resource/7fq7-8j7r.json", "issueddate", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.permitnumber ?? r.permitid,
        zip: r.zip,
        status: "Issued",
        issuedDate: r.issueddate,
        appliedDate: r.creationdate,
        rawType: joinAddress([r.permittype, r.designation]),
        address: r.address ?? r.streetaddress,
        valuation: r.projectvalue,
        contractorName: r.contractorname,
        ownerOrApplicant: r.ownername,
        description: r.projectdescription,
        lat,
        lon,
      });
    },
  },
  // 19. Cambridge, MA
  {
    id: "cambridge",
    name: "Cambridge, MA",
    city: "Cambridge",
    state: "MA",
    portal_engine: "socrata",
    source_portal: "Cambridge Open Data (Building Permits)",
    source_url: "https://data.cambridgema.gov/resource/qu2z-8suj.json",
    buildUrl: (opts) => socrataUrl("https://data.cambridgema.gov/resource/qu2z-8suj.json", "issue_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      const { lat, lon } = getLatLon(r, ["latitude"], ["longitude"]);
      return makeStandardPermit(this, {
        permitNumber: r.id,
        status: r.status,
        issuedDate: r.issue_date,
        appliedDate: r.applicant_submit_date,
        rawType: r.permit_type ?? "Addition/Alteration",
        address: r.full_address,
        valuation: r.total_cost ?? r.building_cost,
        ownerOrApplicant: r.applicant_name,
        description: r.detailed_description_of_work,
        lat,
        lon,
      });
    },
  },
  // 20. Marin County, CA
  {
    id: "marin-county",
    name: "Marin County, CA",
    city: "San Rafael",
    state: "CA",
    portal_engine: "socrata",
    source_portal: "Marin County Open Data (Building Permits)",
    source_url: "https://data.marincounty.gov/resource/mkbn-caye.json",
    buildUrl: (opts) => socrataUrl("https://data.marincounty.gov/resource/mkbn-caye.json", "issued_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      return makeStandardPermit(this, {
        permitNumber: r.permit_number ?? r.permit_tracking_id,
        city: r.city_town ?? r.city_town_inferred ?? "San Rafael",
        zip: r.zipcode,
        status: "Issued",
        issuedDate: r.issued_date,
        appliedDate: r.received_date,
        rawType: joinAddress([r.type_permit, r.construction]),
        address: r.address,
        valuation: r.construction_value,
        contractorName: r.contractor,
        description: r.description,
      });
    },
  },
  // 21. Norfolk, VA
  {
    id: "norfolk",
    name: "Norfolk, VA",
    city: "Norfolk",
    state: "VA",
    portal_engine: "socrata",
    source_portal: "Norfolk Open Data (Building Permits)",
    source_url: "https://data.norfolk.gov/resource/fahm-yuh4.json",
    buildUrl: (opts) => socrataUrl("https://data.norfolk.gov/resource/fahm-yuh4.json", "issue_date", opts),
    extractRows: socrataRows,
    mapRow(r) {
      return makeStandardPermit(this, {
        permitNumber: r.permit_number,
        status: r.status,
        issuedDate: r.issue_date,
        appliedDate: r.application_date,
        rawType: joinAddress([r.type, r.work_type, r.use_type]),
        address: r.address,
        description: r.description ?? joinAddress([r.work_type, r.structure]),
      });
    },
  },
  // 22. Collin County (Plano/Frisco/McKinney), TX
  {
    id: "collin-county-tx",
    name: "Collin County, TX",
    city: "McKinney",
    state: "TX",
    portal_engine: "socrata",
    source_portal: "Texas Open Data (Collin CAD Building Permits)",
    source_url: "https://data.texas.gov/resource/82ee-gbj5.json",
    buildUrl: (opts) => socrataUrl("https://data.texas.gov/resource/82ee-gbj5.json", "permitissueddate", opts),
    extractRows: socrataRows,
    mapRow(r) {
      return makeStandardPermit(this, {
        permitNumber: r.permitnum ?? r.permitid,
        city: r.permitissuedby ?? "McKinney",
        status: "Issued",
        issuedDate: r.permitissueddate,
        rawType: joinAddress([r.permittypedescr, r.proprescom]),
        address: r.situsconcat ?? r.permitissuedby,
        valuation: r.permitvalue,
        contractorName: r.permitbuildername,
        ownerOrApplicant: r.propownername,
        description: r.permitcomments ?? r.permittypedescr,
      });
    },
  },
  // 23. Corona, CA
  {
    id: "corona",
    name: "Corona, CA",
    city: "Corona",
    state: "CA",
    portal_engine: "socrata",
    source_portal: "CorStat Open Data (Building Permits)",
    source_url: "https://corstat.coronaca.gov/resource/2agx-camz.json",
    buildUrl: (opts) => socrataUrl("https://corstat.coronaca.gov/resource/2agx-camz.json", "applied", opts),
    extractRows: socrataRows,
    mapRow(r) {
      return makeStandardPermit(this, {
        permitNumber: r.permit_no,
        status: r.status,
        issuedDate: r.applied,
        appliedDate: r.applied,
        rawType: joinAddress([r.permittype, r.permitsubtype]),
        address: r.site_addr,
        valuation: r.jobvalue,
        description: r.description,
      });
    },
  },
];

export const METRO_BY_ID: ReadonlyMap<string, MetroConnector> = new Map(
  METRO_CONNECTORS.map((m) => [m.id, m])
);
