/**
 * npm run eval — extraction accuracy against hand labels (data/labels/*.json).
 *
 * For each labelled PDF: Render → Intake → Reader (exactly the production path), then score
 * every label: value found, source page correct, pack/cell scope correct. Also checks that the
 * expected Validator flags fire, and reports LLM cost and seconds per document.
 *
 *   npm run eval                       # all labelled docs
 *   npm run eval -- prophete-doc-576   # one doc
 *   npm run eval -- --prefill          # + Brand A → Brand B network pre-fill count
 *
 * Runs in an isolated in-memory store (.data/eval), never against Supabase.
 */
import "./_env";
import { promises as fs } from "node:fs";
import path from "node:path";
import { modes } from "@/lib/env";
import { setStore, store } from "@/lib/store";
import { MemoryStore } from "@/lib/store/memory";
import * as repo from "@/lib/store/repo";
import { attachDocument, createRun, ingestDocument, processDocument, runModelPipeline, runPrefill } from "@/orchestrator/pipeline";
import { normaliseChemistry } from "@/domain/chemistry";
import { runRules } from "@/domain/rules";
import type { FactRow } from "@/domain/types";

interface Label {
  fieldId: string;
  value: unknown;
  unit?: string;
  scope?: "pack" | "cell" | "unknown";
  page: number;
  quote: string;
}
interface LabelFile {
  documentId: string;
  status: string;
  labels: Label[];
  expectFlags?: string[];
}
interface Manifest {
  documents: { id: string; title: string; url: string }[];
}

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9一-鿿]+/g, "");

/** Field-aware equality: tolerant where documents are (units, spelling), strict on numbers. */
function same(fieldId: string, label: unknown, fact: unknown): boolean {
  if (label === null || fact === null || fact === undefined) return false;
  if (typeof label === "number") return typeof fact === "number" && Math.abs(label - fact) <= Math.max(Math.abs(label), 1e-9) * 0.01;
  if (fieldId === "battery_chemistry") return normaliseChemistry(String(label)) === normaliseChemistry(String(fact));
  if (Array.isArray(label)) {
    const f = new Set((Array.isArray(fact) ? fact : [fact]).map(norm));
    const hits = label.filter((x) => [...f].some((y) => y.includes(norm(x)) || norm(x).includes(y)));
    return hits.length >= Math.ceil(label.length / 2);
  }
  if (typeof label === "object") {
    const l = label as Record<string, unknown>;
    const f = fact as Record<string, unknown>;
    if ("min" in l || "max" in l) return Number(l.min) === Number(f.min) && Number(l.max) === Number(f.max);
    if ("cas" in l || "name" in l) {
      if (l.cas && f.cas) return l.cas === f.cas;
      return norm(f.name).includes(norm(l.name)) || norm(l.name).includes(norm(f.name));
    }
    return JSON.stringify(l) === JSON.stringify(f);
  }
  const a = norm(label);
  const b = norm(fact);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
}

interface DocResult {
  id: string;
  labels: number;
  found: number;
  page: number;
  scopeErrors: number;
  missed: string[];
  extra: number;
  flagsExpected: string[];
  flagsRaised: string[];
  seconds: number;
  costUsd: number;
  llmCalls: number;
  docType: string | null;
}

async function evalDoc(file: LabelFile, manifest: Manifest): Promise<DocResult> {
  const entry = manifest.documents.find((d) => d.id === file.documentId);
  const bytes = new Uint8Array(await fs.readFile(path.resolve("data/public", `${file.documentId}.pdf`)));
  const t0 = Date.now();
  const { doc } = await ingestDocument({ bytes, fileName: `${file.documentId}.pdf`, title: entry?.title ?? file.documentId, tier: "network", orgId: null, sourceUrl: entry?.url ?? `https://example.invalid/${file.documentId}.pdf` });
  const run = await createRun("network_seed", null);
  const read = await processDocument(doc.id, run.id, { force: true });
  const seconds = (Date.now() - t0) / 1000;
  const facts = await repo.factsForDocuments([doc.id]);
  const agentRuns = await repo.agentRunsForRuns([run.id]);

  let found = 0;
  let page = 0;
  let scopeErrors = 0;
  const used = new Set<string>();
  const missed: string[] = [];
  for (const l of file.labels) {
    const candidates = facts.filter((f) => f.field_id === l.fieldId && !used.has(f.id) && same(l.fieldId, l.value, f.value));
    const best = candidates.find((f) => f.page_no === l.page) ?? candidates[0];
    if (!best) {
      missed.push(`${l.fieldId}=${typeof l.value === "object" ? JSON.stringify(l.value) : l.value} (p.${l.page})`);
      continue;
    }
    used.add(best.id);
    found++;
    if (best.page_no === l.page) page++;
    if (l.scope && l.scope !== "unknown" && best.scope !== "unknown" && best.scope !== l.scope) scopeErrors++;
  }
  const labelled = new Set(file.labels.map((l) => l.fieldId));
  const extra = facts.filter((f: FactRow) => labelled.has(f.field_id) && !used.has(f.id)).length;
  const raised = [...new Set(runRules({ documents: [{ id: doc.id, title: doc.title, doc_type: read.doc_type }], facts, fields: [] }).map((f) => f.rule_id))];

  return {
    id: file.documentId,
    labels: file.labels.length,
    found,
    page,
    scopeErrors,
    missed,
    extra,
    flagsExpected: file.expectFlags ?? [],
    flagsRaised: raised,
    seconds,
    costUsd: agentRuns.reduce((s, r) => s + Number(r.cost_usd), 0),
    llmCalls: agentRuns.filter((r) => r.mode === "llm").length,
    docType: read.doc_type,
  };
}

async function prefillCheck(manifest: Manifest) {
  const pdf = async (id: string) => new Uint8Array(await fs.readFile(path.resolve("data/public", `${id}.pdf`)));
  const a = (await repo.orgBySlug("brand-a"))!;
  const model = await repo.createBatteryModel({ orgId: a.id, name: "eval: Brand A" });
  for (const id of ["prophete-greenway-sds", "prophete-doc-576", "samsung-50e-datasheet"]) {
    const d = manifest.documents.find((x) => x.id === id)!;
    await attachDocument({ modelId: model.id, bytes: await pdf(id), fileName: `${id}.pdf`, title: d.title, sourceUrl: d.url, isPublic: true });
  }
  await runModelPipeline(model.id);
  const b = (await repo.orgBySlug("brand-b"))!;
  const t = Date.now();
  const r = await runPrefill({ orgId: b.id, supplierQuery: "Greenway", invoiceLine: "E-Bike Akku 36V 16Ah 576Wh, Lieferant Greenway", name: "eval: Brand B" });
  const fields = await repo.passportFor(r.modelId);
  const filled = fields.filter((f) => f.status === "filled" || f.status === "flagged");
  return { match: r.match?.matchType ?? "none", fromNetwork: filled.filter((f) => f.provenance === "network").length, filled: filled.length, seconds: (Date.now() - t) / 1000 };
}

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(0)}%` : "—");

async function main() {
  const args = process.argv.slice(2);
  const only = args.filter((a) => !a.startsWith("--"));
  setStore(new MemoryStore(path.resolve(".data/eval", String(Date.now()))));
  const m = modes();
  console.log(`PassReady eval · llm=${m.llm}${m.demoReplay ? " (replay)" : ""} · ${new Date().toISOString()}\n`);

  const manifest = JSON.parse(await fs.readFile("data/manifest.json", "utf8")) as Manifest;
  const dir = path.resolve("data/labels");
  const files = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".json"));
  if (!files.length) throw new Error("no label files in data/labels");
  const labelFiles = (await Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(dir, f), "utf8")) as LabelFile))).filter((l) => !only.length || only.includes(l.documentId));

  const results: DocResult[] = [];
  for (const lf of labelFiles) {
    try {
      results.push(await evalDoc(lf, manifest));
    } catch (e) {
      console.error(`✗ ${lf.documentId}: ${(e as Error).message}`);
    }
  }

  console.log("doc".padEnd(24), "type".padEnd(15), "found".padStart(9), "page ok".padStart(8), "scope✗".padStart(7), "flags".padEnd(24), "sec".padStart(6), "USD".padStart(8));
  for (const r of results) {
    const flagsOk = r.flagsExpected.every((f) => r.flagsRaised.includes(f));
    const flagStr = `${flagsOk ? "✓" : "✗"} ${r.flagsExpected.join(",") || "—"}${r.flagsRaised.filter((f) => !r.flagsExpected.includes(f)).length ? ` +${r.flagsRaised.filter((f) => !r.flagsExpected.includes(f)).join(",")}` : ""}`;
    console.log(r.id.padEnd(24), String(r.docType).padEnd(15), `${r.found}/${r.labels}`.padStart(9), pct(r.page, r.found).padStart(8), String(r.scopeErrors).padStart(7), flagStr.padEnd(24), r.seconds.toFixed(1).padStart(6), r.costUsd.toFixed(4).padStart(8));
  }
  const tot = results.reduce((s, r) => ({ labels: s.labels + r.labels, found: s.found + r.found, page: s.page + r.page, scope: s.scope + r.scopeErrors, sec: s.sec + r.seconds, usd: s.usd + r.costUsd, calls: s.calls + r.llmCalls }), { labels: 0, found: 0, page: 0, scope: 0, sec: 0, usd: 0, calls: 0 });
  const flagHits = results.flatMap((r) => r.flagsExpected.map((f) => r.flagsRaised.includes(f)));
  console.log(`\nAccuracy ${pct(tot.found, tot.labels)} (${tot.found}/${tot.labels}) · source page ${pct(tot.page, tot.found)} · scope errors ${tot.scope} · expected flags ${flagHits.filter(Boolean).length}/${flagHits.length}`);
  console.log(`Time ${tot.sec.toFixed(1)} s total (${(tot.sec / Math.max(results.length, 1)).toFixed(1)} s/doc) · ${tot.calls} LLM calls · $${tot.usd.toFixed(4)}`);

  const missed = results.filter((r) => r.missed.length);
  if (missed.length) {
    console.log("\nMissed labels:");
    for (const r of missed) console.log(`  ${r.id}: ${r.missed.join(" · ")}`);
  }

  let prefill = null;
  if (args.includes("--prefill")) {
    prefill = await prefillCheck(manifest);
    console.log(`\nNetwork pre-fill (Brand B, "Greenway" + invoice line): ${prefill.fromNetwork} fields from the network, ${prefill.filled} filled, match=${prefill.match}, ${prefill.seconds.toFixed(1)} s`);
  }

  const outDir = path.resolve(".data/eval-reports");
  await fs.mkdir(outDir, { recursive: true });
  const out = path.join(outDir, `eval-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await fs.writeFile(out, JSON.stringify({ at: new Date().toISOString(), modes: m, totals: tot, results, prefill }, null, 2));
  console.log(`\nReport: ${path.relative(process.cwd(), out)}`);
  await store().flush();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
