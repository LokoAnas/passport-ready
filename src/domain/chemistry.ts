/**
 * Chemistry codes, CAS reference table and the EU critical-raw-material list.
 * CAS entries are a curated reference for validation; extend as new documents appear.
 */

export const CHEMISTRY_CODES = ["NMC", "NCA", "LFP", "LMO", "LCO", "LMFP", "LTO", "Na-ion", "other"] as const;
export type ChemistryCode = (typeof CHEMISTRY_CODES)[number];

const CHEMISTRY_PATTERNS: [ChemistryCode, RegExp][] = [
  ["LMFP", /\bLMFP\b|lithium manganese iron phosphate/i],
  ["LFP", /\bLFP\b|LiFePO\s?4|lithium iron phosphate|lithium[- ]eisen[- ]phosphat|磷酸铁锂/i],
  ["NCA", /\bNCA\b|lithium nickel cobalt alumin(i)?um oxide|LiNiCoAlO/i],
  ["NMC", /\bN[CM][MC]\d*\b|LiNi\w{0,4}Mn\w{0,6}Co|LiNi\w{0,4}Co\w{0,6}Mn|lithium[- ]nickel[- ]manganese[- ]cobalt|nickel[- ](mangan|manganese)[- ](kobalt|cobalt)|nickel[- ](kobalt|cobalt)[- ](mangan|manganese)|三元/i],
  ["LMO", /\bLMO\b|LiMn2O4|lithium manganese oxide|锰酸锂/i],
  ["LCO", /\bLCO\b|LiCoO2|lithium cobalt oxide|钴酸锂/i],
  ["LTO", /\bLTO\b|lithium titanate|Li4Ti5O12/i],
  ["Na-ion", /sodium[- ]ion|Na-ion|钠离子/i],
];

/** Detect chemistry codes mentioned in a text, strongest-signal first. */
export function detectChemistry(text: string): ChemistryCode[] {
  const out: ChemistryCode[] = [];
  for (const [code, re] of CHEMISTRY_PATTERNS) if (re.test(text) && !out.includes(code)) out.push(code);
  return out;
}

export function normaliseChemistry(value: string): ChemistryCode | null {
  const v = value.trim();
  const direct = CHEMISTRY_CODES.find((c) => c.toLowerCase() === v.toLowerCase());
  if (direct) return direct;
  if (/^NCM\d*$/i.test(v) || /^NMC\d*$/i.test(v)) return "NMC";
  return detectChemistry(v)[0] ?? null;
}

export interface CasEntry {
  cas: string;
  name: string;
  element?: string; // dominant element for CRM mapping
  role?: "cathode" | "anode" | "electrolyte" | "binder" | "separator" | "current_collector" | "housing" | "other";
  chemistry?: ChemistryCode;
}

export const CAS_TABLE: CasEntry[] = [
  { cas: "7439-93-2", name: "Lithium", element: "lithium" },
  { cas: "7440-48-4", name: "Cobalt", element: "cobalt" },
  { cas: "7440-02-0", name: "Nickel", element: "nickel" },
  { cas: "7439-96-5", name: "Manganese", element: "manganese" },
  { cas: "7439-95-4", name: "Magnesium", element: "magnesium" },
  { cas: "7429-90-5", name: "Aluminium", element: "aluminium", role: "current_collector" },
  { cas: "7440-50-8", name: "Copper", element: "copper", role: "current_collector" },
  { cas: "7782-42-5", name: "Graphite", element: "graphite", role: "anode" },
  { cas: "7440-44-0", name: "Carbon", role: "anode" },
  { cas: "1333-86-4", name: "Carbon black", role: "anode" },
  { cas: "346417-97-8", name: "Lithium nickel manganese cobalt oxide", element: "cobalt", role: "cathode", chemistry: "NMC" },
  { cas: "182442-95-1", name: "Lithium nickel manganese cobalt oxide", element: "cobalt", role: "cathode", chemistry: "NMC" },
  { cas: "193214-24-3", name: "Lithium nickel cobalt aluminium oxide", element: "cobalt", role: "cathode", chemistry: "NCA" },
  { cas: "12190-79-3", name: "Lithium cobalt oxide", element: "cobalt", role: "cathode", chemistry: "LCO" },
  { cas: "15365-14-7", name: "Lithium iron phosphate", element: "phosphorus", role: "cathode", chemistry: "LFP" },
  { cas: "12057-17-9", name: "Lithium manganese oxide", element: "manganese", role: "cathode", chemistry: "LMO" },
  { cas: "12031-65-1", name: "Lithium nickel oxide", element: "nickel", role: "cathode" },
  { cas: "1313-13-9", name: "Manganese dioxide", element: "manganese", role: "cathode" },
  { cas: "21324-40-3", name: "Lithium hexafluorophosphate", element: "lithium", role: "electrolyte" },
  { cas: "96-49-1", name: "Ethylene carbonate", role: "electrolyte" },
  { cas: "616-38-6", name: "Dimethyl carbonate", role: "electrolyte" },
  { cas: "623-53-0", name: "Ethyl methyl carbonate", role: "electrolyte" },
  { cas: "105-58-8", name: "Diethyl carbonate", role: "electrolyte" },
  { cas: "108-32-7", name: "Propylene carbonate", role: "electrolyte" },
  { cas: "24937-79-9", name: "Polyvinylidene fluoride", role: "binder" },
  { cas: "9003-07-0", name: "Polypropylene", role: "separator" },
  { cas: "9002-88-4", name: "Polyethylene", role: "separator" },
  { cas: "9004-32-4", name: "Carboxymethyl cellulose sodium", role: "binder" },
  { cas: "9003-55-8", name: "Styrene-butadiene rubber", role: "binder" },
  { cas: "7782-44-7", name: "Oxygen" },
  { cas: "12597-68-1", name: "Stainless steel", role: "housing" },
  { cas: "7439-89-6", name: "Iron", element: "iron", role: "housing" },
];

export const CAS_BY_NUMBER = new Map(CAS_TABLE.map((e) => [e.cas, e]));

export const CAS_RE = /\b(\d{2,7}-\d{2}-\d)\b/g;

/** CAS check digit validation (weighted sum mod 10). */
export function isValidCas(cas: string): boolean {
  const m = cas.match(/^(\d{2,7})-(\d{2})-(\d)$/);
  if (!m) return false;
  const digits = (m[1] + m[2]).split("").reverse();
  const sum = digits.reduce((acc, d, i) => acc + Number(d) * (i + 1), 0);
  return sum % 10 === Number(m[3]);
}

/**
 * EU Critical Raw Materials Act (Reg. (EU) 2024/1252) entries relevant to Li-ion packs.
 * Keys are the `element` values used in CAS_TABLE.
 */
export const BATTERY_CRMS: Record<string, string> = {
  lithium: "Lithium",
  cobalt: "Cobalt",
  nickel: "Nickel (battery grade)",
  manganese: "Manganese (battery grade)",
  graphite: "Natural graphite",
  copper: "Copper",
  aluminium: "Aluminium / bauxite",
  magnesium: "Magnesium",
  phosphorus: "Phosphorus / phosphate rock",
};

/** Map a chemistry code to the CRMs it necessarily contains. */
export const CHEMISTRY_CRMS: Record<ChemistryCode, string[]> = {
  NMC: ["lithium", "nickel", "manganese", "cobalt"],
  NCA: ["lithium", "nickel", "cobalt", "aluminium"],
  LFP: ["lithium", "phosphorus"],
  LMO: ["lithium", "manganese"],
  LCO: ["lithium", "cobalt"],
  LMFP: ["lithium", "manganese", "phosphorus"],
  LTO: ["lithium"],
  "Na-ion": [],
  other: [],
};

export interface CompositionEntry {
  name: string;
  cas: string | null;
  pctMin: number | null;
  pctMax: number | null;
}

/**
 * Name-vs-CAS consistency. Returns a human message when the declared name clashes
 * with the reference name for that CAS (e.g. "Magnesium" with manganese's CAS), or
 * when "magnesium" appears in an NMC composition where manganese is expected.
 */
export function compositionNameIssue(entry: CompositionEntry, chemistry?: ChemistryCode | null): string | null {
  const name = entry.name.toLowerCase();
  if (entry.cas) {
    const ref = CAS_BY_NUMBER.get(entry.cas);
    if (ref?.element && ["manganese", "magnesium", "cobalt", "nickel", "lithium"].includes(ref.element)) {
      const declared = ["manganese", "magnesium", "mangan", "cobalt", "kobalt", "nickel", "lithium"].find((w) => name.includes(w));
      const normalisedDeclared = declared === "mangan" ? "manganese" : declared === "kobalt" ? "cobalt" : declared;
      if (normalisedDeclared && normalisedDeclared !== ref.element && !name.includes(ref.element)) {
        return `Declared "${entry.name}" but CAS ${entry.cas} is ${ref.name}.`;
      }
    }
    if (entry.cas && !isValidCas(entry.cas)) return `CAS ${entry.cas} fails the check-digit test.`;
  }
  const mixedOxide = /(nickel|kobalt|cobalt)/i.test(name) && /lithium|oxid|dioxid/i.test(name);
  if (/magnesium/i.test(name) && !/manganese|mangan/i.test(name) && (chemistry === "NMC" || chemistry === "LMO" || mixedOxide)) {
    return `"${entry.name}" listed in ${chemistry ? `an ${chemistry}` : "a nickel–cobalt cathode"} composition; manganese is the expected cathode metal. Likely a translation error (DE "Mangan" ≠ "Magnesium").`;
  }
  return null;
}

/** Derive CRMs present from composition entries and chemistry. */
export function deriveCrms(entries: CompositionEntry[], chemistry?: ChemistryCode | null): string[] {
  const found = new Set<string>();
  for (const e of entries) {
    const ref = e.cas ? CAS_BY_NUMBER.get(e.cas) : undefined;
    const pctOk = e.pctMax === null || e.pctMax > 0.1;
    if (!pctOk) continue;
    if (ref?.element && BATTERY_CRMS[ref.element]) found.add(ref.element);
    if (ref?.chemistry) CHEMISTRY_CRMS[ref.chemistry].forEach((c) => found.add(c));
    for (const key of Object.keys(BATTERY_CRMS)) if (e.name.toLowerCase().includes(key)) found.add(key);
  }
  if (chemistry) CHEMISTRY_CRMS[chemistry].forEach((c) => found.add(c));
  return [...found].map((k) => BATTERY_CRMS[k]).sort();
}
