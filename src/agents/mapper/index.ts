/**
 * Agent 5 — Mapper. Reconciles candidate facts from every document into one
 * value per catalog field, with provenance. Deterministic precedence decides;
 * the LLM only consolidates free-text fields and must cite the facts it used.
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { DocTypeSchema, ScopeSchema } from "../_kit/schemas";
import { deriveCrms, normaliseChemistry, type CompositionEntry } from "@/domain/chemistry";
import { LMT_FIELDS, type FieldDef } from "@/domain/fields/lmt-v4";
import { valuesEqual } from "@/domain/normalise";
import type { DocType, FieldStatus, Provenance } from "@/domain/types";

const FactIn = z.object({
  id: z.string(),
  documentId: z.string(),
  docType: DocTypeSchema,
  role: z.enum(["own", "network", "supplier_reply"]),
  page: z.number(),
  fieldId: z.string(),
  value: z.unknown(),
  display: z.string(),
  unit: z.string().nullable(),
  quote: z.string(),
  quoteVerified: z.boolean(),
  scope: ScopeSchema,
  confidence: z.number(),
});
type FactIn = z.infer<typeof FactIn>;

const Input = z.object({
  facts: z.array(FactIn),
  documents: z.array(z.object({ id: z.string(), docType: DocTypeSchema.nullable(), title: z.string(), sourceUrl: z.string().nullable(), role: z.enum(["own", "network", "supplier_reply"]) })),
  org: z.object({ legalName: z.string(), address: z.string().nullable(), email: z.string().nullable(), website: z.string().nullable() }),
});

const MappedField = z.object({
  fieldId: z.string(),
  status: z.enum(["filled", "flagged", "gap", "deferred", "na", "awaiting_bms", "per_battery"]),
  value: z.unknown(),
  display: z.string().nullable(),
  unit: z.string().nullable(),
  factId: z.string().nullable(),
  sourceFactIds: z.array(z.string()),
  provenance: z.enum(["own_document", "network", "supplier_reply", "org_profile", "system", "manual"]).nullable(),
  note: z.string().nullable(),
  rejected: z.array(z.object({ factId: z.string(), reason: z.string() })),
});
export type MappedField = z.infer<typeof MappedField>;
const Output = z.object({ fields: z.array(MappedField) });

const DOC_WEIGHT: Partial<Record<DocType, number>> = { supplier_reply: 100, doc: 80, pack_spec: 78, un38_3: 72, sds: 70, manual: 60, cell_datasheet: 40, unknown: 45 };
const ROLE_PROVENANCE: Record<FactIn["role"], Provenance> = { own: "own_document", network: "network", supplier_reply: "supplier_reply" };

function score(f: FactIn): number {
  const roleBonus = f.role === "supplier_reply" ? 30 : f.role === "own" ? 5 : 0;
  return (DOC_WEIGHT[f.docType] ?? 50) + roleBonus + f.confidence * 20 + (f.quoteVerified ? 5 : 0);
}

const empty = (fieldId: string, status: FieldStatus, note: string | null = null): MappedField => ({ fieldId, status, value: null, display: null, unit: null, factId: null, sourceFactIds: [], provenance: null, note, rejected: [] });

const ConsolidateOut = z.object({ value: z.string(), usedFactIds: z.array(z.string()).min(1) });

export const mapperAgent = defineAgent({
  name: "mapper",
  version: "1.0.0",
  description: "Reconcile candidate facts into one value per passport field with provenance and precedence.",
  input: Input,
  output: Output,
  async run({ facts, documents, org }, ctx) {
    const out: MappedField[] = [];
    const byField = new Map<string, FactIn[]>();
    for (const f of facts) byField.set(f.fieldId, [...(byField.get(f.fieldId) ?? []), f]);

    const pick = async (def: FieldDef): Promise<MappedField> => {
      const cands = byField.get(def.id) ?? [];
      const rejected: MappedField["rejected"] = [];
      const ok = cands.filter((f) => {
        if (def.level === "pack" && f.scope === "cell") {
          rejected.push({ factId: f.id, reason: "cell-level value cannot fill a pack-level field" });
          return false;
        }
        return true;
      });
      if (!ok.length) return { ...empty(def.id, "gap", rejected.length ? "Only cell-level values found; pack value needed" : null), rejected };
      const ranked = [...ok].sort((a, b) => score(b) - score(a));
      const best = ranked[0];
      const agreeing = ranked.filter((f) => valuesEqual(f.value, best.value)).map((f) => f.id);
      let value = best.value;
      let display = best.display;
      let note: string | null = agreeing.length > 1 ? `${agreeing.length} sources agree` : null;

      // Free-text consolidation (e.g. extinguishing media phrased differently across documents).
      const distinct = ranked.filter((f, i) => ranked.findIndex((g) => valuesEqual(g.value, f.value)) === i);
      if ((def.valueType === "text" || def.valueType === "list") && distinct.length > 1) {
        const llm = await ctx.llm({
          role: "fast",
          system: `Consolidate several source statements for the passport field "${def.name}" into one concise value. Use only information present in the sources; do not add anything. Cite the fact ids you used.`,
          user: JSON.stringify(distinct.slice(0, 6).map((f) => ({ id: f.id, docType: f.docType, value: f.display, quote: f.quote }))),
          schema: ConsolidateOut,
          schemaName: "consolidate",
          maxTokens: 1024,
        });
        const valid = llm && llm.data.usedFactIds.every((id) => distinct.some((f) => f.id === id));
        if (llm && valid) {
          value = def.valueType === "list" ? llm.data.value.split(/[,;]\s*/).filter(Boolean) : llm.data.value;
          display = llm.data.value;
          note = `consolidated from ${llm.data.usedFactIds.length} sources`;
          ctx.note(`merged: consolidated ${def.id}`);
        } else if (llm) ctx.note(`rejected consolidation for ${def.id}: cited unknown facts`);
      }
      return {
        fieldId: def.id,
        status: "filled",
        value,
        display,
        unit: best.unit,
        factId: best.id,
        sourceFactIds: ranked.filter((f) => def.valueType === "number" || agreeing.includes(f.id)).map((f) => f.id),
        provenance: ROLE_PROVENANCE[best.role],
        note,
        rejected,
      };
    };

    const composition = facts.filter((f) => f.fieldId === "composition_entry");
    const compositionFromBest = (() => {
      if (!composition.length) return [];
      // Use the composition table of the single best document (mixing tables from different packs is wrong).
      const docScores = new Map<string, number>();
      for (const f of composition) docScores.set(f.documentId, Math.max(docScores.get(f.documentId) ?? 0, score(f)));
      const bestDoc = [...docScores.entries()].sort((a, b) => b[1] - a[1])[0][0];
      // One row per CAS number: SDS tables often list "Al" and "Aluminium" separately; keep the fuller name.
      const byKey = new Map<string, (typeof composition)[number]>();
      for (const f of composition.filter((x) => x.documentId === bestDoc)) {
        const e = f.value as CompositionEntry;
        const key = e.cas ?? e.name.toLowerCase();
        const prev = byKey.get(key);
        if (!prev || e.name.length > (prev.value as CompositionEntry).name.length) byKey.set(key, f);
      }
      return [...byKey.values()];
    })();

    for (const def of LMT_FIELDS) {
      if (def.status === "deferred") {
        out.push(empty(def.id, "deferred", def.statusNote ?? null));
        continue;
      }
      if (def.status === "na") {
        out.push(empty(def.id, "na", def.statusNote ?? null));
        continue;
      }
      if (def.defaultOwner === "bms") {
        out.push(empty(def.id, "awaiting_bms", "Awaiting BMS feed"));
        continue;
      }
      switch (def.id) {
        case "unique_identifier":
        case "manufacturing_date":
        case "batch_or_serial":
          out.push(empty(def.id, "per_battery", "Set per battery from the packing list"));
          continue;
        case "battery_category":
          out.push({ ...empty(def.id, "filled"), value: "LMT battery", display: "LMT battery", provenance: "system", note: "Category of this product line" });
          continue;
        case "unit_rated_capacity": {
          // Guidance v4, data point 51: "Same as data point 11".
          const model = out.find((r) => r.fieldId === "rated_capacity");
          out.push(model?.status === "filled" ? { ...model, fieldId: def.id, provenance: "system", note: "Same as data point 11 (rated capacity of the model)" } : empty(def.id, "per_battery", "Same as data point 11 once rated capacity is known"));
          continue;
        }
        case "battery_status":
          out.push({ ...empty(def.id, "filled"), value: "original", display: "Original (at placing on the market)", provenance: "system" });
          continue;
        case "responsible_operator":
        case "manufacturer_identification":
          out.push({ ...empty(def.id, "filled"), value: org.legalName, display: org.legalName, provenance: "org_profile", note: "Brand places the battery on the market under its own name" });
          continue;
        case "manufacturer_contact":
          out.push(org.address ? { ...empty(def.id, "filled"), value: org.address, display: `${org.address}${org.email ? ` · ${org.email}` : ""}`, provenance: "org_profile" } : empty(def.id, "gap"));
          continue;
        case "manufacturer_web_email":
          out.push(org.website || org.email ? { ...empty(def.id, "filled"), value: [org.website, org.email].filter(Boolean).join(" · "), display: [org.website, org.email].filter(Boolean).join(" · "), provenance: "org_profile" } : empty(def.id, "gap"));
          continue;
        case "eu_declaration_of_conformity": {
          const d = documents.find((x) => x.docType === "doc");
          out.push(d ? { ...empty(def.id, "filled"), value: d.sourceUrl ?? d.title, display: d.title, provenance: d.role === "network" ? "network" : "own_document", note: "Linked declaration; see Validator for its legal basis" } : empty(def.id, "gap"));
          continue;
        }
        case "critical_raw_materials": {
          const chem = normaliseChemistry(String((await pick(LMT_FIELDS.find((f) => f.id === "battery_chemistry")!)).value ?? ""));
          const crms = deriveCrms(compositionFromBest.map((f) => f.value as CompositionEntry), chem);
          out.push(crms.length ? { ...empty(def.id, "filled"), value: crms, display: crms.join(", "), sourceFactIds: compositionFromBest.map((f) => f.id), factId: compositionFromBest[0]?.id ?? null, provenance: compositionFromBest[0] ? ROLE_PROVENANCE[compositionFromBest[0].role] : "system", note: `Derived from ${compositionFromBest.length ? "composition table" : "chemistry"}${chem ? ` (${chem})` : ""}; percentages per CRM still needed` } : empty(def.id, "gap"));
          continue;
        }
        case "hazardous_substances":
        case "detailed_composition": {
          if (!compositionFromBest.length) {
            out.push(empty(def.id, "gap"));
            continue;
          }
          const entries = compositionFromBest.map((f) => f.value as CompositionEntry);
          const display = compositionFromBest.map((f) => f.display).join("; ");
          out.push({ ...empty(def.id, "filled"), value: entries, display, factId: compositionFromBest[0].id, sourceFactIds: compositionFromBest.map((f) => f.id), provenance: ROLE_PROVENANCE[compositionFromBest[0].role], note: def.id === "hazardous_substances" ? "From SDS composition table" : "Cathode/anode/electrolyte detail still to confirm with the cell maker" });
          continue;
        }
        case "waste_battery_information": {
          // Never copy disposal advice: the Validator judges it. Only a direct statement fills this.
          out.push(await pick(def));
          continue;
        }
        default:
          out.push(await pick(def));
      }
    }
    return { fields: out };
  },
});
