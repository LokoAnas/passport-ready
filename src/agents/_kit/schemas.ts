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
});
export type FactCandidate = z.infer<typeof FactCandidateSchema>;
