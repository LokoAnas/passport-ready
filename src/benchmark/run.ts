/**
 * Model benchmark: the same agent tasks on every contender (rules-only, Nemotron, Claude, GPT),
 * in parallel, graded automatically.
 *
 * Agents are invoked directly (not through the pipeline), so parallel contenders never share
 * store state; each contender runs inside `withLlm({ provider, noCache })` so latency and cost are
 * real, and an `onCall` tap aggregates tokens, USD and latency per agent.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import pLimit from "p-limit";
import { chaseWriterAgent, curatorAgent, intakeAgent, mapperAgent, readerAgent, validatorAgent } from "@/agents";
import { extractAll } from "@/domain/extract";
import { LMT_FIELDS } from "@/domain/fields/lmt-v4";
import { supplierKey } from "@/domain/identity";
import { DOC_TYPE_LABEL, type DocType, type FactRow } from "@/domain/types";
import { env, PROVIDER_ORDER, providerKey } from "@/lib/env";
import { modelsFor, PROVIDER_LABEL, superVl, tiered, withLlm, type LlmCallInfo, type ModelRole } from "@/lib/llm/models";
import { renderPdf } from "@/lib/pdf/render";
import type { PageKind, PageLine } from "@/lib/pdf/layout";
import { scoreLabels, type FactLike, type LabelFile } from "./match";
import type { AgentResult, BenchmarkResults, ContenderId, ContenderResult, Suite } from "./types";

const SUITES: Record<Suite, string[]> = {
  quick: ["prophete-greenway-sds", "prophete-doc-576"],
  full: ["prophete-greenway-sds", "prophete-doc-576", "pentagon-sds", "segway-max-g2-un383", "samsung-50e-datasheet", "lepont-un383"],
};
/** The same labelled documents with the text layer removed: only the page image can be read. */
const SCAN_SUITES: Record<Suite, string[]> = {
  quick: ["prophete-doc-576"],
  full: ["prophete-doc-576", "lepont-un383", "segway-max-g2-un383"],
};

interface Doc {
  id: string;
  title: string;
  docType: DocType;
  labels: LabelFile;
  scan: boolean;
  pages: { page: number; text: string; png: string | null; layout: { kind: PageKind; lines: PageLine[] } }[];
}

// ── Inputs (loaded and rendered once, shared by every contender) ──────────────────
async function loadDocs(ids: string[]): Promise<Doc[]> {
  const root = process.cwd();
  const manifest = JSON.parse(await fs.readFile(path.join(root, "data", "manifest.json"), "utf8")) as { documents: { id: string; title: string; docType: DocType; url: string }[] };
  return Promise.all(
    ids.map(async (id) => {
      const m = manifest.documents.find((d) => d.id === id)!;
      const labels = JSON.parse(await fs.readFile(path.join(root, "data", "labels", `${id}.json`), "utf8")) as LabelFile;
      const bytes = await fs.readFile(path.join(root, "data", "public", `${id}.pdf`)).then((b) => new Uint8Array(b));
      const r = await renderPdf(bytes, { dpi: 110, maxPages: 14, images: true });
      return { id, title: m.title, docType: m.docType, labels, scan: false, pages: r.pages.map((p) => ({ page: p.page_no, text: p.text, png: p.png ? Buffer.from(p.png).toString("base64") : null, layout: { kind: p.layout.kind, lines: p.layout.lines } })) };
    }),
  );
}

function asScan(d: Doc): Doc {
  return { ...d, id: `${d.id}@scan`, title: `${d.title} (scan)`, scan: true, pages: d.pages.map((p) => ({ ...p, text: "", layout: { kind: "scan" as const, lines: [] } })) };
}

// Validator task: a passport built by code from the Greenway SDS + DoC, with two planted errors
// no deterministic rule covers. Only a reviewer that reads the evidence can catch them.
const PLANTED: Record<string, { value: string; why: string }> = {
  manufacturing_place: { value: "Rheda-Wiedenbrück, Germany", why: "SDS says Dongguan, China" },
  battery_model: { value: "ZZ4811005-B", why: "SDS says ZZ3611005-B" },
};

async function validatorCase(docs: Doc[]) {
  const src = docs.filter((d) => d.id === "prophete-greenway-sds" || d.id === "prophete-doc-576");
  const facts: FactRow[] = [];
  for (const d of src)
    for (const p of d.pages)
      for (const [i, f] of extractAll(p.text).entries())
        facts.push({ id: `${d.id}-${p.page}-${i}`, document_id: d.id, page_no: p.page, field_id: f.fieldId, value: f.value, display: f.display, unit: f.unit, raw: f.raw, quote: f.quote, quote_verified: true, scope: f.scope, confidence: f.confidence, extractor: "heuristic", agent_run_id: null, created_at: "" });
  const mapped = await withLlm({ disabled: true }, () =>
    mapperAgent.invoke({
      facts: facts.map((f) => ({ id: f.id, documentId: f.document_id, docType: src.find((d) => d.id === f.document_id)!.docType, role: "own" as const, page: f.page_no, fieldId: f.field_id, value: f.value, display: f.display, unit: f.unit, quote: f.quote, quoteVerified: true, scope: f.scope, confidence: f.confidence })),
      documents: src.map((d) => ({ id: d.id, docType: d.docType, title: d.title, sourceUrl: null, role: "own" as const })),
      org: { legalName: "Brand A GmbH (demo)", address: "Demo-Straße 1, 33378 Rheda-Wiedenbrück, DE", email: "compliance@brand-a.example", website: "https://brand-a.example" },
    }),
  );
  const fields = mapped.output.fields
    .filter((f) => f.status === "filled" || f.status === "flagged")
    .map((f) => ({ fieldId: f.fieldId, value: PLANTED[f.fieldId]?.value ?? f.value, display: PLANTED[f.fieldId]?.value ?? f.display, factId: f.factId, sourceFactIds: f.sourceFactIds }));
  const planted = Object.keys(PLANTED).filter((id) => fields.some((f) => f.fieldId === id));
  return { documents: src.map((d) => ({ id: d.id, title: d.title, doc_type: d.docType })), facts, fields, planted };
}

// Curator task: a fixed supplier graph and four pre-fill requests (one with no right answer).
const GRAPH = (() => {
  const s = (id: string, name: string, aliases: string[] = []) => ({ id, key: supplierKey(name), name, aliases });
  const suppliers = [s("s-gw", "Dongguan Greenway Battery Co., Ltd", ["Greenway"]), s("s-desay", "Huizhou Desay Battery Co., Ltd", ["Desay"]), s("s-sdi", "Samsung SDI Co., Ltd."), s("s-spard", "Spard New Energy Co., Ltd")];
  const models = [
    { id: "m-zz36", supplierId: "s-gw", key: "ZZ3611005B", codes: ["ZZ3611005-B"], fingerprint: { voltage_v: 36, capacity_ah: 16, energy_wh: 576, chemistry: "NMC" } },
    { id: "m-zz48", supplierId: "s-gw", key: "ZZ4811005B", codes: ["ZZ4811005-B"], fingerprint: { voltage_v: 48, capacity_ah: 14, energy_wh: 672, chemistry: "NMC" } },
    { id: "m-nee", supplierId: "s-desay", key: "NEE1006M", codes: ["NEE1006-M"], fingerprint: { voltage_v: 36, capacity_ah: 14, energy_wh: 504, chemistry: "NMC" } },
    { id: "m-50e", supplierId: "s-sdi", key: "INR2170050E", codes: ["INR21700-50E"], fingerprint: { voltage_v: 3.6, capacity_ah: 4.9 } },
  ];
  const cases = [
    { q: "Greenway", line: "E-Bike Akku 36V 16Ah 576Wh, Lieferant Greenway", expect: "m-zz36", what: "exact supplier, specs on the invoice" },
    { q: "Dongguan GW Battery", line: "Rahmenakku 36 V / 16,0 Ah Li-Ion", expect: "m-zz36", what: "abbreviated supplier name" },
    { q: "Desay", line: "Battery pack NEE1006-M for Segway", expect: "m-nee", what: "model code on the invoice" },
    { q: "Bosch", line: "PowerTube 625 Wh", expect: null, what: "supplier not in the network (must say none)" },
  ];
  return { suppliers, models, cases };
})();

function chaseGaps() {
  return LMT_FIELDS.filter((f) => f.defaultOwner === "supplier" && f.status === "mandatory" && f.askFor)
    .slice(0, 20)
    .map((f) => ({ fieldId: f.id, askFor: f.askFor!, evidenceDoc: DOC_TYPE_LABEL[f.typicalSources[0] ?? "unknown"] }));
}

// ── One contender ───────────────────────────────────────────────────────────────────
type Tap = Map<string, { calls: number; failures: number; tokensIn: number; tokensOut: number; costUsd: number; models: Set<string> }>;

function agentResult(tap: Tap, agent: string, label: string, task: string, score: number | null, detail: string, seconds: number): AgentResult {
  const t = tap.get(agent);
  return { agent, label, task, score, detail, seconds, costUsd: t?.costUsd ?? 0, calls: t?.calls ?? 0, failures: t?.failures ?? 0, tokensIn: t?.tokensIn ?? 0, tokensOut: t?.tokensOut ?? 0, models: [...(t?.models ?? [])] };
}

async function runContender(id: ContenderId, docs: Doc[], vcase: Awaited<ReturnType<typeof validatorCase>>, progress: (step: string) => void): Promise<ContenderResult> {
  const tap: Tap = new Map();
  const onCall = (c: LlmCallInfo) => {
    if (c.mode !== "llm") return;
    const t = tap.get(c.agent) ?? { calls: 0, failures: 0, tokensIn: 0, tokensOut: 0, costUsd: 0, models: new Set<string>() };
    t.calls += 1;
    if (!c.ok) t.failures += 1;
    t.tokensIn += c.tokensIn;
    t.tokensOut += c.tokensOut;
    t.costUsd += c.costUsd;
    if (c.model) t.models.add(c.model);
    tap.set(c.agent, t);
  };
  const ctx = id === "rules" ? { disabled: true, onCall } : id === "nebius_vl" ? { provider: "nebius" as const, models: superVl(), noCache: true, onCall } : id === "nebius" ? { provider: "nebius" as const, models: tiered(), noCache: true, onCall } : { provider: id, noCache: true, onCall };
  const secs = (t0: number) => (Date.now() - t0) / 1000;

  return withLlm(ctx, async () => {
    const agents: AgentResult[] = [];

    // Intake + Reader, document by document (pages in parallel).
    let intakeOk = 0;
    let intakeSec = 0;
    let readerSec = 0;
    let dropped = 0;
    type DocScore = { scan: boolean; found: number; labels: number; page: number; scopeErrors: number; located: number; exact: number };
    const perDoc: DocScore[] = [];
    let scanReaderSec = 0;
    const readerTap0 = { ...(tap.get("reader") ?? { costUsd: 0, calls: 0, failures: 0, tokensIn: 0, tokensOut: 0 }) };
    let readerTapNative = readerTap0;
    for (const d of docs) {
      if (d.scan && readerTapNative === readerTap0) readerTapNative = { ...(tap.get("reader") ?? readerTap0) };
      progress(`reading ${d.id}`);
      const t0 = Date.now();
      const intake = await intakeAgent.invoke({ fileName: `${d.id.replace("@scan", "")}.pdf`, pages: d.pages.slice(0, 3).map((p) => ({ page: p.page, text: p.text })), firstPageImage: id === "rules" ? null : d.pages[0]?.png });
      intakeSec += secs(t0);
      if (intake.output.docType === d.docType) intakeOk++;
      const t1 = Date.now();
      const lim = pLimit(4);
      const docScope = d.docType === "cell_datasheet" ? "cell" : "pack";
      const pages = await Promise.all(d.pages.map((p) => lim(() => readerAgent.invoke({ docType: d.docType, page: p.page, pageCount: d.pages.length, text: p.text, imagePngBase64: id === "rules" ? null : p.png, docScope, layout: p.layout }))));
      if (d.scan) scanReaderSec += secs(t1);
      else readerSec += secs(t1);
      const all = pages.flatMap((r, pi) => r.output.facts.map((f, fi) => ({ id: `${pi}-${fi}`, field_id: f.fieldId, value: f.value, page_no: f.page, scope: f.scope, bboxSource: f.bboxSource })));
      dropped += pages.reduce((s, r) => s + r.output.dropped.length, 0);
      const sc = scoreLabels(d.labels.labels, all as FactLike[]);
      const matched = all.filter((f) => sc.matchedIds.includes(f.id));
      perDoc.push({ scan: d.scan, found: sc.found, labels: sc.labels, page: sc.page, scopeErrors: sc.scopeErrors, located: matched.filter((f) => f.bboxSource).length, exact: matched.filter((f) => f.bboxSource === "text_layer").length });
    }
    const sum = (rows: DocScore[], k: keyof Omit<DocScore, "scan">) => rows.reduce((s, x) => s + x[k], 0);
    const nat = perDoc.filter((x) => !x.scan);
    const scn = perDoc.filter((x) => x.scan);
    const found = sum(nat, "found");
    const labels = sum(nat, "labels");
    const onPage = sum(nat, "page");
    const scopeErrors = sum(nat, "scopeErrors");
    const located = sum(perDoc, "located");
    const exact = sum(perDoc, "exact");
    const foundAll = sum(perDoc, "found");
    const nativeDocs = docs.filter((d) => !d.scan);
    const scanDocs = docs.filter((d) => d.scan);
    agents.push(agentResult(tap, "intake", "Intake", `classify ${docs.length} documents (${scanDocs.length} scanned)`, intakeOk / docs.length, `${intakeOk}/${docs.length} document types correct`, intakeSec));
    // Split the Reader's spend between text documents and scans.
    const rt = tap.get("reader");
    const scanCost = rt ? rt.costUsd - readerTapNative.costUsd : 0;
    const scanCalls = rt ? rt.calls - readerTapNative.calls : 0;
    const readerRow = agentResult(tap, "reader", "Reader", `read ${nativeDocs.reduce((s, d) => s + d.pages.length, 0)} pages against ${labels} hand labels`, labels ? found / labels : 0, `${found}/${labels} values · ${found ? Math.round((onPage / found) * 100) : 0}% on the right page · ${scopeErrors} cell/pack errors · ${foundAll ? Math.round((located / foundAll) * 100) : 0}% located (${exact} exact) · ${dropped} unverified quotes dropped`, readerSec);
    readerRow.costUsd -= scanCost;
    readerRow.calls -= scanCalls;
    agents.push(readerRow);
    if (scanDocs.length) {
      const sf = sum(scn, "found");
      const sl = sum(scn, "labels");
      agents.push({ ...agentResult(tap, "reader_scan", "Reader · scanned pages", `same ${scanDocs.length} documents with the text layer removed (${scanDocs.reduce((s, d) => s + d.pages.length, 0)} pages, image only)`, sl ? sf / sl : 0, id === "rules" ? "rules read text only: nothing to read" : `${sf}/${sl} values read from the page image · ${sum(scn, "located")} located`, scanReaderSec), costUsd: scanCost, calls: scanCalls, models: rt ? [...rt.models] : [] });
    }

    // Validator judge: planted errors.
    progress("validating");
    let t0 = Date.now();
    const v = await validatorAgent.invoke({ documents: vcase.documents, facts: vcase.facts, fields: vcase.fields, useJudge: true });
    const judge = v.output.flags.filter((f) => f.source === "judge");
    const caught = vcase.planted.filter((p) => judge.some((f) => f.field_id === p || f.message.toLowerCase().includes(p.replace(/_/g, " "))));
    agents.push(agentResult(tap, "validator", "Validator (judge)", `review a passport with ${vcase.planted.length} planted errors no rule covers`, vcase.planted.length ? caught.length / vcase.planted.length : null, id === "rules" ? "rules cannot see these errors" : `${caught.length}/${vcase.planted.length} planted errors caught · ${judge.length} grounded findings`, secs(t0)));

    // Chase Writer.
    progress("drafting supplier request");
    t0 = Date.now();
    const chase = await chaseWriterAgent.invoke({ supplierName: "Dongguan Greenway Battery Co., Ltd", brandName: "Brand A GmbH", modelLabel: "SideClick 576 Wh", modelCodes: ["ZZ3611005-B"], deadline: "2027-01-15", languages: ["en", "zh", "de"], gaps: chaseGaps() });
    const ck = chase.output.checks;
    const chaseScore = (ck.framingFromLlm ? 0.5 : 0) + (ck.backTranslation?.faithful ? 0.5 : 0);
    agents.push(agentResult(tap, "chase", "Chase Writer", "EN/中文/DE request for 20 missing fields", chaseScore, ck.framingFromLlm ? `LLM framing accepted · back-translation ${ck.backTranslation?.faithful ? "faithful" : "flagged"}` : ck.strayNumbers.length ? `framing rejected (invented numbers: ${ck.strayNumbers.join(", ")})` : "template only", secs(t0)));

    // Curator pre-fill.
    progress("matching suppliers");
    t0 = Date.now();
    let right = 0;
    const misses: string[] = [];
    for (const c of GRAPH.cases) {
      const r = await curatorAgent.invoke({ op: "prefill", supplierQuery: c.q, invoiceLine: c.line, suppliers: GRAPH.suppliers, models: GRAPH.models });
      const got = r.output.op === "prefill" ? r.output.supplierModelId : null;
      if (got === c.expect) right++;
      else misses.push(c.what);
    }
    agents.push(agentResult(tap, "curator", "Curator", `${GRAPH.cases.length} pre-fill requests (one has no right answer)`, right / GRAPH.cases.length, misses.length ? `${right}/${GRAPH.cases.length} · missed: ${misses.join("; ")}` : `${right}/${GRAPH.cases.length} correct`, secs(t0)));

    const scored = agents.filter((a) => a.score !== null);
    const totalCost = agents.reduce((s, a) => s + a.costUsd, 0);
    const totalSeconds = agents.reduce((s, a) => s + a.seconds, 0);
    const ir = agents.filter((a) => a.agent === "intake" || a.agent === "reader");
    const perDocCost = ir.reduce((s, a) => s + a.costUsd, 0) / docs.length;
    const perDocSec = ir.reduce((s, a) => s + a.seconds, 0) / docs.length;
    const rest = agents.filter((a) => !["intake", "reader", "reader_scan"].includes(a.agent));
    const restCost = rest.reduce((s, a) => s + (a.agent === "curator" ? a.costUsd / GRAPH.cases.length : a.costUsd), 0);
    const restSec = rest.reduce((s, a) => s + (a.agent === "curator" ? a.seconds / GRAPH.cases.length : a.seconds), 0);
    progress("done");
    return {
      id,
      label: contenderLabel(id),
      models: contenderModels(id),
      agents,
      overall: {
        extraction: labels ? found / labels : 0,
        found,
        labels,
        pageAccuracy: found ? onPage / found : 0,
        scanExtraction: scanDocs.length ? sum(scn, "found") / Math.max(sum(scn, "labels"), 1) : undefined,
        located: foundAll ? located / foundAll : 0,
        agentScore: scored.reduce((s, a) => s + (a.score ?? 0), 0) / Math.max(scored.length, 1),
        costPerPassport: perDocCost * 3 + restCost,
        secondsPerPassport: perDocSec * 3 + restSec,
        totalCost,
        totalSeconds,
        calls: agents.reduce((s, a) => s + a.calls, 0),
        failures: agents.reduce((s, a) => s + a.failures, 0),
      },
    };
  });
}

// ── Entry point ─────────────────────────────────────────────────────────────────────
export function benchmarkContenders(): { id: ContenderId; available: boolean }[] {
  const e = env();
  const list: { id: ContenderId; available: boolean }[] = [{ id: "rules", available: true }];
  for (const p of PROVIDER_ORDER) {
    list.push({ id: p, available: !!providerKey(e, p) });
    if (p === "nebius") list.push({ id: "nebius_vl", available: !!providerKey(e, p) });
  }
  return list;
}

export function contenderLabel(id: ContenderId): string {
  return id === "rules" ? "Rules only" : id === "nebius_vl" ? "Nemotron Super VL" : id === "nebius" ? "Nemotron tiered" : PROVIDER_LABEL[id];
}

export function contenderModels(id: ContenderId): Partial<Record<ModelRole, string>> | null {
  return id === "rules" ? null : id === "nebius_vl" ? superVl() : id === "nebius" ? tiered() : modelsFor(id);
}

export const KEY_FOR: Record<Exclude<ContenderId, "rules">, string> = { nebius: "NEBIUS_API_KEY", nebius_vl: "NEBIUS_API_KEY", anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };

export async function runBenchmark(suite: Suite, onProgress: (p: Record<string, string>) => void = () => {}): Promise<BenchmarkResults> {
  const startedAt = new Date().toISOString();
  const native = await loadDocs(SUITES[suite]);
  const docs = [...native, ...native.filter((d) => SCAN_SUITES[suite].includes(d.id)).map(asScan)];
  const vcase = await validatorCase(docs);
  const progress: Record<string, string> = {};
  const contenders = benchmarkContenders();
  const results = await Promise.all(
    contenders.map(async ({ id, available }): Promise<ContenderResult> => {
      const label = contenderLabel(id);
      if (!available) return { id, label, unavailable: `add ${KEY_FOR[id as Exclude<ContenderId, "rules">]}`, models: contenderModels(id), agents: [], overall: null };
      try {
        return await runContender(id, docs, vcase, (step) => {
          progress[id] = step;
          onProgress({ ...progress });
        });
      } catch (e) {
        progress[id] = "error";
        onProgress({ ...progress });
        return { id, label, error: (e as Error).message.slice(0, 300), models: contenderModels(id), agents: [], overall: null };
      }
    }),
  );
  return { suite, docs: docs.map((d) => d.id), labels: native.reduce((s, d) => s + d.labels.labels.length, 0), contenders: results, startedAt, finishedAt: new Date().toISOString() };
}
