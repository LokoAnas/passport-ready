/** Label matching shared by `npm run eval` and the benchmark: tolerant where documents are, strict on numbers. */
import { normaliseChemistry } from "@/domain/chemistry";

export interface Label {
  fieldId: string;
  value: unknown;
  unit?: string;
  scope?: "pack" | "cell" | "unknown";
  page: number;
  quote: string;
}
export interface LabelFile {
  documentId: string;
  status: string;
  labels: Label[];
  expectFlags?: string[];
}
export interface FactLike {
  id: string;
  field_id: string;
  value: unknown;
  page_no: number;
  scope: string;
}

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9一-鿿]+/g, "");

export function same(fieldId: string, label: unknown, fact: unknown): boolean {
  if (label === null || fact === null || fact === undefined) return false;
  if (typeof label === "number") return typeof fact === "number" && Math.abs(label - fact) <= Math.max(Math.abs(label), 1e-9) * 0.01;
  if (fieldId === "battery_chemistry") return normaliseChemistry(String(label)) === normaliseChemistry(String(fact));
  if (Array.isArray(label)) {
    const f = new Set((Array.isArray(fact) ? fact : [fact]).map(norm));
    const hits = label.filter((x) => [...f].some((y) => y.includes(norm(x)) || norm(x).includes(y)));
    return hits.length >= Math.ceil(label.length / 2);
  }
  if (typeof label === "object") {
    const l = label as Record<string, unknown>;
    const f = fact as Record<string, unknown>;
    if ("min" in l || "max" in l) return Number(l.min) === Number(f.min) && Number(l.max) === Number(f.max);
    if ("cas" in l || "name" in l) {
      if (l.cas && f.cas) return l.cas === f.cas;
      return norm(f.name).includes(norm(l.name)) || norm(l.name).includes(norm(f.name));
    }
    return JSON.stringify(l) === JSON.stringify(f);
  }
  const a = norm(label);
  const b = norm(fact);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
}

export interface LabelScore {
  labels: number;
  found: number;
  page: number;
  scopeErrors: number;
  missed: string[];
  extra: number;
  matchedIds: string[];
}

/** Greedy one-to-one matching of labels to extracted facts (prefers the labelled page). */
export function scoreLabels(labels: Label[], facts: FactLike[]): LabelScore {
  let found = 0;
  let page = 0;
  let scopeErrors = 0;
  const used = new Set<string>();
  const missed: string[] = [];
  for (const l of labels) {
    const candidates = facts.filter((f) => f.field_id === l.fieldId && !used.has(f.id) && same(l.fieldId, l.value, f.value));
    const best = candidates.find((f) => f.page_no === l.page) ?? candidates[0];
    if (!best) {
      missed.push(`${l.fieldId}=${typeof l.value === "object" ? JSON.stringify(l.value) : l.value} (p.${l.page})`);
      continue;
    }
    used.add(best.id);
    found++;
    if (best.page_no === l.page) page++;
    if (l.scope && l.scope !== "unknown" && best.scope !== "unknown" && best.scope !== l.scope) scopeErrors++;
  }
  const labelled = new Set(labels.map((l) => l.fieldId));
  const extra = facts.filter((f) => labelled.has(f.field_id) && !used.has(f.id)).length;
  return { labels: labels.length, found, page, scopeErrors, missed, extra, matchedIds: [...used] };
}
