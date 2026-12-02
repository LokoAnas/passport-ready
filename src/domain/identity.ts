/** Deterministic identity normalisation for suppliers and models. */
import type { SpecFingerprint } from "./types";
import { relDiff } from "./units";

const LEGAL = /\b(co\.?|company|ltd\.?|limited|gmbh|ag|inc\.?|llc|corp(oration)?\.?|s\.a\.|b\.v\.|kg|&)\b|有限公司|股份/gi;
const GENERIC = /\b(battery|batteries|batterie|power|energy|new|technology|technologies|tech|electronics?|electric|industrial|industry|trading|international|group|manufacturing|science|sci|holding|e-?bike|akku)\b/gi;
const CITIES = /\b(dongguan|shenzhen|huizhou|changzhou|ningbo|xiamen|guangzhou|tianjin|suzhou|hangzhou|shanghai|beijing|jiangsu|guangdong|zhejiang|fujian|hong kong|hk)\b/gi;

/** "Dongguan Greenway Battery Co., Ltd." → "greenway"; "Huizhou Desay Battery Co., Ltd" → "desay". */
export function supplierKey(name: string): string {
  const k = name
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(LEGAL, " ")
    .replace(CITIES, " ")
    .replace(GENERIC, " ")
    .replace(/[^a-z0-9一-鿿 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join("-");
  return k || name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

/** "ZZ3611005-B" → "ZZ3611005B" */
export function modelKey(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function fingerprintMatch(a: SpecFingerprint, b: SpecFingerprint): { match: boolean; score: number; detail: string } {
  const checks: string[] = [];
  let matched = 0;
  let compared = 0;
  const cmp = (label: string, x?: number, y?: number, tol = 0.03) => {
    if (x === undefined || y === undefined) return;
    compared++;
    if (relDiff(x, y) <= tol) {
      matched++;
      checks.push(`${label} ${x}≈${y}`);
    } else checks.push(`${label} ${x}≠${y}`);
  };
  cmp("V", a.voltage_v, b.voltage_v, 0.02);
  cmp("Ah", a.capacity_ah, b.capacity_ah);
  cmp("Wh", a.energy_wh, b.energy_wh);
  if (a.chemistry && b.chemistry) {
    compared++;
    if (a.chemistry === b.chemistry) matched++;
    checks.push(`chem ${a.chemistry}${a.chemistry === b.chemistry ? "=" : "≠"}${b.chemistry}`);
  }
  const match = compared >= 2 && matched === compared;
  return { match, score: compared ? matched / compared : 0, detail: checks.join(", ") };
}

/** Pull "36V 16Ah" style specs and codes out of a free-text invoice line. */
export function parseInvoiceLine(line: string): { codes: string[]; voltage?: number; capacity?: number; energy?: number } {
  const v = line.match(/(\d+(?:[.,]\d+)?)\s*V\b/i);
  const ah = line.match(/(\d+(?:[.,]\d+)?)\s*Ah\b/i);
  const wh = line.match(/(\d+(?:[.,]\d+)?)\s*Wh\b/i);
  const codes = [...line.matchAll(/\b([A-Z]{1,4}[-]?\d{3,}[A-Z0-9-]*)\b/gi)].map((m) => m[1]).filter((c) => !/^\d+(V|AH|WH)$/i.test(c));
  const num = (m: RegExpMatchArray | null) => (m ? Number(m[1].replace(",", ".")) : undefined);
  return { codes, voltage: num(v), capacity: num(ah), energy: num(wh) };
}
