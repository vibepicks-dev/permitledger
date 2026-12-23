import type { PermitCategory } from "./schema.js";

interface Rule {
  category: PermitCategory;
  pattern: RegExp;
}

const CATEGORY_RULES: readonly Rule[] = [
  {
    category: "solar",
    pattern: /\b(solar|photovoltaic|\bpv\b|solar\s*panel|battery\s*storage|powerwall|inverter\s*system)\b/i,
  },
  {
    category: "adu",
    pattern: /\b(adu|accessory\s+dwelling|granny\s+flat|in-law\s+unit|casita|backyard\s+cottage|jadu)\b/i,
  },
  {
    category: "demolition",
    pattern: /\b(demoli(?:tion|sh)|wrecking|raze|tear\s*down|demo\s+permit)\b/i,
  },
  {
    category: "roofing",
    pattern: /\b(roof(?:ing)?|re-?roof|shingle|tpo\s+roof|metal\s+roof|skylight\s+replace|roof\s+replace)\b/i,
  },
  {
    category: "hvac",
    pattern: /\b(hvac|heat\s*pump|furnace|air\s+condition(?:ing|er)|mechanical|boiler|chiller|ductwork|mini-?split|heating|cooling|a\/c)\b/i,
  },
  {
    category: "plumbing",
    pattern: /\b(plumb(?:ing)?|water\s+heater|sewer|backflow|gas\s+line|re-?pipe|drain|sprinkler|irrigation|tankless)\b/i,
  },
  {
    category: "electrical",
    pattern: /\b(electr(?:ical|ic)|ev\s+charger|panel\s+upgrade|200\s*amp|rewir(?:e|ing)|generator|subpanel|service\s+upgrade|lighting)\b/i,
  },
  {
    category: "new_construction",
    pattern: /\b(new\s+construction|new\s+building|new\s+single\s+family|new\s+residence|ground\s*up|new\s+dwelling|new\s+structure|new\s+home|new\s+commercial\s+building)\b/i,
  },
  {
    category: "commercial",
    pattern: /\b(commercial|tenant\s+improvement|\bti\b|retail|office\s+buildout|restaurant|warehouse|industrial|hotel|mixed-?use|storefront|suite\s+buildout)\b/i,
  },
  {
    category: "remodel",
    pattern: /\b(remodel|renovat(?:ion|e)|alteration|addition|kitchen|bath(?:room)?|interior\s+finish|basement|deck|porch|window|siding|repair|retrofit|fire\s+damage)\b/i,
  },
];

export function classifyPermit(rawType: string | null | undefined, description: string | null | undefined): PermitCategory {
  const combined = `${rawType ?? ""} ${description ?? ""}`.trim();
  if (!combined) return "other";
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(combined)) {
      return rule.category;
    }
  }
  return "other";
}
