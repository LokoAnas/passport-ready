import { z } from "zod";
import { DOC_TYPES } from "@/domain/types";

export const DocTypeSchema = z.enum(DOC_TYPES);
export const ScopeSchema = z.enum(["pack", "cell", "unknown"]);

export const IntakeSummarySchema = z.object({
  docType: DocTypeSchema,
  docTypeConfidence: z.number().min(0).max(1),
  languages: z.array(z.string()),
  supplierName: z.string().nullable(),
  manufacturerName: z.string().nullable(),
  brandName: z.string().nullable(),
  modelCodes: z.array(z.string()),
  articleNumbers: z.array(z.string()),
  scope: ScopeSchema,
  needsReview: z.boolean(),
  reasons: z.array(z.string()),
  mode: z.enum(["llm", "heuristic", "merged"]),
});

export const PageInputSchema = z.object({
  page: z.number().int().min(1),
  text: z.string(),
});

/** Normalised page box [x0, y0, x1, y1] in 0..1, origin top-left. */
export const BoxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export const PageKindSchema = z.enum(["text", "mixed", "scan", "garbled", "blank"]);
/** Layout facts the Reader needs: page kind and the text layer's line boxes. */
export const PageLayoutInputSchema = z.object({
  kind: PageKindSchema,
  lines: z.array(z.object({ t: z.string(), b: BoxSchema })).default([]),
});

/** A value read from a document page, with evidence. Output of the Reader. */
export const FactCandidateSchema = z.object({
  fieldId: z.string(),
  value: z.unknown(),
  display: z.string(),
  unit: z.string().nullable(),
  raw: z.string(),
  quote: z.string(),
  quoteVerified: z.boolean(),
  page: z.number().int().min(1),
  scope: ScopeSchema,
  confidence: z.number().min(0).max(1),
  extractor: z.enum(["llm", "heuristic", "both"]),
  /** Where the evidence was read: the PDF text layer, or the page image (vision transcript). */
  evidence: z.enum(["text", "image"]).default("text"),
  /** Location of the evidence on the page, and how it was found. */
  bbox: BoxSchema.nullable().default(null),
  bboxSource: z.enum(["text_layer", "model"]).nullable().default(null),
});
export type FactCandidate = z.infer<typeof FactCandidateSchema>;
