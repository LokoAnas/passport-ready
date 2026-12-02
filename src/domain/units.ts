/**
 * Deterministic number and unit normalisation. No LLM ever converts units.
 * Handles German decimal commas, thousands separators, unit prefixes and ranges.
 */

export type CanonicalUnit = "V" | "Ah" | "Wh" | "kg" | "°C" | "%" | "W" | "mΩ" | "cycles" | "C";

interface UnitSpec {
  canonical: CanonicalUnit;
  factor: number;
}

/** Lower-cased alias → canonical unit and multiplication factor. */
const UNIT_ALIASES: Record<string, UnitSpec> = {
  v: { canonical: "V", factor: 1 },
  vdc: { canonical: "V", factor: 1 },
  volt: { canonical: "V", factor: 1 },
  volts: { canonical: "V", factor: 1 },
  mv: { canonical: "V", factor: 0.001 },
  ah: { canonical: "Ah", factor: 1 },
  mah: { canonical: "Ah", factor: 0.001 },
  wh: { canonical: "Wh", factor: 1 },
  kwh: { canonical: "Wh", factor: 1000 },
  kg: { canonical: "kg", factor: 1 },
  g: { canonical: "kg", factor: 0.001 },
  "°c": { canonical: "°C", factor: 1 },
  "℃": { canonical: "°C", factor: 1 },
  c: { canonical: "C", factor: 1 }, // C-rate; callers disambiguate from °C
  "%": { canonical: "%", factor: 1 },
  w: { canonical: "W", factor: 1 },
  kw: { canonical: "W", factor: 1000 },
  "mω": { canonical: "mΩ", factor: 1 },
  mohm: { canonical: "mΩ", factor: 1 },
  "ω": { canonical: "mΩ", factor: 1000 },
  ohm: { canonical: "mΩ", factor: 1000 },
  cycles: { canonical: "cycles", factor: 1 },
  cycle: { canonical: "cycles", factor: 1 },
  zyklen: { canonical: "cycles", factor: 1 },
  次: { canonical: "cycles", factor: 1 },
};

export function canonicalUnit(unit: string | null | undefined): UnitSpec | null {
  if (!unit) return null;
  const u = unit.trim().toLowerCase().replace(/\s+/g, "").replace("º", "°").replace("deg", "°");
  return UNIT_ALIASES[u] ?? null;
}

/**
 * Parse a number written in EN or DE style.
 * "1.234,5" → 1234.5, "1,234.5" → 1234.5, "16,0" → 16, "3.6" → 3.6, "−20" → -20
 */
export function parseLocaleNumber(input: string): number | null {
  let s = input.trim().replace(/[−‒–]/g, "-").replace(/\s/g, "");
  if (!/^[-+]?[\d.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Whichever comes last is the decimal separator.
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const decimals = s.length - lastComma - 1;
    const commaCount = (s.match(/,/g) ?? []).length;
    // "1,234" (exactly 3 digits after a single comma, >3 total digits) is ambiguous; treat as thousands only if >1 group.
    // "4,900" (one comma, exactly 3 digits after it) reads as a thousands separator, as in EN datasheets.
    s = commaCount > 1 || decimals === 3 ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if ((s.match(/\./g) ?? []).length > 1) {
    s = s.replace(/\./g, ""); // "1.234.567"
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface Quantity {
  value: number;
  unit: CanonicalUnit;
  raw: string;
}

const NUM = String.raw`[-+−]?\d+(?:[.,]\d+)*`;
const UNIT_RE = String.raw`(kwh|wh|mah|ah|mv|vdc|v|kg|g|°\s?c|℃|kw|w|mΩ|mohm|Ω|ohm|cycles?|zyklen|次|%)`;

/** Parse "36V", "16,0 Ah", "576 Wh", "2.9kg", "4,200 mAh" into a canonical quantity. */
export function parseQuantity(text: string, expected?: CanonicalUnit): Quantity | null {
  const re = new RegExp(`(${NUM})\\s*${UNIT_RE}(?![a-z])`, "i");
  const all = [...text.matchAll(new RegExp(re.source, "gi"))];
  for (const m of all) {
    const spec = canonicalUnit(m[2]);
    const n = parseLocaleNumber(m[1]);
    if (!spec || n === null) continue;
    if (expected && spec.canonical !== expected) continue;
    return { value: round(n * spec.factor), unit: spec.canonical, raw: m[0] };
  }
  return null;
}

/** All quantities of one unit in a text, in order. */
export function findQuantities(text: string, unit: CanonicalUnit): Quantity[] {
  const re = new RegExp(`(${NUM})\\s*${UNIT_RE}(?![a-z])`, "gi");
  const out: Quantity[] = [];
  for (const m of text.matchAll(re)) {
    const spec = canonicalUnit(m[2]);
    const n = parseLocaleNumber(m[1]);
    if (spec && n !== null && spec.canonical === unit) out.push({ value: round(n * spec.factor), unit, raw: m[0] });
  }
  return out;
}

export interface Range {
  min: number;
  max: number;
  unit: CanonicalUnit;
  raw: string;
}

/** Parse "-20 ~ 60 °C", "-20°C to +45°C", "von -10 bis 40 °C", "0℃~45℃". */
export function parseTemperatureRange(text: string): Range | null {
  const t = text.replace(/[−‒–—]/g, "-");
  const re = new RegExp(
    String.raw`(${NUM})\s*(?:°\s?C|℃)?\s*(?:~|～|to|bis|-|—|…|\.\.)\s*\+?(${NUM})\s*(?:°\s?C|℃)`,
    "i",
  );
  const m = t.match(re);
  if (!m) return null;
  const a = parseLocaleNumber(m[1]);
  const b = parseLocaleNumber(m[2]);
  if (a === null || b === null) return null;
  return { min: Math.min(a, b), max: Math.max(a, b), unit: "°C", raw: m[0] };
}

export function round(n: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** Relative difference, symmetric. */
export function relDiff(a: number, b: number): number {
  if (a === b) return 0;
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
}

export function formatQuantity(value: number, unit?: string | null): string {
  const v = Number.isInteger(value) ? String(value) : String(round(value, 3));
  return unit ? `${v} ${unit}` : v;
}

/** Normalise any LLM- or regex-produced value for a numeric field. */
export function normaliseNumeric(value: unknown, unitHint: string | null | undefined, expected?: string): { value: number; unit: string } | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const spec = canonicalUnit(unitHint ?? expected);
    if (spec && expected && spec.canonical !== expected && !(expected === "°C" && spec.canonical === "C")) return null;
    return { value: round(value * (spec?.factor ?? 1)), unit: spec?.canonical ?? expected ?? unitHint ?? "" };
  }
  if (typeof value === "string") {
    const withUnit = unitHint && !/[a-z%°℃Ω]/i.test(value) ? `${value} ${unitHint}` : value;
    const q = parseQuantity(withUnit, expected as CanonicalUnit | undefined);
    if (q) return { value: q.value, unit: q.unit };
    const n = parseLocaleNumber(value);
    if (n !== null && expected) return { value: n, unit: expected };
  }
  return null;
}
