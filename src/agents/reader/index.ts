/**
 * Agent 3 — Reader (Nemotron Super VL). Reads one page: image + text layer →
 * candidate facts, each with a verbatim quote that is verified against the page.
 * Loop 1: supplier replies re-enter here as documents of type "supplier_reply".
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { DocTypeSchema, FactCandidateSchema, type FactCandidate } from "../_kit/schemas";
import { extractAll, quoteAppears } from "@/domain/extract";
import { fieldsForDocType, getField, isKnownFieldId } from "@/domain/fields/lmt-v4";
import { normaliseFactValue, valuesEqual } from "@/domain/normalise";
import { READER_SYSTEM, readerUser } from "./prompt";

const LLM_AUX = ["rated_energy", "cell_model", "un_number", "test_report_ref", "cell_nominal_voltage", "cell_capacity", "cell_cycle_life", "article_number"];

const Input = z.object({
  docType: DocTypeSchema,
  page: z.number().int().min(1),
  pageCount: z.number().int().min(1),
  text: z.string(),
  imagePngBase64: z.string().nullable(),
  docScope: z.enum(["pack", "cell", "unknown"]).default("unknown"),
});

const LlmOut = z.object({
  facts: z
    .array(
      z.object({
        fieldId: z.string(),
        value: z.union([z.string(), z.number()]),
        unit: z.string().nullable().optional(),
        quote: z.string(),
        scope: z.enum(["pack", "cell", "unknown"]).optional(),
      }),
    )
    .max(60),
  composition: z
    .array(
      z.object({
        name: z.string(),
        cas: z.string().nullable().optional(),
        pctMin: z.number().nullable().optional(),
        pctMax: z.number().nullable().optional(),
        quote: z.string(),
      }),
    )
    .max(40)
    .default([]),
});

const Output = z.object({ facts: z.array(FactCandidateSchema), dropped: z.array(z.string()) });

function inferScope(fieldId: string, value: unknown, given: FactCandidate["scope"], docScope: FactCandidate["scope"]): FactCandidate["scope"] {
  if (fieldId.startsWith("cell_")) return "cell";
  // A cell datasheet/SDS describes a cell: none of its values are pack values.
  if (docScope === "cell" && !["cited_legislation", "disposal_advice", "composition_entry", "un_number", "supplier_name", "battery_chemistry", "extinguishing_agent", "hazardous_substances"].includes(fieldId)) return "cell";
  if (typeof value === "number") {
    if (fieldId.endsWith("voltage") && value < 4.5) return "cell";
    if (fieldId === "battery_mass" && value < 0.15) return "cell";
  }
  if (given && given !== "unknown") return given;
  return docScope;
}

export const readerAgent = defineAgent({
  name: "reader",
  version: "1.0.0",
  description: "Read one page (image + text layer) into evidence-backed candidate facts.",
  input: Input,
  output: Output,
  async run(input, ctx) {
    const { docType, page, text } = input;
    const dropped: string[] = [];
    const facts: FactCandidate[] = [];

    // 1) Deterministic extraction — always runs.
    for (const h of extractAll(text)) {
      const n = normaliseFactValue(h.fieldId, h.value, h.unit);
      if (!n) continue;
      facts.push({ fieldId: h.fieldId, value: n.value, display: n.display, unit: n.unit, raw: h.raw, quote: h.quote, quoteVerified: true, page, scope: inferScope(h.fieldId, n.value, h.scope, input.docScope), confidence: h.confidence, extractor: "heuristic" });
    }

    // 2) Vision LLM.
    const fields = fieldsForDocType(docType);
    const user = readerUser({ docType, page, pageCount: input.pageCount, text, fields, auxIds: LLM_AUX });
    const llm = await ctx.llm({
      role: "vision",
      system: READER_SYSTEM,
      user: input.imagePngBase64 ? [{ type: "text", text: user }, { type: "image", mime: "image/png", base64: input.imagePngBase64 }] : user,
      schema: LlmOut,
      schemaName: "page_facts",
      maxTokens: 6000,
    });
    if (!llm) return { facts, dropped };

    const hasText = text.trim().length > 40;
    const llmFacts: FactCandidate[] = [];
    const accept = (fieldId: string, rawValue: unknown, unit: string | null, quote: string, scope: FactCandidate["scope"] | undefined) => {
      if (!isKnownFieldId(fieldId)) return void dropped.push(`unknown field ${fieldId}`);
      const n = normaliseFactValue(fieldId, rawValue, unit);
      if (!n) return void dropped.push(`${fieldId}: could not normalise "${String(JSON.stringify(rawValue)).slice(0, 60)}"`);
      const verified = hasText ? quoteAppears(quote, text) : false;
      let confidence = 0.8;
      if (hasText && !verified) confidence = 0.3; // quote not on page → likely hallucinated
      if (!hasText) confidence = 0.55; // scan: image-only evidence, capped
      if (confidence < 0.35) return void dropped.push(`${fieldId}: quote not found on page ("${quote.slice(0, 60)}")`);
      const def = getField(fieldId);
      llmFacts.push({ fieldId, value: n.value, display: n.display, unit: n.unit, raw: String(typeof rawValue === "object" ? JSON.stringify(rawValue) : rawValue), quote: quote.slice(0, 400), quoteVerified: verified, page, scope: inferScope(fieldId, n.value, scope ?? (def?.level === "pack" ? input.docScope : "unknown"), input.docScope), confidence, extractor: "llm" });
    };
    for (const f of llm.data.facts) accept(f.fieldId, f.value, f.unit ?? null, f.quote, f.scope);
    for (const c of llm.data.composition) accept("composition_entry", { name: c.name, cas: c.cas ?? null, pctMin: c.pctMin ?? null, pctMax: c.pctMax ?? c.pctMin ?? null }, null, c.quote, "unknown");

    // 3) Merge: agreement boosts confidence; disagreement keeps both for the Mapper.
    ctx.note(`merged: ${facts.length} heuristic + ${llmFacts.length} llm facts on page ${page}`);
    for (const lf of llmFacts) {
      const twin = facts.find((h) => h.fieldId === lf.fieldId && valuesEqual(h.value, lf.value));
      if (twin) {
        twin.extractor = "both";
        twin.confidence = Math.min(0.99, Math.max(twin.confidence, lf.confidence) + 0.15);
        if (lf.scope !== "unknown" && twin.scope === "unknown") twin.scope = lf.scope;
      } else facts.push(lf);
    }
    return { facts, dropped };
  },
});
