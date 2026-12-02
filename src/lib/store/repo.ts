/**
 * Repositories: the only place that knows table names. Enforces data tiers:
 * network facts reach another org only through `networkDocumentsForSupplierModel`.
 */
import { store } from "./index";
import type {
  AgentRunRow,
  AuditEventRow,
  BatteryModel,
  BatteryRow,
  DocumentRow,
  FactRow,
  FlagRow,
  GapRequestRow,
  ModelDocumentRow,
  Org,
  PageRow,
  PassportFieldRow,
  PipelineRunRow,
  PipelineStepRow,
  Supplier,
  SupplierModel,
} from "@/domain/types";

const db = () => store();
const now = () => new Date().toISOString();

// ── Orgs ───────────────────────────────────────────────────────────────
const DEMO_ORGS: Partial<Org>[] = [
  { slug: "brand-a", name: "Brand A (Prophete-style e-bike brand)", legal_name: "Brand A GmbH (demo)", address: "Demo-Straße 1, 33378 Rheda-Wiedenbrück, DE", contact_email: "compliance@brand-a.example", website: "https://brand-a.example" },
  { slug: "brand-b", name: "Brand B (Zündapp-style, via importer)", legal_name: "Brand B Sales GmbH (demo)", address: "Demo-Weg 2, 20095 Hamburg, DE", contact_email: "compliance@brand-b.example", website: "https://brand-b.example" },
];

/** Mirrors supabase/seed.sql so mock mode has the same tenants. */
export async function ensureSeed(): Promise<void> {
  for (const o of DEMO_ORGS) {
    if (!(await db().one<Org>("orgs", { slug: o.slug! }))) await db().insert<Org>("orgs", o);
  }
}

export async function orgBySlug(slug: string): Promise<Org | null> {
  await ensureSeed();
  return db().one<Org>("orgs", { slug });
}
export const orgById = (id: string) => db().one<Org>("orgs", { id });
export const listOrgs = async () => (await ensureSeed(), db().select<Org>("orgs", {}, { orderBy: { column: "slug" } }));

// ── Battery models ─────────────────────────────────────────────────────
export async function createBatteryModel(m: { orgId: string; name: string; invoiceLine?: string | null }): Promise<BatteryModel> {
  const [row] = await db().insert<BatteryModel>("battery_models", { org_id: m.orgId, name: m.name, invoice_line: m.invoiceLine ?? null, article_numbers: [], supplier_id: null, supplier_model_id: null });
  return row;
}
export const batteryModel = (id: string) => db().one<BatteryModel>("battery_models", { id });
export const batteryModelsForOrg = (orgId: string) => db().select<BatteryModel>("battery_models", { org_id: orgId }, { orderBy: { column: "created_at", ascending: false } });
export const updateBatteryModel = (id: string, patch: Partial<BatteryModel>) => db().update<BatteryModel>("battery_models", { id }, patch);

// ── Documents ──────────────────────────────────────────────────────────
export async function findDocument(sha256: string, scope: { tier: "network" } | { tier: "private"; orgId: string }): Promise<DocumentRow | null> {
  return scope.tier === "network"
    ? db().one<DocumentRow>("documents", { sha256, tier: "network" })
    : db().one<DocumentRow>("documents", { sha256, tier: "private", org_id: scope.orgId });
}

export async function createDocument(d: Omit<DocumentRow, "id" | "created_at" | "status" | "error" | "doc_type" | "intake" | "supplier_id" | "supplier_model_id" | "page_count"> & Partial<DocumentRow>): Promise<DocumentRow> {
  if (d.tier === "network" && !d.source_url) throw new Error("Network documents need a public source URL");
  const [row] = await db().insert<DocumentRow>("documents", { status: "uploaded", error: null, doc_type: null, intake: null, supplier_id: null, supplier_model_id: null, page_count: 0, ...d });
  return row;
}
export const documentById = (id: string) => db().one<DocumentRow>("documents", { id });
export const updateDocument = (id: string, patch: Partial<DocumentRow>) => db().update<DocumentRow>("documents", { id }, patch);

export async function linkDocument(batteryModelId: string, documentId: string, role: ModelDocumentRow["role"]) {
  await db().upsert<ModelDocumentRow>("model_documents", { battery_model_id: batteryModelId, document_id: documentId, role }, ["battery_model_id", "document_id"]);
}

export async function documentsForModel(batteryModelId: string): Promise<(DocumentRow & { role: ModelDocumentRow["role"] })[]> {
  const links = await db().select<ModelDocumentRow>("model_documents", { battery_model_id: batteryModelId });
  if (!links.length) return [];
  const docs = await db().select<DocumentRow>("documents", { id: { in: links.map((l) => l.document_id) } });
  return docs.map((d) => ({ ...d, role: links.find((l) => l.document_id === d.id)!.role }));
}

/** The network edge: public documents already read for this supplier model. */
export async function networkDocumentsForSupplierModel(supplierModelId: string): Promise<DocumentRow[]> {
  return db().select<DocumentRow>("documents", { tier: "network", supplier_model_id: supplierModelId, status: "read" });
}
export const networkDocuments = () => db().select<DocumentRow>("documents", { tier: "network" }, { orderBy: { column: "created_at" } });

// ── Pages & facts ──────────────────────────────────────────────────────
export async function savePages(documentId: string, pages: Omit<PageRow, "id" | "document_id">[]) {
  await db().remove("pages", { document_id: documentId });
  if (pages.length) await db().insert<PageRow>("pages", pages.map((p) => ({ ...p, document_id: documentId })));
}
export const setPageTranscript = (pageId: string, transcript: string) => db().update<PageRow>("pages", { id: pageId }, { transcript });
export const pagesFor = (documentId: string) => db().select<PageRow>("pages", { document_id: documentId }, { orderBy: { column: "page_no" } });

export async function replaceFacts(documentId: string, facts: Omit<FactRow, "id" | "created_at" | "document_id">[]): Promise<FactRow[]> {
  await db().remove("facts", { document_id: documentId });
  if (!facts.length) return [];
  return db().insert<FactRow>("facts", facts.map((f) => ({ ...f, document_id: documentId })));
}
export async function factsForDocuments(documentIds: string[]): Promise<FactRow[]> {
  if (!documentIds.length) return [];
  return db().select<FactRow>("facts", { document_id: { in: documentIds } });
}

// ── Supplier graph ─────────────────────────────────────────────────────
export const suppliers = () => db().select<Supplier>("suppliers", {}, { orderBy: { column: "name" } });
export const supplierById = (id: string) => db().one<Supplier>("suppliers", { id });
export async function upsertSupplier(s: { key: string; name: string; aliases?: string[]; country?: string | null }): Promise<Supplier> {
  const existing = await db().one<Supplier>("suppliers", { key: s.key });
  if (existing) {
    const aliases = [...new Set([...existing.aliases, ...(s.aliases ?? []), s.name])].filter((a) => a !== existing.name);
    const [row] = await db().update<Supplier>("suppliers", { id: existing.id }, { aliases });
    return row;
  }
  const [row] = await db().insert<Supplier>("suppliers", { key: s.key, name: s.name, aliases: s.aliases ?? [], country: s.country ?? null, claimed: false });
  return row;
}
export const supplierModels = (supplierId?: string) => db().select<SupplierModel>("supplier_models", supplierId ? { supplier_id: supplierId } : {});
export async function upsertSupplierModel(m: Omit<SupplierModel, "id" | "created_at">): Promise<SupplierModel> {
  const existing = await db().one<SupplierModel>("supplier_models", { supplier_id: m.supplier_id, key: m.key });
  if (existing) {
    const [row] = await db().update<SupplierModel>("supplier_models", { id: existing.id }, { codes: [...new Set([...existing.codes, ...m.codes])], fingerprint: { ...existing.fingerprint, ...m.fingerprint } });
    return row;
  }
  const [row] = await db().insert<SupplierModel>("supplier_models", m);
  return row;
}

// ── Passport, flags, requests, batteries ───────────────────────────────
export async function writePassport(batteryModelId: string, rows: Omit<PassportFieldRow, "id" | "updated_at" | "battery_model_id">[]) {
  // Manual overrides survive re-runs.
  const existing = await db().select<PassportFieldRow>("passport_fields", { battery_model_id: batteryModelId, provenance: "manual" });
  const manual = new Set(existing.map((e) => e.field_id));
  const toWrite = rows.filter((r) => !manual.has(r.field_id)).map((r) => ({ ...r, battery_model_id: batteryModelId, updated_at: now() }));
  if (toWrite.length) await db().upsert<PassportFieldRow>("passport_fields", toWrite, ["battery_model_id", "field_id"]);
}
export const passportFor = (batteryModelId: string) => db().select<PassportFieldRow>("passport_fields", { battery_model_id: batteryModelId });
export const setPassportField = (batteryModelId: string, fieldId: string, patch: Partial<PassportFieldRow>) =>
  db().upsert<PassportFieldRow>("passport_fields", { battery_model_id: batteryModelId, field_id: fieldId, ...patch, updated_at: now() }, ["battery_model_id", "field_id"]);

const flagKey = (f: Pick<FlagRow, "rule_id" | "field_id" | "document_id">) => `${f.rule_id}|${f.field_id ?? ""}|${f.document_id ?? ""}`;

/** Replace open flags; keep human decisions (accepted/overridden) for the same rule+field+document. */
export async function replaceFlags(batteryModelId: string, flags: Omit<FlagRow, "id" | "created_at" | "battery_model_id" | "resolution" | "override_reason" | "overridden_by">[]) {
  const prior = await db().select<FlagRow>("flags", { battery_model_id: batteryModelId });
  const decided = new Map(prior.filter((p) => p.resolution !== "open").map((p) => [flagKey(p), p]));
  await db().remove("flags", { battery_model_id: batteryModelId, resolution: "open" });
  const fresh = flags.filter((f) => !decided.has(flagKey(f)));
  if (fresh.length) await db().insert<FlagRow>("flags", fresh.map((f) => ({ ...f, battery_model_id: batteryModelId, resolution: "open", override_reason: null, overridden_by: null })));
}
export const flagsFor = (batteryModelId: string) => db().select<FlagRow>("flags", { battery_model_id: batteryModelId }, { orderBy: { column: "created_at" } });
export async function resolveFlag(id: string, resolution: "accepted" | "overridden", actor: string, reason: string | null) {
  if (resolution === "overridden" && (!reason || reason.trim().length < 10)) throw new Error("An override needs a reason of at least 10 characters");
  const [row] = await db().update<FlagRow>("flags", { id }, { resolution, override_reason: reason, overridden_by: actor });
  return row;
}

export async function saveGapRequest(r: Omit<GapRequestRow, "id" | "created_at">) {
  await db().remove("gap_requests", { battery_model_id: r.battery_model_id, supplier_id: r.supplier_id, status: "draft" });
  const [row] = await db().insert<GapRequestRow>("gap_requests", r);
  return row;
}
export const gapRequestsFor = (batteryModelId: string) => db().select<GapRequestRow>("gap_requests", { battery_model_id: batteryModelId }, { orderBy: { column: "created_at", ascending: false } });
export const gapRequestById = (id: string) => db().one<GapRequestRow>("gap_requests", { id });
export const updateGapRequest = (id: string, patch: Partial<GapRequestRow>) => db().update<GapRequestRow>("gap_requests", { id }, patch);

export async function addBatteries(rows: Omit<BatteryRow, "id" | "created_at">[]) {
  return db().upsert<BatteryRow>("batteries", rows, ["battery_model_id", "serial"]);
}
export const batteriesFor = (batteryModelId: string) => db().select<BatteryRow>("batteries", { battery_model_id: batteryModelId }, { orderBy: { column: "serial" } });
export const batteryByUid = (uid: string) => db().one<BatteryRow>("batteries", { uid });

// ── Pipeline, telemetry, audit ─────────────────────────────────────────
export async function startRun(r: Pick<PipelineRunRow, "battery_model_id" | "org_id" | "kind">): Promise<PipelineRunRow> {
  const [row] = await db().insert<PipelineRunRow>("pipeline_runs", { ...r, status: "running", error: null, finished_at: null, started_at: now() });
  return row;
}
export const finishRun = (id: string, status: "done" | "error", error: string | null = null) =>
  db().update<PipelineRunRow>("pipeline_runs", { id }, { status, error, finished_at: now() });
export const runById = (id: string) => db().one<PipelineRunRow>("pipeline_runs", { id });
export const runsForModel = (batteryModelId: string) => db().select<PipelineRunRow>("pipeline_runs", { battery_model_id: batteryModelId }, { orderBy: { column: "started_at", ascending: false } });
export const stepsFor = (runId: string) => db().select<PipelineStepRow>("pipeline_steps", { pipeline_run_id: runId }, { orderBy: { column: "started_at" } });

export async function startStep(runId: string, agent: string, label: string): Promise<PipelineStepRow> {
  const [row] = await db().insert<PipelineStepRow>("pipeline_steps", { pipeline_run_id: runId, agent, label, status: "running", detail: null, started_at: now(), finished_at: null });
  return row;
}
export const finishStep = (id: string, status: PipelineStepRow["status"], detail: string | null) =>
  db().update<PipelineStepRow>("pipeline_steps", { id }, { status, detail, finished_at: now() });

export async function recordAgentRun(r: Omit<AgentRunRow, "id" | "created_at">) {
  const [row] = await db().insert<AgentRunRow>("agent_runs", r);
  return row;
}
export async function agentRunsForRuns(runIds: string[]): Promise<AgentRunRow[]> {
  if (!runIds.length) return [];
  return db().select<AgentRunRow>("agent_runs", { pipeline_run_id: { in: runIds } });
}
export const allAgentRuns = () => db().select<AgentRunRow>("agent_runs", {}, { orderBy: { column: "created_at", ascending: false }, limit: 2000 });

export async function audit(e: Omit<AuditEventRow, "id" | "created_at">) {
  await db().insert<AuditEventRow>("audit_events", e);
}
export const auditFor = (batteryModelId: string) => db().select<AuditEventRow>("audit_events", { battery_model_id: batteryModelId }, { orderBy: { column: "created_at", ascending: false } });

// ── LLM response cache ─────────────────────────────────────────────────
export async function cacheGet(key: string): Promise<unknown | null> {
  const row = await db().one<{ key: string; response: unknown }>("llm_cache", { key });
  return row?.response ?? null;
}
export async function cacheSet(key: string, model: string, response: unknown) {
  await db().upsert("llm_cache", { key, model, response }, ["key"]);
}

// ── Benchmarks ─────────────────────────────────────────────────────────
export interface BenchmarkRunRow {
  id: string;
  suite: "quick" | "full";
  status: "running" | "done" | "error";
  contenders: string[];
  progress: Record<string, string>;
  results: unknown;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}
export async function startBenchmarkRun(suite: BenchmarkRunRow["suite"], contenders: string[]): Promise<BenchmarkRunRow> {
  const [row] = await db().insert<BenchmarkRunRow>("benchmark_runs", { suite, contenders, status: "running", progress: {}, results: null, error: null, started_at: now(), finished_at: null });
  return row;
}
export const updateBenchmarkRun = (id: string, patch: Partial<BenchmarkRunRow>) => db().update<BenchmarkRunRow>("benchmark_runs", { id }, patch);
export const benchmarkRuns = (limit = 10) => db().select<BenchmarkRunRow>("benchmark_runs", {}, { orderBy: { column: "started_at", ascending: false }, limit });
export const benchmarkRun = (id: string) => db().one<BenchmarkRunRow>("benchmark_runs", { id });
