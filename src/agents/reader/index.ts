/**
 * Agent 3 — Reader (Nemotron Super VL). Reads one page into candidate facts, each with a
 * verbatim quote that is verified, the evidence source (text layer or page image), and where
 * it sits on the page.
 *
 * Reading strategy follows the page kind (from deterministic layout analysis):
 *   text     text layer first, image as support                                  (1 vision call)
 *   mixed    text layer + transcript of the image regions (stamps, labels, tables) (2 vision calls)
 *   scan     transcript of the image is the text                                  (2 vision calls)
 *   garbled  transcript replaces the broken text layer                            (2 vision calls)
 * Deterministic extractors run on every readable text, the transcript included.
 *
 * Loop 1: supplier replies re-enter here as documents of type "supplier_reply".
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { BoxSchema, DocTypeSchema, FactCandidateSchema, PageLayoutInputSchema, type FactCandidate } from "../_kit/schemas";
import { extractAll, quoteAppears } from "@/domain/extract";
import { fieldsForDocType, getField, isKnownFieldId } from "@/domain/fields/lmt-v4";
import { normaliseFactValue, valuesEqual } from "@/domain/normalise";
import { locateQuote, validBox, type Box } from "@/lib/pdf/layout";
import { READER_SYSTEM, readerUser, TRANSCRIBE_SYSTEM, transcribeUser, type PageKind } from "./prompt";

const LLM_AUX = ["rated_energy", "cell_model", "un_number", "test_report_ref", "cell_nominal_voltage", "cell_capacity", "cell_cycle_life", "article_number"];
/** Only an image can show these; asked for whenever the page image is available. */
const VISUAL_FIELDS = ["separate_collection_symbol", "symbols_meaning"];

const Input = z.object({
  docType: DocTypeSchema,
  page: z.number().int().min(1),
  pageCount: z.number().int().min(1),
  text: z.string(),
  imagePngBase64: z.string().nullable(),
  docScope: z.enum(["pack", "cell", "unknown"]).default("unknown"),
  /** From layout analysis; without it the kind is guessed from the text length. */
  layout: PageLayoutInputSchema.optional(),
  /** A transcript cached from an earlier read of this page (skips the transcription call). */
  transcript: z.string().nullable().optional(),
});

const VisualItem = z.object({
  type: z.string(),
  description: z.string(),
  text: z.string().nullable().optional(),
  box: z.array(z.number()).nullable().optional(),
});
const TranscribeOut = z.object({ text: z.string(), visual: z.array(VisualItem).max(30).default([]) });

const LlmOut = z.object({
  facts: z
    .array(
      z.object({
        fieldId: z.string(),
        value: z.union([z.string(), z.number()]),
        unit: z.string().nullable().optional(),
        quote: z.string(),
        scope: z.enum(["pack", "cell", "unknown"]).optional(),
        box: z.array(z.number()).nullable().optional(),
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
        box: z.array(z.number()).nullable().optional(),
      }),
    )
    .max(40)
    .default([]),
});

const Output = z.object({
  facts: z.array(FactCandidateSchema),
  dropped: z.array(z.string()),
  kind: z.enum(["text", "mixed", "scan", "garbled", "blank"]),
  transcript: z.string().nullable(),
  visual: z.array(z.object({ type: z.string(), description: z.string(), text: z.string().nullable(), box: BoxSchema.nullable() })),
});

function inferScope(fieldId: string, value: unknown, given: FactCandidate["scope"], docScope: FactCandidate["scope"]): FactCandidate["scope"] {
  if (fieldId.startsWith("cell_")) return "cell";
  // A cell datasheet/SDS describes a cell: none of its values are pack values.
  if (docScope === "cell" && !["cited_legislation", "disposal_advice", "composition_entry", "un_number", "supplier_name", "battery_chemistry", "extinguishing_agent", "hazardous_substances", ...VISUAL_FIELDS].includes(fieldId)) return "cell";
  if (typeof value === "number") {
    if (fieldId.endsWith("voltage") && value < 4.5) return "cell";
    if (fieldId === "battery_mass" && value < 0.15) return "cell";
  }
  if (given && given !== "unknown") return given;
  return docScope;
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4));
const isVisualQuote = (q: string) => /^\[[^\]]{3,80}\]$/.test(q.trim());

export const readerAgent = defineAgent({
  name: "reader",
  version: "2.0.0",
  description: "Read one page (text layer, page image, or both, by page kind) into located, evidence-backed facts.",
  input: Input,
  output: Output,
  async run(input, ctx) {
    const { docType, page, text } = input;
    const lines = input.layout?.lines ?? [];
    const kind: PageKind = input.layout?.kind ?? (text.trim().length > 40 ? "text" : input.imagePngBase64 ? "scan" : "blank");
    const dropped: string[] = [];
    const facts: FactCandidate[] = [];
    const layerUsable = kind === "text" || kind === "mixed";
    const layerText = layerUsable ? text : "";

    // 1) Transcribe the image when the text layer is missing, broken or incomplete.
    let transcript = input.transcript ?? null;
    const visual: z.infer<typeof Output>["visual"] = [];
    if (!transcript && kind !== "text" && kind !== "blank" && input.imagePngBase64) {
      const t = await ctx.llm({
        role: "vision",
        system: TRANSCRIBE_SYSTEM,
        user: [{ type: "text", text: transcribeUser({ docType, page, pageCount: input.pageCount, kind, textLayer: text }) }, { type: "image", mime: "image/png", base64: input.imagePngBase64 }],
        schema: TranscribeOut,
        schemaName: "page_transcript",
        maxTokens: 8000,
      });
      if (t) {
        transcript = t.data.text.trim() || null;
        for (const v of t.data.visual) visual.push({ type: v.type, description: v.description, text: v.text ?? null, box: validBox(v.box) });
        ctx.note(`transcribed ${kind} page ${page}: ${transcript?.length ?? 0} chars, ${visual.length} visual item(s)`);
      }
    }

    const place = (quote: string, modelBox: unknown, raw?: string): { bbox: Box | null; bboxSource: FactCandidate["bboxSource"] } => {
      let exact = layerUsable ? locateQuote(quote, lines) : null;
      // A quote spanning several lines: narrow to the line(s) holding the value itself.
      if (exact && raw && exact[3] - exact[1] > 0.03) {
        const inside = lines.filter((l) => l.b[1] >= exact![1] - 1e-6 && l.b[3] <= exact![3] + 1e-6);
        const tight = locateQuote(raw, inside);
        if (tight) exact = tight;
      }
      if (exact) return { bbox: exact, bboxSource: "text_layer" };
      const m = validBox(modelBox);
      return m ? { bbox: m, bboxSource: "model" } : { bbox: null, bboxSource: null };
    };

    // 2) Deterministic extraction on every readable text: text layer, then transcript.
    const addHeuristic = (src: string, evidence: "text" | "image", confidenceCap: number) => {
      for (const h of extractAll(src)) {
        const n = normaliseFactValue(h.fieldId, h.value, h.unit);
        if (!n) continue;
        if (facts.some((f) => f.fieldId === h.fieldId && valuesEqual(f.value, n.value))) continue;
        const loc = evidence === "text" ? place(h.quote, null, h.raw) : { bbox: null, bboxSource: null };
        facts.push({ fieldId: h.fieldId, value: n.value, display: n.display, unit: n.unit, raw: h.raw, quote: h.quote, quoteVerified: true, page, scope: inferScope(h.fieldId, n.value, h.scope, input.docScope), confidence: Math.min(h.confidence, confidenceCap), extractor: "heuristic", evidence, ...loc });
      }
    };
    if (layerText) addHeuristic(layerText, "text", 1);
    if (transcript) addHeuristic(transcript, "image", 0.7);

    // 3) Vision extraction over the image + every readable text.
    const fields = fieldsForDocType(docType);
    if (input.imagePngBase64) for (const id of VISUAL_FIELDS) if (!fields.some((f) => f.id === id)) fields.push(getField(id)!);
    const user = readerUser({ docType, page, pageCount: input.pageCount, kind, textLayer: layerText, transcript, fields: fields.filter(Boolean), auxIds: LLM_AUX });
    const llm = await ctx.llm({
      role: "vision",
      system: READER_SYSTEM,
      user: input.imagePngBase64 ? [{ type: "text", text: user }, { type: "image", mime: "image/png", base64: input.imagePngBase64 }] : user,
      schema: LlmOut,
      schemaName: "page_facts",
      maxTokens: 6000,
    });
    if (!llm) return { facts, dropped, kind, transcript, visual };

    const llmFacts: FactCandidate[] = [];
    const accept = (fieldId: string, rawValue: unknown, unit: string | null, quote: string, scope: FactCandidate["scope"] | undefined, box: unknown) => {
      if (!isKnownFieldId(fieldId)) return void dropped.push(`unknown field ${fieldId}`);
      const n = normaliseFactValue(fieldId, rawValue, unit);
      if (!n) return void dropped.push(`${fieldId}: could not normalise "${String(JSON.stringify(rawValue)).slice(0, 60)}"`);

      // Evidence check, strongest source first.
      let evidence: "text" | "image";
      let verified: boolean;
      let confidence: number;
      if (layerText && quoteAppears(quote, layerText)) {
        [evidence, verified, confidence] = ["text", true, 0.8];
      } else if (transcript && quoteAppears(quote, transcript)) {
        [evidence, verified, confidence] = ["image", true, 0.65]; // two independent vision reads agree
      } else if (isVisualQuote(quote) && visual.length) {
        // A symbol with no text: only if the transcription pass saw the same thing.
        const q = words(quote);
        const seen = visual.some((v) => [...words(`${v.description} ${v.text ?? ""}`)].some((w) => q.has(w)));
        if (!seen) return void dropped.push(`${fieldId}: symbol ${quote} not confirmed by the transcription`);
        [evidence, verified, confidence] = ["image", true, 0.6];
      } else if (!layerText && !transcript) {
        [evidence, verified, confidence] = ["image", false, 0.5]; // image-only page, transcription unavailable
      } else {
        return void dropped.push(`${fieldId}: quote not found on page ("${quote.slice(0, 60)}")`);
      }
      const def = getField(fieldId);
      llmFacts.push({
        fieldId,
        value: n.value,
        display: n.display,
        unit: n.unit,
        raw: String(typeof rawValue === "object" ? JSON.stringify(rawValue) : rawValue),
        quote: quote.slice(0, 400),
        quoteVerified: verified,
        page,
        scope: inferScope(fieldId, n.value, scope ?? (def?.level === "pack" ? input.docScope : "unknown"), input.docScope),
        confidence,
        extractor: "llm",
        evidence,
        ...place(quote, box, String(rawValue)),
      });
    };
    for (const f of llm.data.facts) accept(f.fieldId, f.value, f.unit ?? null, f.quote, f.scope, f.box);
    for (const c of llm.data.composition) accept("composition_entry", { name: c.name, cas: c.cas ?? null, pctMin: c.pctMin ?? null, pctMax: c.pctMax ?? c.pctMin ?? null }, null, c.quote, "unknown", c.box);

    // 4) Merge: agreement boosts confidence and fills a missing location; disagreement keeps both.
    ctx.note(`merged (${kind}): ${facts.length} heuristic + ${llmFacts.length} llm facts on page ${page}`);
    for (const lf of llmFacts) {
      const twin = facts.find((h) => h.fieldId === lf.fieldId && valuesEqual(h.value, lf.value));
      if (twin) {
        twin.extractor = "both";
        twin.confidence = Math.min(0.99, Math.max(twin.confidence, lf.confidence) + 0.15);
        if (lf.scope !== "unknown" && twin.scope === "unknown") twin.scope = lf.scope;
        if (!twin.bbox && lf.bbox) Object.assign(twin, { bbox: lf.bbox, bboxSource: lf.bboxSource });
      } else facts.push(lf);
    }
    return { facts, dropped, kind, transcript, visual };
  },
});
