/**
 * Core domain types shared by agents, orchestrator, store and UI.
 * Row shapes mirror supabase/migrations/0001_core.sql (snake_case columns).
 */

export const DOC_TYPES = [
  "sds", // safety data sheet / MSDS
  "un38_3", // UN38.3 test summary
  "doc", // EU / CE declaration of conformity
  "cell_datasheet", // cell manufacturer specification
  "pack_spec", // pack specification sheet
  "invoice",
  "packing_list",
  "supplier_reply",
  "manual",
  "unknown",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  sds: "Safety data sheet",
  un38_3: "UN38.3 test summary",
  doc: "Declaration of conformity",
  cell_datasheet: "Cell datasheet",
  pack_spec: "Pack specification",
  invoice: "Invoice",
  packing_list: "Packing list",
  supplier_reply: "Supplier reply",
  manual: "Manual",
  unknown: "Unknown document",
};

/** Data-rights tier. Only `network` documents can ever pre-fill another customer. */
export type Tier = "network" | "private" | "supplier_claimed";

export type Scope = "pack" | "cell" | "unknown";

export type Provenance =
  | "own_document" // a document this org uploaded or imported
  | "network" // a public document read once, shared across customers
  | "supplier_reply"
  | "org_profile" // the brand's own company data
  | "system" // derived deterministically (category, status)
  | "manual"; // human override, always with a reason

export type FieldStatus =
  | "filled"
  | "flagged"
  | "gap"
  | "deferred"
  | "na"
  | "awaiting_bms"
  | "per_battery"; // filled per unit from the packing-list CSV

export type Severity = "info" | "warn" | "error" | "critical";

export interface Org {
  id: string;
  slug: string;
  name: string;
  legal_name: string | null;
  address: string | null;
  contact_email: string | null;
  website: string | null;
  created_at: string;
}

export interface Supplier {
  id: string;
  key: string; // canonical key, e.g. "greenway"
  name: string;
  aliases: string[];
  country: string | null;
  claimed: boolean;
  created_at: string;
}

export interface SupplierModel {
  id: string;
  supplier_id: string;
  key: string; // normalised model code, e.g. "ZZ3611005B"
  codes: string[];
  fingerprint: SpecFingerprint;
  created_at: string;
}

export interface SpecFingerprint {
  voltage_v?: number;
  capacity_ah?: number;
  energy_wh?: number;
  chemistry?: string;
}

export interface DocumentRow {
  id: string;
  org_id: string | null; // null = network document with no owning customer
  tier: Tier;
  title: string;
  file_name: string;
  source_url: string | null;
  sha256: string;
  storage_path: string;
  page_count: number;
  doc_type: DocType | null;
  intake: IntakeSummary | null;
  supplier_id: string | null;
  supplier_model_id: string | null;
  status: "uploaded" | "rendered" | "classified" | "read" | "error";
  error: string | null;
  created_at: string;
}

export interface IntakeSummary {
  docType: DocType;
  docTypeConfidence: number;
  languages: string[];
  supplierName: string | null;
  manufacturerName: string | null;
  brandName: string | null;
  modelCodes: string[];
  articleNumbers: string[];
  scope: Scope;
  needsReview: boolean;
  reasons: string[];
  mode: "llm" | "heuristic" | "merged";
}

export interface ModelDocumentRow {
  battery_model_id: string;
  document_id: string;
  role: "own" | "network" | "supplier_reply";
  created_at: string;
}

export interface PageRow {
  id: string;
  document_id: string;
  page_no: number; // 1-based
  text: string;
  image_path: string | null;
  char_count: number;
  kind?: "text" | "mixed" | "scan" | "garbled" | "blank" | null;
  layout?: { lines: { t: string; b: [number, number, number, number] }[]; images: [number, number, number, number][]; imageCoverage: number; garbledRatio: number } | null;
  transcript?: string | null; // vision transcription of non-text pages (cached)
}

export interface FactRow {
  id: string;
  document_id: string;
  page_no: number;
  field_id: string; // catalog field id or aux field id
  value: unknown; // normalised JSON value
  display: string; // human-readable value, unit included
  unit: string | null;
  raw: string; // as written in the document
  quote: string; // verbatim evidence
  quote_verified: boolean;
  scope: Scope;
  confidence: number; // 0..1
  extractor: "llm" | "heuristic" | "both" | "supplier_reply" | "manual";
  evidence?: "text" | "image";
  bbox?: [number, number, number, number] | null;
  bbox_source?: "text_layer" | "model" | null;
  agent_run_id: string | null;
  created_at: string;
}

export interface BatteryModel {
  id: string;
  org_id: string;
  name: string;
  supplier_id: string | null;
  supplier_model_id: string | null;
  article_numbers: string[];
  invoice_line: string | null;
  created_at: string;
}

export interface PassportFieldRow {
  id: string;
  battery_model_id: string;
  field_id: string;
  status: FieldStatus;
  value: unknown;
  display: string | null;
  unit: string | null;
  fact_id: string | null;
  source_fact_ids: string[];
  provenance: Provenance | null;
  owner: string | null;
  note: string | null;
  updated_at: string;
}

export interface FlagRow {
  id: string;
  battery_model_id: string | null;
  document_id: string | null;
  field_id: string | null;
  rule_id: string;
  source: "rule" | "judge";
  severity: Severity;
  title: string;
  message: string;
  evidence: { document_id?: string; page_no?: number; quote?: string }[];
  resolution: "open" | "accepted" | "overridden";
  override_reason: string | null;
  overridden_by: string | null;
  created_at: string;
}

export interface GapRequestRow {
  id: string;
  battery_model_id: string;
  supplier_id: string | null;
  field_ids: string[];
  subject: Record<string, string>;
  body: Record<string, string>;
  languages: string[];
  status: "draft" | "sent" | "answered";
  checks: Record<string, unknown>;
  reply_document_id: string | null;
  created_at: string;
}

export interface BatteryRow {
  id: string;
  battery_model_id: string;
  serial: string;
  production_date: string | null;
  batch: string | null;
  uid: string;
  created_at: string;
}

export interface AgentRunRow {
  id: string;
  pipeline_run_id: string | null;
  agent: string;
  agent_version: string;
  model: string | null;
  mode: "llm" | "heuristic" | "cache" | "cassette";
  ok: boolean;
  error: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  latency_ms: number;
  created_at: string;
}

export interface PipelineRunRow {
  id: string;
  battery_model_id: string | null;
  org_id: string | null;
  kind: "model" | "prefill" | "network_seed" | "reply";
  status: "running" | "done" | "error";
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface PipelineStepRow {
  id: string;
  pipeline_run_id: string;
  agent: string;
  label: string;
  status: "running" | "done" | "error" | "skipped";
  detail: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface AuditEventRow {
  id: string;
  org_id: string | null;
  battery_model_id: string | null;
  actor: string;
  action: string;
  payload: Record<string, unknown>;
  created_at: string;
}
