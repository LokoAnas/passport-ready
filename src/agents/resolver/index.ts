/**
 * Agent 4 — Resolver. Decides which supplier and which supplier pack model each
 * document describes. Exact code matches are automatic; spec fingerprints and
 * LLM proposals always need a human confirmation (article numbers often differ
 * between a brand's declaration and the supplier's SDS).
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { IntakeSummarySchema } from "../_kit/schemas";
import { fingerprintMatch, modelKey, supplierKey } from "@/domain/identity";

const Fingerprint = z.object({ voltage_v: z.number().optional(), capacity_ah: z.number().optional(), energy_wh: z.number().optional(), chemistry: z.string().optional() });

const Input = z.object({
  documents: z.array(z.object({ documentId: z.string(), title: z.string(), intake: IntakeSummarySchema, fingerprint: Fingerprint })),
  knownModels: z.array(z.object({ supplierModelId: z.string(), supplierId: z.string(), supplierKey: z.string(), supplierName: z.string(), key: z.string(), codes: z.array(z.string()), fingerprint: Fingerprint })),
  /** Supplier the user named, e.g. "Greenway" (Brand B flow). */
  supplierHint: z.string().nullable().default(null),
});

const Link = z.object({
  documentId: z.string(),
  supplierKey: z.string().nullable(),
  supplierName: z.string().nullable(),
  modelKey: z.string().nullable(),
  codes: z.array(z.string()),
  fingerprint: Fingerprint,
  matchType: z.enum(["exact_code", "spec_fingerprint", "llm_proposed", "new_model", "none"]),
  matchedSupplierModelId: z.string().nullable(),
  score: z.number().min(0).max(1),
  needsConfirmation: z.boolean(),
  reason: z.string(),
});
const Output = z.object({ links: z.array(Link) });

const LlmOut = z.object({ candidateIndex: z.number().int().min(-1), confidence: z.number().min(0).max(1), reason: z.string() });

const SYSTEM = `You match a battery document to a known supplier pack model. You get the document's identity (supplier, codes, specs) and up to 5 candidate models from the same supplier.
Answer with the index of the candidate that is the SAME physical battery pack, or -1 if none clearly is.
Same pack requires the same supplier and compatible specs (voltage, capacity, energy, chemistry). Different article numbers can still be the same pack when a brand relabels it, but say so in the reason. Be conservative: when unsure, answer -1.`;

export const resolverAgent = defineAgent({
  name: "resolver",
  version: "1.0.0",
  description: "Link documents to suppliers and supplier pack models (exact code → fingerprint → LLM proposal).",
  input: Input,
  output: Output,
  async run({ documents, knownModels: graph, supplierHint }, ctx) {
    const links: z.infer<typeof Link>[] = [];
    // Pack-level supplier documents first, so a DoC or invoice can match a pack found in the same batch.
    const rank = (d: (typeof documents)[number]) => (d.intake.scope === "cell" ? 3 : d.intake.docType === "doc" ? 2 : ["sds", "un38_3", "pack_spec"].includes(d.intake.docType) ? 0 : 1);
    const ordered = [...documents].sort((a, b) => rank(a) - rank(b));
    const packSupplierDocs = ordered.filter((d) => d.intake.scope !== "cell" && d.intake.docType !== "doc" && (d.intake.manufacturerName || d.intake.supplierName));
    const dominant = supplierHint ?? packSupplierDocs[0]?.intake.manufacturerName ?? packSupplierDocs[0]?.intake.supplierName ?? null;
    // Known models = the graph + packs discovered earlier in this batch (no id yet).
    const knownModels: (Omit<(typeof graph)[number], "supplierModelId" | "supplierId"> & { supplierModelId: string | null; supplierId: string | null })[] = [...graph];

    for (const d of ordered) {
      const isCellDoc = d.intake.scope === "cell" || d.intake.docType === "cell_datasheet";
      const name = d.intake.docType === "doc" ? dominant : (d.intake.manufacturerName ?? d.intake.supplierName ?? dominant);
      const sKey = name ? supplierKey(name) : null;
      const modelCodes = d.intake.modelCodes.filter((c) => !/^(INR|ICR|IMR|NCR)\d/i.test(c));
      const codes = [...modelCodes, ...d.intake.articleNumbers];
      const keys = codes.map(modelKey);
      const base = { documentId: d.documentId, supplierKey: sKey, supplierName: name, codes, fingerprint: d.fingerprint };

      // Cell documents describe the cell maker's product, never a pack model.
      if (isCellDoc) {
        links.push({ ...base, codes: d.intake.modelCodes, modelKey: null, matchType: "none", matchedSupplierModelId: null, score: 0, needsConfirmation: false, reason: "cell-level document: linked to the cell maker, not to a pack model" });
        continue;
      }

      // 1) Exact code.
      const exact = knownModels.find((m) => m.codes.map(modelKey).some((k) => keys.includes(k)) || keys.includes(m.key));
      if (exact) {
        links.push({ ...base, supplierKey: exact.supplierKey, supplierName: exact.supplierName, modelKey: exact.key, matchType: "exact_code", matchedSupplierModelId: exact.supplierModelId, score: 1, needsConfirmation: false, reason: `model code ${exact.key} matches` });
        continue;
      }
      // 2) Spec fingerprint within the same supplier (or any supplier for a brand DoC).
      const sameSupplier = knownModels.filter((m) => d.intake.docType === "doc" || (sKey && (m.supplierKey === sKey || m.supplierKey.includes(sKey) || sKey.includes(m.supplierKey))));
      const fp = sameSupplier.map((m) => ({ m, r: fingerprintMatch(d.fingerprint, m.fingerprint) })).filter((x) => x.r.match).sort((a, b) => b.r.score - a.r.score)[0];
      if (fp) {
        links.push({ ...base, supplierKey: fp.m.supplierKey, supplierName: fp.m.supplierName, modelKey: fp.m.key, matchType: "spec_fingerprint", matchedSupplierModelId: fp.m.supplierModelId, score: 0.75, needsConfirmation: true, reason: `specs match ${fp.m.key} (${fp.r.detail})${codes.length ? `; codes ${codes.join(", ")} differ` : ""} — confirm it is the same pack` });
        continue;
      }
      // 3) LLM proposal among same-supplier graph candidates.
      const graphCands = sameSupplier.filter((m) => m.supplierModelId).slice(0, 5);
      if (graphCands.length) {
        const llm = await ctx.llm({
          role: "fast",
          system: SYSTEM,
          user: JSON.stringify({ document: { title: d.title, supplier: name, codes, specs: d.fingerprint }, candidates: graphCands.map((c, i) => ({ index: i, key: c.key, codes: c.codes, specs: c.fingerprint })) }),
          schema: LlmOut,
          schemaName: "model_match",
          maxTokens: 1024,
        });
        if (llm && llm.data.candidateIndex >= 0 && llm.data.candidateIndex < graphCands.length && llm.data.confidence >= 0.6) {
          const c = graphCands[llm.data.candidateIndex];
          links.push({ ...base, supplierKey: c.supplierKey, supplierName: c.supplierName, modelKey: c.key, matchType: "llm_proposed", matchedSupplierModelId: c.supplierModelId, score: Math.min(0.7, llm.data.confidence), needsConfirmation: true, reason: `proposed: ${llm.data.reason}` });
          continue;
        }
      }
      // 4) A new pack model needs a real model code from a pack-level supplier document.
      //    Brand article numbers (DoC, invoices) never create graph models.
      const mk = d.intake.docType !== "doc" ? (modelCodes.map(modelKey).find((k) => k.length >= 5 && /[A-Z]/.test(k)) ?? null) : null;
      if (mk) {
        knownModels.push({ supplierModelId: null, supplierId: null, supplierKey: sKey ?? "", supplierName: name ?? "", key: mk, codes: modelCodes, fingerprint: d.fingerprint });
        links.push({ ...base, modelKey: mk, matchType: "new_model", matchedSupplierModelId: null, score: 0.6, needsConfirmation: false, reason: `new pack model ${mk} for ${name ?? "unknown supplier"}` });
      } else {
        links.push({ ...base, modelKey: null, matchType: "none", matchedSupplierModelId: null, score: 0, needsConfirmation: true, reason: codes.length ? `only article numbers (${codes.join(", ")}) and no matching specs` : "no model code or matching specs" });
      }
    }
    return { links };
  },
});
