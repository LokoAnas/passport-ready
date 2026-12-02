/**
 * Agent 6 — Validator. Deterministic rules first (src/domain/rules), then the
 * Nemotron Ultra judge looks for cross-field inconsistencies the rules cannot
 * express. Judge flags must cite existing field ids and verbatim quotes, and are
 * capped at "warn": a model can raise a question, never a hard failure.
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { DocTypeSchema } from "../_kit/schemas";
import { getField } from "@/domain/fields/lmt-v4";
import { runRules } from "@/domain/rules";
import type { FactRow } from "@/domain/types";

const Flag = z.object({
  rule_id: z.string(),
  source: z.enum(["rule", "judge"]),
  severity: z.enum(["info", "warn", "error", "critical"]),
  title: z.string(),
  message: z.string(),
  field_id: z.string().nullable(),
  document_id: z.string().nullable(),
  evidence: z.array(z.object({ document_id: z.string().optional(), page_no: z.number().optional(), quote: z.string().optional() })),
});

const Input = z.object({
  documents: z.array(z.object({ id: z.string(), title: z.string(), doc_type: DocTypeSchema.nullable() })),
  facts: z.array(z.custom<FactRow>()),
  fields: z.array(z.object({ fieldId: z.string(), value: z.unknown(), display: z.string().nullable(), factId: z.string().nullable(), sourceFactIds: z.array(z.string()) })),
  useJudge: z.boolean().default(true),
});
const Output = z.object({ flags: z.array(Flag) });

const JudgeOut = z.object({
  issues: z
    .array(z.object({ title: z.string().max(120), message: z.string().max(600), fieldIds: z.array(z.string()).min(1), quote: z.string().nullable() }))
    .max(6),
});

const JUDGE_SYSTEM = `You are a senior EU battery-regulation reviewer checking a draft LMT battery passport (Regulation (EU) 2023/1542, Annex XIII).
Deterministic checks already ran; their findings are listed. Find ADDITIONAL problems only:
- physically inconsistent values (e.g. mass implausible for the stated energy; voltage/chemistry mismatch; cell values posing as pack values)
- values that contradict each other across fields or sources
- statements that would mislead an inspector
Do not repeat listed findings. Do not comment on missing fields. Each issue must name the field ids involved and quote the evidence verbatim when it comes from a source. If nothing is wrong, return an empty list.`;

export const validatorAgent = defineAgent({
  name: "validator",
  version: "1.0.0",
  description: "Flag wrong, outdated or inconsistent statements: deterministic rules plus an evidence-bound LLM judge.",
  input: Input,
  output: Output,
  async run({ documents, facts, fields, useJudge }, ctx) {
    const ruleFlags = runRules({ documents, facts, fields }).map((f) => ({ ...f, source: "rule" as const }));
    if (!useJudge) return { flags: ruleFlags };

    const filled = fields.filter((f) => f.display);
    if (filled.length < 3) return { flags: ruleFlags };
    const sources = (f: (typeof fields)[number]) => facts.filter((x) => f.sourceFactIds.includes(x.id)).slice(0, 2).map((x) => ({ doc: documents.find((d) => d.id === x.document_id)?.title, page: x.page_no, quote: x.quote.slice(0, 160), scope: x.scope }));
    const payload = {
      passport: filled.map((f) => ({ fieldId: f.fieldId, name: getField(f.fieldId)?.name ?? f.fieldId, value: f.display, sources: sources(f) })),
      evidence: facts.filter((f) => ["rated_energy", "cell_capacity", "cell_nominal_voltage"].includes(f.field_id)).slice(0, 10).map((f) => ({ fieldId: f.field_id, value: f.display, quote: f.quote.slice(0, 160) })),
      alreadyFound: ruleFlags.map((f) => f.title),
    };
    const judge = await ctx.llm({ role: "judge", system: JUDGE_SYSTEM, user: JSON.stringify(payload), schema: JudgeOut, schemaName: "judge", maxTokens: 6000 });
    if (!judge) return { flags: ruleFlags };

    const known = new Set(fields.map((f) => f.fieldId));
    const judgeFlags = judge.data.issues
      .filter((i) => i.fieldIds.every((id) => known.has(id)))
      .filter((i) => !i.quote || facts.some((f) => f.quote.includes(i.quote!.slice(0, 40)) || i.quote!.includes(f.quote.slice(0, 40))))
      .map((i, n) => {
        const fact = i.quote ? facts.find((f) => f.quote.includes(i.quote!.slice(0, 40)) || i.quote!.includes(f.quote.slice(0, 40))) : undefined;
        return {
          rule_id: `J${String(n + 1).padStart(2, "0")}`,
          source: "judge" as const,
          severity: "warn" as const,
          title: i.title,
          message: `${i.message} (AI reviewer — confirm before acting)`,
          field_id: i.fieldIds[0],
          document_id: fact?.document_id ?? null,
          evidence: fact ? [{ document_id: fact.document_id, page_no: fact.page_no, quote: fact.quote }] : [],
        };
      });
    const droppedCount = judge.data.issues.length - judgeFlags.length;
    if (droppedCount) ctx.note(`merged: dropped ${droppedCount} judge issue(s) without valid field ids or evidence`);
    return { flags: [...ruleFlags, ...judgeFlags] };
  },
});
