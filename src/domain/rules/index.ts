/**
 * Deterministic Validator rules. Each rule is pure: context in, flags out.
 * Rules run before (and regardless of) the LLM judge, so every Appendix flag is
 * caught even with no model available.
 */
import { compositionNameIssue, normaliseChemistry, type ChemistryCode, type CompositionEntry } from "../chemistry";
import { getField } from "../fields/lmt-v4";
import { relDiff } from "../units";
import type { DocType, FactRow, Severity } from "../types";

export interface RuleDoc {
  id: string;
  title: string;
  doc_type: DocType | null;
}

export interface MappedField {
  fieldId: string;
  value: unknown;
  display: string | null;
  factId: string | null;
  sourceFactIds: string[];
}

export interface RuleContext {
  documents: RuleDoc[];
  facts: FactRow[]; // all facts considered for this battery model (own + network)
  fields: MappedField[];
}

export interface RuleFlag {
  rule_id: string;
  severity: Severity;
  title: string;
  message: string;
  field_id: string | null;
  document_id: string | null;
  evidence: { document_id?: string; page_no?: number; quote?: string }[];
}

export interface Rule {
  id: string;
  title: string;
  run(ctx: RuleContext): RuleFlag[];
}

const ev = (f: FactRow) => ({ document_id: f.document_id, page_no: f.page_no, quote: f.quote });
const docTitle = (ctx: RuleContext, id: string) => ctx.documents.find((d) => d.id === id)?.title ?? "document";
const factsBy = (ctx: RuleContext, fieldId: string) => ctx.facts.filter((f) => f.field_id === fieldId);
const fieldValue = (ctx: RuleContext, id: string) => ctx.fields.find((f) => f.fieldId === id);
/** Documents that actually supplied values to this passport (excludes supplier-wide evidence). */
const valueDocIds = (ctx: RuleContext) => new Set(ctx.facts.filter((f) => ctx.fields.some((m) => m.sourceFactIds.includes(f.id) || m.factId === f.id)).map((f) => f.document_id));

function perDocument(ctx: RuleContext, fieldId: string, pred: (f: FactRow) => boolean) {
  const byDoc = new Map<string, FactRow[]>();
  for (const f of factsBy(ctx, fieldId).filter(pred)) byDoc.set(f.document_id, [...(byDoc.get(f.document_id) ?? []), f]);
  return byDoc;
}

export const RULES: Rule[] = [
  {
    id: "R001",
    title: "Cites the repealed Battery Directive 2006/66/EC",
    run(ctx) {
      const out: RuleFlag[] = [];
      for (const [docId, facts] of perDocument(ctx, "cited_legislation", (f) => String(f.value).startsWith("2006/66"))) {
        out.push({
          rule_id: "R001",
          severity: "warn",
          title: this.title,
          message: `${docTitle(ctx, docId)} cites Directive 2006/66/EC, repealed by Regulation (EU) 2023/1542. Ask the supplier for a current revision before relying on its compliance statements.`,
          field_id: null,
          document_id: docId,
          evidence: facts.slice(0, 2).map(ev),
        });
      }
      return out;
    },
  },
  {
    id: "R002",
    title: "Cites US law only, no EU legislation",
    run(ctx) {
      const out: RuleFlag[] = [];
      const laws = factsBy(ctx, "cited_legislation");
      for (const d of ctx.documents) {
        const own = laws.filter((f) => f.document_id === d.id);
        const us = own.filter((f) => String(f.value).startsWith("US") || String(f.value).startsWith("California"));
        const eu = own.filter((f) => /2023\/1542|REACH|CLP|2006\/66|RoHS|EMC/.test(String(f.value)));
        if (us.length && !eu.length) {
          out.push({
            rule_id: "R002",
            severity: "warn",
            title: this.title,
            message: `${d.title} references ${us.map((f) => f.value).join(", ")} but no EU legislation (REACH, CLP, Regulation 2023/1542). An SDS for the EU market must follow REACH Annex II.`,
            field_id: null,
            document_id: d.id,
            evidence: us.slice(0, 2).map(ev),
          });
        }
      }
      return out;
    },
  },
  {
    id: "R003",
    title: "Unsafe or non-compliant disposal advice",
    run(ctx) {
      const out: RuleFlag[] = [];
      for (const [docId, facts] of perDocument(ctx, "disposal_advice", () => true)) {
        out.push({
          rule_id: "R003",
          severity: "critical",
          title: this.title,
          message: `${docTitle(ctx, docId)} advises burial, landfill or household-waste disposal. Waste LMT batteries must go to separate collection (Regulation 2023/1542, Art. 59–60). Do not copy this text into the passport's end-of-life field.`,
          field_id: "waste_battery_information",
          document_id: docId,
          evidence: facts.slice(0, 2).map(ev),
        });
      }
      return out;
    },
  },
  {
    id: "R004",
    title: "Composition name does not match CAS / chemistry",
    run(ctx) {
      const chemistry = normaliseChemistry(String(fieldValue(ctx, "battery_chemistry")?.value ?? "")) as ChemistryCode | null;
      const out: RuleFlag[] = [];
      for (const f of factsBy(ctx, "composition_entry")) {
        const issue = compositionNameIssue(f.value as CompositionEntry, chemistry);
        if (issue) {
          out.push({ rule_id: "R004", severity: "error", title: this.title, message: `${docTitle(ctx, f.document_id)}: ${issue}`, field_id: "hazardous_substances", document_id: f.document_id, evidence: [ev(f)] });
        }
      }
      return out;
    },
  },
  {
    id: "R005",
    title: "Voltage × capacity does not match rated energy",
    run(ctx) {
      const v = Number(fieldValue(ctx, "nominal_voltage")?.value);
      const ah = Number(fieldValue(ctx, "rated_capacity")?.value);
      const docs = valueDocIds(ctx);
      const energies = factsBy(ctx, "rated_energy").filter((f) => f.scope !== "cell" && docs.has(f.document_id));
      if (!v || !ah || !energies.length) return [];
      const expected = v * ah;
      const bad = energies.filter((e) => relDiff(Number(e.value), expected) > 0.03);
      return bad.slice(0, 1).map((e) => ({
        rule_id: "R005",
        severity: "error" as Severity,
        title: this.title,
        message: `${v} V × ${ah} Ah = ${Math.round(expected)} Wh, but ${docTitle(ctx, e.document_id)} states ${e.display}. One of the three values is wrong or refers to a different pack.`,
        field_id: "rated_capacity",
        document_id: e.document_id,
        evidence: [ev(e)],
      }));
    },
  },
  {
    id: "R006",
    title: "Cell-level value used for a pack-level field",
    run(ctx) {
      const out: RuleFlag[] = [];
      for (const m of ctx.fields) {
        const def = getField(m.fieldId);
        if (!def || def.level !== "pack" || !m.factId) continue;
        const fact = ctx.facts.find((f) => f.id === m.factId);
        if (fact?.scope === "cell") {
          out.push({ rule_id: "R006", severity: "error", title: this.title, message: `${def.name} is filled from a cell-level value (${fact.display}); the passport needs the pack value.`, field_id: def.id, document_id: fact.document_id, evidence: [ev(fact)] });
        }
      }
      return out;
    },
  },
  {
    id: "R007",
    title: "Declaration of conformity does not cite Regulation (EU) 2023/1542",
    run(ctx) {
      const out: RuleFlag[] = [];
      for (const d of ctx.documents.filter((x) => x.doc_type === "doc")) {
        const laws = factsBy(ctx, "cited_legislation").filter((f) => f.document_id === d.id);
        if (!laws.some((f) => String(f.value).includes("2023/1542"))) {
          out.push({
            rule_id: "R007",
            severity: "error",
            title: this.title,
            message: `${d.title} cites ${laws.map((f) => f.value).join(", ") || "no battery legislation"} but not Regulation (EU) 2023/1542. The passport's DoC link (row 43) needs a declaration under the Battery Regulation.`,
            field_id: "eu_declaration_of_conformity",
            document_id: d.id,
            evidence: laws.slice(0, 2).map(ev),
          });
        }
      }
      return out;
    },
  },
  {
    id: "R009",
    title: "Sources disagree on a value",
    run(ctx) {
      const out: RuleFlag[] = [];
      for (const m of ctx.fields) {
        const def = getField(m.fieldId);
        if (!def || def.valueType !== "number" || m.sourceFactIds.length < 2) continue;
        const facts = ctx.facts.filter((f) => m.sourceFactIds.includes(f.id) && f.scope !== "cell");
        const nums = facts.map((f) => Number(f.value)).filter(Number.isFinite);
        if (nums.length < 2) continue;
        const min = Math.min(...nums);
        const max = Math.max(...nums);
        if (relDiff(min, max) > 0.02) {
          out.push({ rule_id: "R009", severity: "warn", title: this.title, message: `${def.name}: sources give ${[...new Set(facts.map((f) => f.display))].join(" vs ")}. Confirm which applies to this pack.`, field_id: def.id, document_id: null, evidence: facts.slice(0, 3).map(ev) });
        }
      }
      return out;
    },
  },
  {
    id: "R010",
    title: "Composition percentages are impossible",
    run(ctx) {
      const out: RuleFlag[] = [];
      for (const [docId, facts] of perDocument(ctx, "composition_entry", () => true)) {
        const minSum = facts.reduce((s, f) => s + ((f.value as CompositionEntry).pctMin ?? 0), 0);
        if (minSum > 100.5) {
          out.push({ rule_id: "R010", severity: "error", title: this.title, message: `${docTitle(ctx, docId)}: minimum percentages add up to ${minSum.toFixed(1)} %, above 100 %.`, field_id: "detailed_composition", document_id: docId, evidence: facts.slice(0, 3).map(ev) });
        }
      }
      return out;
    },
  },
  {
    id: "R011",
    title: "Value outside the plausible range for an LMT pack",
    run(ctx) {
      const out: RuleFlag[] = [];
      for (const m of ctx.fields) {
        const def = getField(m.fieldId);
        const n = Number(m.value);
        if (!def?.plausible || !Number.isFinite(n) || m.value === null || m.value === undefined) continue;
        if (n < def.plausible[0] || n > def.plausible[1]) {
          const fact = ctx.facts.find((f) => f.id === m.factId);
          out.push({ rule_id: "R011", severity: "warn", title: this.title, message: `${def.name} = ${m.display}, outside ${def.plausible[0]}–${def.plausible[1]} ${def.unit ?? ""} expected for an LMT pack.`, field_id: def.id, document_id: fact?.document_id ?? null, evidence: fact ? [ev(fact)] : [] });
        }
      }
      return out;
    },
  },
  {
    id: "R012",
    title: "Chemistry differs between documents",
    run(ctx) {
      const docs = valueDocIds(ctx);
      const chem = factsBy(ctx, "battery_chemistry").filter((f) => docs.has(f.document_id));
      const codes = [...new Set(chem.map((f) => normaliseChemistry(String(f.value))).filter(Boolean))];
      if (codes.length < 2) return [];
      return [{ rule_id: "R012", severity: "warn", title: this.title, message: `Documents state different chemistries: ${codes.join(", ")}. Confirm the cell type used in this pack.`, field_id: "battery_chemistry", document_id: null, evidence: chem.slice(0, 3).map(ev) }];
    },
  },
];

export function runRules(ctx: RuleContext): RuleFlag[] {
  const flags = RULES.flatMap((r) => {
    try {
      return r.run(ctx);
    } catch (e) {
      return [{ rule_id: r.id, severity: "info" as Severity, title: `Rule ${r.id} failed`, message: String(e), field_id: null, document_id: null, evidence: [] }];
    }
  });
  const order: Record<Severity, number> = { critical: 0, error: 1, warn: 2, info: 3 };
  return flags.sort((a, b) => order[a.severity] - order[b.severity]);
}
