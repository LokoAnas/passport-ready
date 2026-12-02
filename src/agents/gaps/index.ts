/**
 * Agent 7 — Gap Analyst. Every applicable field without a trustworthy value
 * becomes a gap with an owner (supplier / cell maker / brand) and the document
 * that would close it. The LLM may only choose from a fixed list of documents.
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { DocTypeSchema } from "../_kit/schemas";
import { getField } from "@/domain/fields/lmt-v4";

const EVIDENCE_DOCS = [
  "pack specification sheet",
  "safety data sheet (current, REACH format)",
  "UN38.3 test report (full)",
  "EU declaration of conformity under Regulation (EU) 2023/1542",
  "cell manufacturer datasheet",
  "end-of-line test records per serial number",
  "dismantling manual",
  "bill of materials with part numbers",
  "label artwork",
  "brand company profile",
  "BMS data feed",
] as const;

const Input = z.object({
  fields: z.array(z.object({ fieldId: z.string(), status: z.string(), note: z.string().nullable() })),
  flaggedFieldIds: z.array(z.string()),
  presentDocTypes: z.array(DocTypeSchema),
  supplierName: z.string().nullable(),
});

const Gap = z.object({
  fieldId: z.string(),
  name: z.string(),
  owner: z.enum(["supplier", "cell_maker", "brand", "bms"]),
  reason: z.string(),
  askFor: z.string(),
  evidenceDoc: z.enum(EVIDENCE_DOCS),
  priority: z.enum(["blocking", "needed", "conditional"]),
});
const Output = z.object({ gaps: z.array(Gap), summary: z.object({ total: z.number(), byOwner: z.record(z.string(), z.number()) }) });

const LlmOut = z.object({ picks: z.array(z.object({ fieldId: z.string(), evidenceDoc: z.enum(EVIDENCE_DOCS) })) });

function defaultEvidence(fieldId: string): (typeof EVIDENCE_DOCS)[number] {
  const def = getField(fieldId);
  if (!def) return "pack specification sheet";
  if (def.defaultOwner === "brand") return fieldId === "separate_collection_symbol" || fieldId === "symbols_meaning" ? "label artwork" : fieldId === "eu_declaration_of_conformity" ? "EU declaration of conformity under Regulation (EU) 2023/1542" : "brand company profile";
  if (def.category === "per_unit") return "end-of-line test records per serial number";
  if (fieldId === "dismantling_information" || fieldId === "safety_measures") return "dismantling manual";
  if (fieldId === "component_part_numbers") return "bill of materials with part numbers";
  if (fieldId === "test_reports") return "UN38.3 test report (full)";
  if (def.defaultOwner === "cell_maker") return "cell manufacturer datasheet";
  if (def.typicalSources.includes("sds") && !def.typicalSources.includes("pack_spec")) return "safety data sheet (current, REACH format)";
  return "pack specification sheet";
}

export const gapAnalystAgent = defineAgent({
  name: "gaps",
  version: "1.0.0",
  description: "Turn unfilled or flagged fields into owned, actionable gaps.",
  input: Input,
  output: Output,
  async run({ fields, flaggedFieldIds, presentDocTypes, supplierName }, ctx) {
    const gaps: z.infer<typeof Gap>[] = [];
    for (const f of fields) {
      const def = getField(f.fieldId);
      if (!def) continue;
      const flagged = flaggedFieldIds.includes(f.fieldId);
      if (f.status !== "gap" && !flagged) continue;
      const owner = def.defaultOwner === "system" || def.defaultOwner === "bms" ? "brand" : def.defaultOwner;
      const seenIn = def.typicalSources.filter((s) => presentDocTypes.includes(s));
      const reason = flagged
        ? "Value found but flagged by the Validator; needs a corrected source"
        : f.note
          ? f.note
          : seenIn.length
            ? `Usually in the ${seenIn.join("/").replace("_", ".")} but not found in the uploaded version`
            : `No uploaded document covers this field`;
      gaps.push({
        fieldId: def.id,
        name: def.name,
        owner: owner as z.infer<typeof Gap>["owner"],
        reason,
        askFor: def.askFor,
        evidenceDoc: defaultEvidence(def.id),
        priority: def.status === "conditional" ? "conditional" : def.access === "public" ? "blocking" : "needed",
      });
    }

    // LLM refines which document to ask for, choosing only from the fixed list.
    if (gaps.length) {
      const llm = await ctx.llm({
        role: "fast",
        system: `For each missing EU LMT battery-passport field, choose the single document a ${supplierName ?? "battery supplier"} is most likely to already have that contains it. Choose only from the allowed list.`,
        user: JSON.stringify({ presentDocuments: presentDocTypes, gaps: gaps.map((g) => ({ fieldId: g.fieldId, name: g.name, current: g.evidenceDoc })) }),
        schema: LlmOut,
        schemaName: "gap_evidence",
        maxTokens: 2048,
      });
      if (llm) {
        let changed = 0;
        for (const p of llm.data.picks) {
          const g = gaps.find((x) => x.fieldId === p.fieldId);
          if (g && g.owner !== "brand" && g.evidenceDoc !== p.evidenceDoc) {
            g.evidenceDoc = p.evidenceDoc;
            changed++;
          }
        }
        ctx.note(`merged: LLM refined evidence document for ${changed} gap(s)`);
      }
    }
    const byOwner: Record<string, number> = {};
    for (const g of gaps) byOwner[g.owner] = (byOwner[g.owner] ?? 0) + 1;
    const order = { blocking: 0, needed: 1, conditional: 2 };
    gaps.sort((a, b) => order[a.priority] - order[b.priority]);
    return { gaps, summary: { total: gaps.length, byOwner } };
  },
});
