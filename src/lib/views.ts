/** Read models for the UI. One call returns everything a passport screen needs. */
import { CATEGORY_LABEL, LMT_FIELDS, catalogCounts } from "@/domain/fields/lmt-v4";
import { DOC_TYPE_LABEL, type FieldStatus } from "@/domain/types";
import * as repo from "./store/repo";
import { modes } from "./env";

export async function modelView(id: string) {
  const model = await repo.batteryModel(id);
  if (!model) return null;
  const [org, docs, passport, flags, requests, batteries, runs] = await Promise.all([
    repo.orgById(model.org_id),
    repo.documentsForModel(id),
    repo.passportFor(id),
    repo.flagsFor(id),
    repo.gapRequestsFor(id),
    repo.batteriesFor(id),
    repo.runsForModel(id),
  ]);
  const supplier = model.supplier_id ? await repo.supplierById(model.supplier_id) : null;
  const supplierModel = model.supplier_model_id ? (await repo.supplierModels()).find((m) => m.id === model.supplier_model_id) ?? null : null;

  // Facts referenced by the passport (for the evidence drawer).
  const factIds = new Set(passport.flatMap((p) => [p.fact_id, ...p.source_fact_ids]).filter(Boolean) as string[]);
  const flagDocIds = flags.flatMap((f) => [f.document_id, ...f.evidence.map((e) => e.document_id)]).filter(Boolean) as string[];
  const allDocIds = [...new Set([...docs.map((d) => d.id), ...flagDocIds])];
  const facts = (await repo.factsForDocuments(allDocIds)).filter((f) => factIds.has(f.id));
  const extraDocs = await Promise.all(allDocIds.filter((d) => !docs.some((x) => x.id === d)).map((d) => repo.documentById(d)));
  const docIndex = [...docs.map((d) => ({ ...d, role: d.role as string })), ...extraDocs.filter(Boolean).map((d) => ({ ...d!, role: "supplier_wide" }))];

  const latestRun = runs[0] ?? null;
  const steps = latestRun ? await repo.stepsFor(latestRun.id) : [];
  const agentRuns = await repo.agentRunsForRuns(runs.map((r) => r.id));
  const llmRuns = agentRuns.filter((r) => r.mode === "llm");
  const byStatus = (s: FieldStatus) => passport.filter((p) => p.status === s).length;
  const counts = catalogCounts();

  const fields = LMT_FIELDS.map((def) => {
    const row = passport.find((p) => p.field_id === def.id);
    return {
      id: def.id,
      row: def.row,
      name: def.name,
      category: def.category,
      categoryLabel: CATEGORY_LABEL[def.category],
      access: def.access,
      unit: def.unit ?? null,
      catalogStatus: def.status,
      statusNote: def.statusNote ?? null,
      status: (row?.status ?? (def.status === "deferred" ? "deferred" : def.status === "na" ? "na" : "gap")) as FieldStatus,
      display: row?.display ?? null,
      provenance: row?.provenance ?? null,
      owner: row?.owner ?? def.defaultOwner,
      note: row?.note ?? null,
      factId: row?.fact_id ?? null,
      sourceFactIds: row?.source_fact_ids ?? [],
    };
  });

  return {
    modes: modes(),
    model,
    org,
    supplier,
    supplierModel,
    documents: docIndex.map((d) => ({ id: d.id, title: d.title, tier: d.tier, role: d.role, status: d.status, error: d.error, docType: d.doc_type, docTypeLabel: d.doc_type ? DOC_TYPE_LABEL[d.doc_type] : null, sourceUrl: d.source_url, pageCount: d.page_count, intake: d.intake })),
    fields,
    facts: facts.map((f) => ({ id: f.id, documentId: f.document_id, page: f.page_no, fieldId: f.field_id, display: f.display, quote: f.quote, quoteVerified: f.quote_verified, scope: f.scope, confidence: f.confidence, extractor: f.extractor, evidence: f.evidence ?? "text", bbox: f.bbox ?? null, bboxSource: f.bbox_source ?? null })),
    flags,
    requests,
    batteries: { count: batteries.length, sample: batteries.slice(0, 60) },
    run: latestRun ? { ...latestRun, steps } : null,
    summary: {
      applicable: counts.applicable,
      filled: byStatus("filled"),
      flagged: byStatus("flagged"),
      gaps: byStatus("gap"),
      perBattery: byStatus("per_battery"),
      awaitingBms: byStatus("awaiting_bms"),
      deferred: byStatus("deferred"),
      na: byStatus("na"),
      fromNetwork: passport.filter((p) => p.provenance === "network" && (p.status === "filled" || p.status === "flagged")).length,
      openFlags: flags.filter((f) => f.resolution === "open").length,
    },
    telemetry: {
      calls: llmRuns.length,
      cached: agentRuns.filter((r) => r.mode === "cache" || r.mode === "cassette").length,
      failures: agentRuns.filter((r) => !r.ok).length,
      tokensIn: llmRuns.reduce((s, r) => s + r.tokens_in, 0),
      tokensOut: llmRuns.reduce((s, r) => s + r.tokens_out, 0),
      costUsd: llmRuns.reduce((s, r) => s + Number(r.cost_usd), 0),
      byAgent: Object.entries(
        agentRuns.reduce<Record<string, { calls: number; costUsd: number; ms: number; model: string | null }>>((acc, r) => {
          const a = (acc[r.agent] ??= { calls: 0, costUsd: 0, ms: 0, model: r.model });
          a.calls++;
          a.costUsd += Number(r.cost_usd);
          a.ms += r.latency_ms;
          return acc;
        }, {}),
      ).map(([agent, v]) => ({ agent, ...v })),
      wallSeconds: latestRun?.finished_at ? (new Date(latestRun.finished_at).getTime() - new Date(latestRun.started_at).getTime()) / 1000 : null,
    },
  };
}

export type ModelView = NonNullable<Awaited<ReturnType<typeof modelView>>>;

export async function networkView() {
  const [sups, models, docs] = await Promise.all([repo.suppliers(), repo.supplierModels(), repo.networkDocuments()]);
  return {
    suppliers: sups.map((s) => ({
      ...s,
      models: models.filter((m) => m.supplier_id === s.id).map((m) => ({ ...m, documents: docs.filter((d) => d.supplier_model_id === m.id).map((d) => ({ id: d.id, title: d.title, docType: d.doc_type, sourceUrl: d.source_url })) })),
      documents: docs.filter((d) => d.supplier_id === s.id && !d.supplier_model_id).map((d) => ({ id: d.id, title: d.title, docType: d.doc_type, sourceUrl: d.source_url })),
    })),
    unlinked: docs.filter((d) => !d.supplier_id).map((d) => ({ id: d.id, title: d.title, docType: d.doc_type, status: d.status, sourceUrl: d.source_url })),
    totals: { suppliers: sups.length, models: models.length, documents: docs.length },
  };
}
