/**
 * Agent 2 — Intake. Classifies a document and pulls its identity before any
 * expensive reading: type, languages, supplier, model/article codes, cell vs pack.
 * Heuristics and LLM run independently; disagreement → needsReview, never forced.
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { IntakeSummarySchema, PageInputSchema } from "../_kit/schemas";
import { extractCompanies, extractModelCodes, extractVoltage, looksCellLevel } from "@/domain/extract";
import type { DocType, IntakeSummary } from "@/domain/types";
import { INTAKE_SYSTEM, intakeUser } from "./prompt";

const Input = z.object({
  fileName: z.string(),
  pages: z.array(PageInputSchema).min(1),
  /** Page 1 as an image: used when the document has no usable text layer (scans). */
  firstPageImage: z.string().nullable().optional(),
});

const LlmOut = z.object({
  docType: z.enum(["sds", "un38_3", "doc", "cell_datasheet", "pack_spec", "invoice", "packing_list", "supplier_reply", "manual", "unknown"]),
  confidence: z.number().min(0).max(1),
  languages: z.array(z.string()).max(4),
  manufacturerName: z.string().nullable(),
  supplierName: z.string().nullable(),
  brandName: z.string().nullable(),
  modelCodes: z.array(z.string()).max(10),
  articleNumbers: z.array(z.string()).max(10),
  scope: z.enum(["pack", "cell", "unknown"]),
  reason: z.string(),
});

const SIGNALS: [DocType, RegExp, number][] = [
  ["sds", /safety data sheet|sicherheitsdatenblatt|material safety|\bm?sds\b|安全技术说明书|section\s*1\b.*identification|abschnitt\s*1/i, 3],
  ["un38_3", /un\s?38\.3|test summary|prüfungszusammenfassung|测试概要|lithium battery test summary|T\.?1.*altitude/i, 3],
  ["doc", /declaration of conformity|konformitätserklärung|déclaration de conformité|ce[- ]erklärung|we declare|wir erklären|wird bestätigt, dass|anforderungen der folgenden|richtlinien entspricht|harmoni[sz]ed standards?|hamonisierte norm|harmonisierte norm/i, 4],
  ["cell_datasheet", /specification|datasheet|product spec|cell model|INR\d{5}|cycle life|discharge characteristics|规格书/i, 1],
  ["pack_spec", /battery pack specification|akku(pack)? spezifikation|pack spec/i, 2],
  ["invoice", /\binvoice\b|rechnung|proforma|发票/i, 3],
  ["packing_list", /packing list|packliste|装箱单|serial no/i, 2],
  ["manual", /user manual|bedienungsanleitung|instructions for use|gebrauchsanweisung/i, 2],
];

export function detectLanguages(text: string): string[] {
  const langs: string[] = [];
  const cjk = (text.match(/[一-鿿]/g) ?? []).length;
  if (cjk > 20) langs.push("zh");
  const de = (text.match(/\b(und|der|die|das|nicht|mit|für|gemäß|Batterie|Hersteller)\b/gi) ?? []).length;
  const en = (text.match(/\b(the|and|with|for|battery|manufacturer|not)\b/gi) ?? []).length;
  if (de > 8) langs.push("de");
  if (en > 8 || !langs.length) langs.push("en");
  return langs;
}

export function heuristicIntake(fileName: string, pages: { page: number; text: string }[]): IntakeSummary {
  const head = pages.slice(0, 2).map((p) => p.text).join("\n");
  const all = pages.map((p) => p.text).join("\n");
  const scores = new Map<DocType, number>();
  for (const [t, re, w] of SIGNALS) {
    const hits = (head.match(new RegExp(re.source, "gi")) ?? []).length + (re.test(fileName) ? 2 : 0);
    if (hits) scores.set(t, (scores.get(t) ?? 0) + hits * w);
  }
  if (/sds|msds/i.test(fileName)) scores.set("sds", (scores.get("sds") ?? 0) + 4);
  if (/un38|38\.3|pruefungszusammenfassung/i.test(fileName)) scores.set("un38_3", (scores.get("un38_3") ?? 0) + 4);
  if (/\bCE\b|conformity|konformit/i.test(fileName)) scores.set("doc", (scores.get("doc") ?? 0) + 4);
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const [top, second] = ranked;
  const docType: DocType = top?.[0] ?? "unknown";
  const confidence = !top ? 0.2 : Math.min(0.95, 0.5 + (top[1] - (second?.[1] ?? 0)) / 20);

  const codes = extractModelCodes(head);
  const companies = extractCompanies(head);
  const voltages = extractVoltage(all).filter((f) => f.fieldId === "nominal_voltage");
  const cell = docType === "cell_datasheet" || looksCellLevel(voltages[0]?.value as number | undefined, head);
  const manufacturer = companies.find((c) => c.confidence >= 0.7)?.display ?? companies[0]?.display ?? null;
  return {
    docType,
    docTypeConfidence: Number(confidence.toFixed(2)),
    languages: detectLanguages(all),
    supplierName: manufacturer,
    manufacturerName: manufacturer,
    brandName: null,
    modelCodes: [...new Set(codes.filter((c) => c.fieldId !== "article_number").map((c) => String(c.value)))].slice(0, 8),
    articleNumbers: [...new Set(codes.filter((c) => c.fieldId === "article_number").map((c) => String(c.value)))].slice(0, 8),
    scope: cell ? "cell" : voltages.length || /akku|battery pack|e-bike|pedelec/i.test(head) ? "pack" : "unknown",
    needsReview: confidence < 0.55,
    reasons: top ? [`keyword score ${top[0]}=${top[1]}${second ? `, next ${second[0]}=${second[1]}` : ""}`] : ["no document-type keywords found"],
    mode: "heuristic",
  };
}

export const intakeAgent = defineAgent({
  name: "intake",
  version: "1.0.0",
  description: "Classify a document and extract its identity (type, languages, supplier, model codes, cell vs pack).",
  input: Input,
  output: IntakeSummarySchema,
  async run({ fileName, pages, firstPageImage }, ctx) {
    const h = heuristicIntake(fileName, pages);
    // Scans: no text to classify from, so the vision model looks at page 1 instead.
    const scanned = pages.slice(0, 2).reduce((n, p) => n + p.text.trim().length, 0) < 80 && !!firstPageImage;
    const user = intakeUser(fileName, pages);
    const llm = await ctx.llm({
      role: scanned ? "vision" : "fast",
      system: INTAKE_SYSTEM,
      user: scanned ? [{ type: "text", text: `${user}\n\nThe document is scanned: classify it from the image of page 1.` }, { type: "image", mime: "image/png", base64: firstPageImage! }] : user,
      schema: LlmOut,
      schemaName: "intake",
      maxTokens: 2048,
    });
    if (!llm) return h;

    const l = llm.data;
    const agree = l.docType === h.docType;
    ctx.note(`merged: llm=${l.docType}(${l.confidence}) heuristic=${h.docType}(${h.docTypeConfidence})`);
    const docType = agree || l.confidence >= 0.6 ? l.docType : h.docType;
    const conf = agree ? Math.max(l.confidence, h.docTypeConfidence) : Math.min(l.confidence, 0.6);
    const clean = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter((x) => x.length >= 3 && /\d/.test(x)))];
    // Only keep LLM codes that literally occur in the text (no invented codes).
    const text = pages.map((p) => p.text).join("\n").replace(/\s+/g, "");
    // Scans have no text to check codes against: keep them, but the document goes to review.
    const present = (c: string) => scanned || text.includes(c.replace(/\s+/g, ""));
    return {
      docType,
      docTypeConfidence: Number(conf.toFixed(2)),
      languages: [...new Set([...l.languages.map((x) => x.toLowerCase().slice(0, 2)), ...h.languages])],
      supplierName: l.supplierName ?? h.supplierName,
      manufacturerName: l.manufacturerName ?? h.manufacturerName,
      brandName: l.brandName,
      modelCodes: clean([...l.modelCodes.filter(present), ...h.modelCodes]).slice(0, 10),
      articleNumbers: clean([...l.articleNumbers.filter(present), ...h.articleNumbers]).slice(0, 10),
      scope: l.scope !== "unknown" ? l.scope : h.scope,
      needsReview: (!agree && conf < 0.75) || scanned,
      reasons: [l.reason, ...(scanned ? ["classified from the page image (scan)"] : []), ...h.reasons],
      mode: "merged",
    };
  },
});
