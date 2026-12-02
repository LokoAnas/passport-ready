/**
 * Deterministic orchestrator. Agents are typed steps; the orchestrator owns all
 * state transitions, persistence and data-tier enforcement.
 *
 *   ingest → [render → Intake → Reader×pages] per document
 *          → Resolver → Curator(publish) → Mapper → Validator → Gap Analyst → Chase Writer
 *
 * Loop 1: supplier replies are ingested as documents and re-enter at the Reader.
 * Loop 2: Curator-admitted public facts pre-fill the next customer (runPrefill).
 */
import { createHash } from "node:crypto";
import pLimit from "p-limit";
import { chaseWriterAgent, curatorAgent, gapAnalystAgent, intakeAgent, mapperAgent, readerAgent, resolverAgent, validatorAgent } from "@/agents";
import type { FactCandidate } from "@/agents/_kit/schemas";
import type { MappedField } from "@/agents/mapper";
import { getField } from "@/domain/fields/lmt-v4";
import { normaliseChemistry } from "@/domain/chemistry";
import { supplierKey } from "@/domain/identity";
import { llmAvailable } from "@/lib/llm/client";
import type { BatteryModel, DocType, DocumentRow, FactRow, FieldStatus, IntakeSummary, SpecFingerprint, Tier } from "@/domain/types";
import { renderPdf } from "@/lib/pdf/render";
import { store } from "@/lib/store";
import * as repo from "@/lib/store/repo";
import { step, skip } from "./steps";

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// ── Ingest ─────────────────────────────────────────────────────────────
export interface IngestArgs {
  bytes: Uint8Array;
  fileName: string;
  title?: string;
  tier: Tier;
  orgId: string | null;
  sourceUrl?: string | null;
  contentType?: string;
}

/** Store a file once per tier scope (same public PDF read once for everyone). */
export async function ingestDocument(a: IngestArgs): Promise<{ doc: DocumentRow; reused: boolean }> {
  const hash = sha256(a.bytes);
  const existing = a.tier === "network" ? await repo.findDocument(hash, { tier: "network" }) : a.orgId ? await repo.findDocument(hash, { tier: "private", orgId: a.orgId }) : null;
  if (existing) return { doc: existing, reused: true };
  const ext = a.fileName.toLowerCase().endsWith(".pdf") ? "pdf" : "txt";
  const path = `docs/${hash}.${ext}`;
  await store().putFile(path, a.bytes, a.contentType ?? (ext === "pdf" ? "application/pdf" : "text/plain"));
  const doc = await repo.createDocument({ org_id: a.orgId, tier: a.tier, title: a.title ?? a.fileName, file_name: a.fileName, source_url: a.sourceUrl ?? null, sha256: hash, storage_path: path });
  return { doc, reused: false };
}

// ── Per-document: render → Intake → Reader ─────────────────────────────
const toB64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

/**
 * Render → Intake → Reader for one document. `asReply`: the document answers our request
 * (Loop 1). Text replies are always pack-level supplier replies; an attached PDF keeps the
 * type Intake finds (e.g. a real cell datasheet) unless Intake cannot tell.
 */
export async function processDocument(docId: string, runId: string, opts: { force?: boolean; asReply?: boolean } = {}): Promise<DocumentRow> {
  let doc = (await repo.documentById(docId))!;
  // Read once, reuse for every customer — unless it was read by heuristics only and a model is now available.
  const oldPages = doc.status === "read" ? await repo.pagesFor(doc.id) : [];
  const preLayout = oldPages.length > 0 && !oldPages[0].kind && !doc.storage_path.endsWith(".txt"); // read before page analysis existed
  const upgrade = doc.status === "read" && ((doc.intake?.mode === "heuristic" && llmAvailable()) || preLayout);
  if (doc.status === "read" && !opts.force && !upgrade) {
    await skip(runId, "reader", `Read ${doc.title}`, "already read once (cached for every customer)");
    return doc;
  }
  try {
    // Render
    let pages = await repo.pagesFor(doc.id);
    if (!pages.length || opts.force || preLayout) {
      pages = await step(runId, "render", `Render ${doc.title}`, async () => {
        const bytes = await store().getFile(doc.storage_path);
        if (!bytes) throw new Error("file missing from storage");
        if (doc.storage_path.endsWith(".txt")) {
          await repo.savePages(doc.id, [{ page_no: 1, text: Buffer.from(bytes).toString("utf8"), image_path: null, char_count: bytes.length, kind: "text", layout: null, transcript: null }]);
          await repo.updateDocument(doc.id, { page_count: 1, status: "rendered" });
        } else {
          const r = await renderPdf(bytes);
          const rows = [];
          for (const p of r.pages) {
            let image_path: string | null = null;
            if (p.png) {
              image_path = `pages/${doc.id}/${p.page_no}.png`;
              await store().putFile(image_path, p.png, "image/png");
            }
            const { kind, lines, images, imageCoverage, garbledRatio } = p.layout;
            rows.push({ page_no: p.page_no, text: p.text, image_path, char_count: p.text.length, kind, layout: { lines, images, imageCoverage, garbledRatio }, transcript: null });
          }
          await repo.savePages(doc.id, rows);
          await repo.updateDocument(doc.id, { page_count: r.pageCount, status: "rendered" });
        }
        return repo.pagesFor(doc.id);
      }, (p) => {
      const kinds = Object.entries(p.reduce<Record<string, number>>((a, x) => ((a[x.kind ?? "text"] = (a[x.kind ?? "text"] ?? 0) + 1), a), {})).map(([k, v]) => `${v} ${k}`).join(", ");
      return `${p.length} page(s): ${kinds}`;
    });
    }

    // Intake
    const intake = await step(runId, "intake", `Classify ${doc.title}`, async () => {
      const thin = pages.slice(0, 2).reduce((n, p) => n + p.text.trim().length, 0) < 80;
      const img1 = thin && pages[0]?.image_path ? await store().getFile(pages[0].image_path) : null;
      const r = await intakeAgent.invoke({ fileName: doc.file_name, pages: pages.map((p) => ({ page: p.page_no, text: p.text })), firstPageImage: img1 ? toB64(img1) : null }, { runId });
      return { ...r.output, mode: r.mode === "llm" ? "llm" : r.output.mode } as IntakeSummary;
    }, (i) => `${i.docType} (${Math.round(i.docTypeConfidence * 100)}%), ${i.languages.join("/")}, ${i.manufacturerName ?? "supplier ?"}${i.modelCodes.length ? `, ${i.modelCodes.join(", ")}` : ""}`);
    const isText = doc.storage_path.endsWith(".txt");
    const docType: DocType = (opts.asReply && isText) || ((opts.asReply || isText) && intake.docType === "unknown") ? "supplier_reply" : intake.docType;
    const docScope = docType === "supplier_reply" ? "pack" : intake.scope;
    await repo.updateDocument(doc.id, { doc_type: docType, intake: { ...intake, docType, scope: docScope }, status: "classified" });

    // Reader, page by page in parallel
    const facts = await step(runId, "reader", `Read ${doc.title}`, async () => {
      const limit = pLimit(4);
      const perPage = await Promise.all(
        pages.map((p) =>
          limit(async () => {
            const img = p.image_path ? await store().getFile(p.image_path) : null;
            const r = await readerAgent.invoke({ docType, page: p.page_no, pageCount: pages.length, text: p.text, imagePngBase64: img ? toB64(img) : null, docScope, layout: p.kind ? { kind: p.kind, lines: p.layout?.lines ?? [] } : undefined, transcript: p.transcript ?? null }, { runId });
            if (r.output.transcript && r.output.transcript !== p.transcript) await repo.setPageTranscript(p.id, r.output.transcript).catch(() => undefined);
            return r.output.facts;
          }),
        ),
      );
      const all: FactCandidate[] = perPage.flat();
      const isReply = docType === "supplier_reply";
      const rows = await repo.replaceFacts(
        doc.id,
        all.map((f) => ({ page_no: f.page, field_id: f.fieldId, value: f.value, display: f.display, unit: f.unit, raw: f.raw, quote: f.quote, quote_verified: f.quoteVerified, scope: f.scope, confidence: f.confidence, extractor: isReply ? "supplier_reply" : f.extractor, evidence: f.evidence, bbox: f.bbox, bbox_source: f.bboxSource, agent_run_id: null })),
      );
      return rows;
    }, (rows) => `${rows.filter((f) => getField(f.field_id)).length} passport facts + ${rows.filter((f) => !getField(f.field_id)).length} evidence facts`);

    await repo.updateDocument(doc.id, { status: "read", error: null });
    doc = (await repo.documentById(doc.id))!;
    void facts;
    return doc;
  } catch (e) {
    await repo.updateDocument(doc.id, { status: "error", error: (e as Error).message.slice(0, 500) });
    throw e;
  }
}

// ── Fingerprints & graph ───────────────────────────────────────────────
function fingerprintOf(facts: FactRow[]): SpecFingerprint {
  const num = (id: string) => {
    const f = facts.filter((x) => x.field_id === id && x.scope !== "cell").sort((a, b) => b.confidence - a.confidence)[0];
    return f ? Number(f.value) : undefined;
  };
  const chem = facts.find((f) => f.field_id === "battery_chemistry");
  const fp: SpecFingerprint = { voltage_v: num("nominal_voltage"), capacity_ah: num("rated_capacity"), energy_wh: num("rated_energy") };
  const c = chem ? normaliseChemistry(String(chem.value)) : null;
  if (c) fp.chemistry = c;
  return Object.fromEntries(Object.entries(fp).filter(([, v]) => v !== undefined && !Number.isNaN(v))) as SpecFingerprint;
}

async function knownModels() {
  const [sups, models] = await Promise.all([repo.suppliers(), repo.supplierModels()]);
  return models.map((m) => {
    const s = sups.find((x) => x.id === m.supplier_id)!;
    return { supplierModelId: m.id, supplierId: m.supplier_id, supplierKey: s?.key ?? "", supplierName: s?.name ?? "", key: m.key, codes: m.codes, fingerprint: m.fingerprint };
  });
}

/** Resolver + Curator(publish) over a set of read documents. Returns per-doc links. */
async function resolveAndPublish(runId: string, docs: DocumentRow[], supplierHint: string | null) {
  const factsByDoc = new Map<string, FactRow[]>();
  for (const d of docs) factsByDoc.set(d.id, await repo.factsForDocuments([d.id]));

  const resolved = await step(runId, "resolver", "Match documents to supplier pack models", async () => {
    const r = await resolverAgent.invoke(
      {
        documents: docs.filter((d) => d.intake).map((d) => ({ documentId: d.id, title: d.title, intake: d.intake!, fingerprint: fingerprintOf(factsByDoc.get(d.id) ?? []) })),
        knownModels: await knownModels(),
        supplierHint,
      },
      { runId },
    );
    return r.output.links;
  }, (links) => links.map((l) => `${l.matchType}${l.modelKey ? ` ${l.modelKey}` : ""}${l.needsConfirmation ? " (confirm)" : ""}`).join("; "));

  await step(runId, "curator", "Publish public facts to the supplier network", async () => {
    const sups = await repo.suppliers();
    let published = 0;
    const reasons: string[] = [];
    for (const link of resolved) {
      const d = docs.find((x) => x.id === link.documentId)!;
      const facts = factsByDoc.get(d.id) ?? [];
      const r = await curatorAgent.invoke({ op: "publish", document: { id: d.id, tier: d.tier, sourceUrl: d.source_url, docType: d.doc_type, title: d.title }, supplierName: link.supplierName, modelKey: link.modelKey, facts: facts.map((f) => ({ id: f.id, fieldId: f.field_id })), suppliers: sups.map((s) => ({ id: s.id, key: s.key, name: s.name, aliases: s.aliases })) }, { runId });
      const out = r.output;
      if (out.op !== "publish") continue;
      if (!out.admitted || !out.supplier) {
        // Private docs may still point at an existing graph node, never create one.
        if (link.matchedSupplierModelId) {
          const sm = (await repo.supplierModels()).find((m) => m.id === link.matchedSupplierModelId);
          await repo.updateDocument(d.id, { supplier_model_id: link.matchedSupplierModelId, supplier_id: sm?.supplier_id ?? null });
        }
        reasons.push(`${d.title}: ${out.reason}`);
        continue;
      }
      const supplier = await repo.upsertSupplier({ key: out.supplier.key, name: out.supplier.name, aliases: link.supplierName ? [link.supplierName] : [] });
      let supplierModelId = link.matchedSupplierModelId;
      if (!supplierModelId && out.modelKey) {
        const sm = await repo.upsertSupplierModel({ supplier_id: supplier.id, key: out.modelKey, codes: link.codes, fingerprint: link.fingerprint });
        supplierModelId = sm.id;
      } else if (supplierModelId) {
        const existing = (await repo.supplierModels(supplier.id)).find((m) => m.id === supplierModelId);
        if (existing) await repo.upsertSupplierModel({ supplier_id: supplier.id, key: existing.key, codes: link.codes, fingerprint: link.fingerprint });
      }
      await repo.updateDocument(d.id, { supplier_id: supplier.id, supplier_model_id: supplierModelId });
      published++;
    }
    return { published, reasons };
  }, (r) => `${r.published} document(s) admitted${r.reasons.length ? `; kept private: ${r.reasons.join("; ")}` : ""}`);

  return resolved;
}

// ── Compose: Mapper → Validator → Gaps → Chase ─────────────────────────
async function composePassport(runId: string, model: BatteryModel, opts: { useJudge?: boolean } = {}) {
  const org = (await repo.orgById(model.org_id))!;
  const links = await repo.documentsForModel(model.id);
  // Network documents for the matched supplier pack (Loop 2).
  if (model.supplier_model_id) {
    for (const nd of await repo.networkDocumentsForSupplierModel(model.supplier_model_id)) {
      if (!links.some((l) => l.id === nd.id)) {
        await repo.linkDocument(model.id, nd.id, "network");
        links.push({ ...nd, role: "network" });
      }
    }
  }
  const docs = links.filter((d) => d.status === "read");
  const facts = await repo.factsForDocuments(docs.map((d) => d.id));

  // Supplier-wide public documents (e.g. an importer's multi-brand SDS naming this supplier):
  // checked by the Validator, never used to fill values.
  const supplier = model.supplier_id ? await repo.supplierById(model.supplier_id) : null;
  const supplierWide: DocumentRow[] = [];
  if (supplier) {
    const needle = new RegExp(`\\b${supplier.key.split("-")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    for (const nd of await repo.networkDocuments()) {
      if (nd.status !== "read" || nd.supplier_model_id || docs.some((d) => d.id === nd.id)) continue;
      if (nd.supplier_id === supplier.id || (await repo.pagesFor(nd.id)).some((p) => needle.test(p.text))) supplierWide.push(nd);
    }
  }
  const supplierWideFacts = await repo.factsForDocuments(supplierWide.map((d) => d.id));
  // Another brand's declaration of conformity is evidence for values, never this brand's DoC.
  const validatorDocs = [...docs.filter((d) => !(d.doc_type === "doc" && d.role === "network")), ...supplierWide];
  const roleOf = (docId: string) => docs.find((d) => d.id === docId)!.role;
  const typeOf = (docId: string) => docs.find((d) => d.id === docId)!.doc_type ?? "unknown";

  const mapped = await step(runId, "mapper", "Reconcile facts into passport fields", async () => {
    const r = await mapperAgent.invoke(
      {
        facts: facts.map((f) => ({ id: f.id, documentId: f.document_id, docType: typeOf(f.document_id), role: roleOf(f.document_id), page: f.page_no, fieldId: f.field_id, value: f.value, display: f.display, unit: f.unit, quote: f.quote, quoteVerified: f.quote_verified, scope: f.scope, confidence: f.confidence })),
        documents: docs.filter((d) => !(d.doc_type === "doc" && d.role === "network")).map((d) => ({ id: d.id, docType: d.doc_type, title: d.title, sourceUrl: d.source_url, role: d.role })),
        org: { legalName: org.legal_name ?? org.name, address: org.address, email: org.contact_email, website: org.website },
      },
      { runId },
    );
    return r.output.fields;
  }, (fields) => `${fields.filter((f) => f.status === "filled").length} filled, ${fields.filter((f) => f.status === "gap").length} gaps`);

  const flags = await step(runId, "validator", "Check values, laws and consistency", async () => {
    const r = await validatorAgent.invoke({ documents: validatorDocs.map((d) => ({ id: d.id, title: d.title, doc_type: d.doc_type })), facts: [...facts, ...supplierWideFacts], fields: mapped.map((m) => ({ fieldId: m.fieldId, value: m.value, display: m.display, factId: m.factId, sourceFactIds: m.sourceFactIds })), useJudge: opts.useJudge ?? true }, { runId });
    return r.output.flags;
  }, (f) => `${f.length} flag(s): ${["critical", "error", "warn"].map((s) => `${f.filter((x) => x.severity === s).length} ${s}`).join(", ")}${supplierWide.length ? `; incl. ${supplierWide.length} supplier-wide document(s)` : ""}`);

  const hardFlagged = new Set(flags.filter((f) => f.field_id && (f.severity === "error" || f.severity === "critical")).map((f) => f.field_id!));
  const statusOf = (m: MappedField): FieldStatus => (m.status === "filled" && hardFlagged.has(m.fieldId) && m.provenance !== "org_profile" && m.provenance !== "system" ? "flagged" : m.status);

  const gaps = await step(runId, "gaps", "List gaps and who owes them", async () => {
    const r = await gapAnalystAgent.invoke({ fields: mapped.map((m) => ({ fieldId: m.fieldId, status: statusOf(m), note: m.note })), flaggedFieldIds: [...hardFlagged], presentDocTypes: [...new Set(docs.map((d) => d.doc_type ?? "unknown"))], supplierName: (model.supplier_id && (await repo.supplierById(model.supplier_id))?.name) || null }, { runId });
    return r.output;
  }, (g) => `${g.summary.total} gaps: ${Object.entries(g.summary.byOwner).map(([k, v]) => `${v} ${k}`).join(", ")}`);

  const gapByField = new Map(gaps.gaps.map((g) => [g.fieldId, g]));
  await repo.writePassport(
    model.id,
    mapped.map((m) => ({
      field_id: m.fieldId,
      status: statusOf(m),
      value: m.value ?? null,
      display: m.display,
      unit: m.unit,
      fact_id: m.factId,
      source_fact_ids: m.sourceFactIds,
      provenance: m.provenance,
      owner: gapByField.get(m.fieldId)?.owner ?? getField(m.fieldId)?.defaultOwner ?? null,
      note: [m.note, gapByField.get(m.fieldId)?.reason].filter(Boolean).join(" · ") || null,
    })),
  );
  await repo.replaceFlags(model.id, flags);
  await repo.audit({ org_id: model.org_id, battery_model_id: model.id, actor: "pipeline", action: "passport.composed", payload: { runId, filled: mapped.filter((m) => m.status === "filled").length, flags: flags.length, gaps: gaps.summary.total } });

  // Chase Writer: one draft per supplier for supplier/cell-maker gaps.
  const supplierGaps = gaps.gaps.filter((g) => g.owner === "supplier" || g.owner === "cell_maker");
  if (supplierGaps.length) {
    await step(runId, "chase", "Draft supplier request (EN + 中文)", async () => {
      const supplier = model.supplier_id ? await repo.supplierById(model.supplier_id) : null;
      const supplierName = supplier?.name ?? docs.find((d) => d.intake?.manufacturerName)?.intake?.manufacturerName ?? "Supplier";
      const r = await chaseWriterAgent.invoke({ supplierName, brandName: org.legal_name ?? org.name, modelLabel: model.name, modelCodes: model.article_numbers.slice(0, 3), deadline: "2027-01-15", languages: ["en", "zh", "de"], gaps: supplierGaps.map((g) => ({ fieldId: g.fieldId, askFor: g.askFor, evidenceDoc: g.evidenceDoc })) }, { runId });
      await repo.saveGapRequest({ battery_model_id: model.id, supplier_id: supplier?.id ?? null, field_ids: supplierGaps.map((g) => g.fieldId), subject: r.output.subject, body: r.output.body, languages: Object.keys(r.output.body), status: "draft", checks: r.output.checks, reply_document_id: null });
      return r.output;
    }, (o) => `${o.rows.length} items; framing ${o.checks.framingFromLlm ? "LLM (checked)" : "template"}`);
  } else await skip(runId, "chase", "Draft supplier request", "no supplier-owned gaps");
}

// ── Public entry points ────────────────────────────────────────────────
async function withRun(kind: "model" | "prefill" | "network_seed" | "reply", model: BatteryModel | null, fn: (runId: string) => Promise<void>, runId?: string) {
  const run = runId ? (await repo.runById(runId))! : await repo.startRun({ battery_model_id: model?.id ?? null, org_id: model?.org_id ?? null, kind });
  try {
    await fn(run.id);
    await repo.finishRun(run.id, "done");
  } catch (e) {
    await repo.finishRun(run.id, "error", (e as Error).message.slice(0, 500));
    throw e;
  } finally {
    await store().flush();
  }
  return run.id;
}

export async function createRun(kind: "model" | "prefill" | "network_seed" | "reply", model: BatteryModel | null) {
  return repo.startRun({ battery_model_id: model?.id ?? null, org_id: model?.org_id ?? null, kind });
}

/** Full pipeline for a brand's battery model and its linked documents. */
export async function runModelPipeline(modelId: string, opts: { runId?: string; useJudge?: boolean } = {}) {
  let model = (await repo.batteryModel(modelId))!;
  return withRun("model", model, async (runId) => {
    const links = await repo.documentsForModel(model.id);
    const limit = pLimit(2);
    const docs = await Promise.all(links.map((d) => limit(() => processDocument(d.id, runId))));
    const resolved = await resolveAndPublish(runId, docs, null);
    // Battery model ← majority supplier model among its documents.
    const refreshed = await Promise.all(docs.map((d) => repo.documentById(d.id)));
    const smIds = refreshed.map((d) => d?.supplier_model_id).filter(Boolean) as string[];
    const top = smIds.sort((a, b) => smIds.filter((x) => x === b).length - smIds.filter((x) => x === a).length)[0] ?? null;
    const codes = [...new Set(resolved.flatMap((l) => l.codes))];
    const supplierId = refreshed.find((d) => d?.supplier_id)?.supplier_id ?? null;
    await repo.updateBatteryModel(model.id, { supplier_model_id: top, supplier_id: supplierId, article_numbers: [...new Set([...model.article_numbers, ...codes])].slice(0, 6) });
    model = (await repo.batteryModel(model.id))!;
    await composePassport(runId, model, { useJudge: opts.useJudge });
  }, opts.runId);
}

export interface PrefillMatch {
  matchType: string;
  reason: string;
  needsConfirmation: boolean;
  candidates: { id: string; key: string; detail: string }[];
}

/** Brand B flow on an existing model: supplier name + invoice line → network pre-fill. */
export async function prefillModel(modelId: string, args: { supplierQuery: string; invoiceLine: string; runId?: string; useJudge?: boolean }): Promise<PrefillMatch | null> {
  const model = (await repo.batteryModel(modelId))!;
  let result: PrefillMatch | null = null;
  await withRun("prefill", model, async (rid) => {
    const out = await step(rid, "curator", `Find "${args.supplierQuery}" in the supplier network`, async () => {
      const [sups, models] = await Promise.all([repo.suppliers(), repo.supplierModels()]);
      const r = await curatorAgent.invoke({ op: "prefill", supplierQuery: args.supplierQuery, invoiceLine: args.invoiceLine, suppliers: sups.map((s) => ({ id: s.id, key: s.key, name: s.name, aliases: s.aliases })), models: models.map((m) => ({ id: m.id, supplierId: m.supplier_id, key: m.key, codes: m.codes, fingerprint: m.fingerprint })) }, { runId: rid });
      if (r.output.op !== "prefill") throw new Error("unexpected curator output");
      return r.output;
    }, (o) => `${o.matchType}: ${o.reason}`);
    result = { matchType: out.matchType, reason: out.reason, needsConfirmation: out.needsConfirmation, candidates: out.candidates };
    const codes = out.supplierModelId ? ((await repo.supplierModels()).find((m) => m.id === out.supplierModelId)?.codes ?? []) : [];
    await repo.updateBatteryModel(model.id, { supplier_id: out.supplierId, supplier_model_id: out.supplierModelId, article_numbers: codes.slice(0, 3), invoice_line: args.invoiceLine });
    await repo.audit({ org_id: model.org_id, battery_model_id: model.id, actor: "pipeline", action: "network.prefill", payload: { supplierQuery: args.supplierQuery, invoiceLine: args.invoiceLine, ...out } });
    await composePassport(rid, (await repo.batteryModel(model.id))!, { useJudge: args.useJudge ?? false });
  }, args.runId);
  return result;
}

/** Convenience wrapper: create the model, then pre-fill it. */
export async function runPrefill(args: { orgId: string; supplierQuery: string; invoiceLine: string; name?: string; useJudge?: boolean }) {
  const model = await repo.createBatteryModel({ orgId: args.orgId, name: args.name ?? (args.invoiceLine || `${args.supplierQuery} battery`), invoiceLine: args.invoiceLine });
  const match = await prefillModel(model.id, args);
  return { modelId: model.id, match };
}

/** Re-run Mapper → Validator → Gaps → Chase only (after a confirmation or override). */
export async function recompose(modelId: string, runId?: string) {
  const model = (await repo.batteryModel(modelId))!;
  return withRun("model", model, (rid) => composePassport(rid, model, { useJudge: false }), runId);
}

/** Seed the network from a public document (script or Scout). */
export async function seedNetworkDocument(args: { bytes: Uint8Array; fileName: string; title: string; sourceUrl: string; runId?: string }) {
  const { doc } = await ingestDocument({ ...args, tier: "network", orgId: null });
  await withRun("network_seed", null, async (runId) => {
    const read = await processDocument(doc.id, runId);
    await resolveAndPublish(runId, [read], null);
  }, args.runId);
  return (await repo.documentById(doc.id))!;
}

/** Loop 1: a supplier reply (text or PDF) re-enters at the Reader and recomposes the passport. */
export async function runSupplierReply(args: { gapRequestId: string; bytes: Uint8Array; fileName: string; runId?: string }) {
  const req = await repo.gapRequestById(args.gapRequestId);
  if (!req) throw new Error("gap request not found");
  const model = (await repo.batteryModel(req.battery_model_id))!;
  const { doc } = await ingestDocument({ bytes: args.bytes, fileName: args.fileName, title: `Supplier reply: ${args.fileName}`, tier: "private", orgId: model.org_id });
  await repo.linkDocument(model.id, doc.id, "supplier_reply");
  await repo.updateGapRequest(req.id, { status: "answered", reply_document_id: doc.id });
  return withRun("reply", model, async (runId) => {
    await processDocument(doc.id, runId, { asReply: true });
    await composePassport(runId, model, { useJudge: false });
  }, args.runId);
}

/** Attach an uploaded or URL-imported document to a model. Public URL ⇒ network tier. */
export async function attachDocument(args: { modelId: string; bytes: Uint8Array; fileName: string; title?: string; sourceUrl?: string | null; isPublic: boolean }) {
  const model = (await repo.batteryModel(args.modelId))!;
  const tier: Tier = args.isPublic && args.sourceUrl ? "network" : "private";
  const { doc, reused } = await ingestDocument({ bytes: args.bytes, fileName: args.fileName, title: args.title, tier, orgId: model.org_id, sourceUrl: args.sourceUrl ?? null });
  await repo.linkDocument(model.id, doc.id, "own");
  await repo.audit({ org_id: model.org_id, battery_model_id: model.id, actor: "user", action: "document.attached", payload: { documentId: doc.id, tier, reused, sourceUrl: args.sourceUrl ?? null } });
  return { doc, reused };
}

export const _internal = { fingerprintOf, supplierKey };
