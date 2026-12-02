/**
 * Seed the shared supplier network from the public dataset, then (optionally)
 * replay the demo story end to end.
 *
 *   npm run network:seed                  # network docs only
 *   npm run network:seed -- --demo        # + Brand A upload flow + Brand B pre-fill
 *   npm run record                        # same with RECORD_CASSETTES=1 (needs NEBIUS_API_KEY)
 */
import "./_env";
import { promises as fs } from "node:fs";
import path from "node:path";
import { modes } from "@/lib/env";
import { store } from "@/lib/store";
import * as repo from "@/lib/store/repo";
import { attachDocument, runModelPipeline, runPrefill, seedNetworkDocument } from "@/orchestrator/pipeline";
import { catalogCounts } from "@/domain/fields/lmt-v4";

interface Doc {
  id: string;
  title: string;
  url: string;
  demo: string;
}

const pdf = async (id: string) => new Uint8Array(await fs.readFile(path.resolve("data/public", `${id}.pdf`)));

async function main() {
  const demo = process.argv.includes("--demo");
  const m = modes();
  console.log(`mode: llm=${m.llm} db=${m.db} search=${m.search} replay=${m.demoReplay} record=${m.recordCassettes}`);
  const manifest = JSON.parse(await fs.readFile("data/manifest.json", "utf8")) as { documents: Doc[] };

  // 1) Network: public documents read once.
  const t0 = Date.now();
  for (const d of manifest.documents.filter((x) => ["network", "fleet", "stress"].includes(x.demo))) {
    try {
      const doc = await seedNetworkDocument({ bytes: await pdf(d.id), fileName: `${d.id}.pdf`, title: d.title, sourceUrl: d.url });
      console.log(`✓ network ${d.id}: ${doc.doc_type} ${doc.status}`);
    } catch (e) {
      console.error(`✗ network ${d.id}: ${(e as Error).message}`);
    }
  }
  console.log(`network seeded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  if (demo) {
    // 2) Brand A: imports its supplier's public PDFs (network tier) + a cell datasheet.
    const a = (await repo.orgBySlug("brand-a"))!;
    const model = await repo.createBatteryModel({ orgId: a.id, name: "SideClick 576 Wh (36 V 16 Ah)" });
    for (const id of ["prophete-greenway-sds", "prophete-doc-576", "samsung-50e-datasheet"]) {
      const d = manifest.documents.find((x) => x.id === id)!;
      await attachDocument({ modelId: model.id, bytes: await pdf(id), fileName: `${id}.pdf`, title: d.title, sourceUrl: d.url, isPublic: true });
    }
    const t1 = Date.now();
    await runModelPipeline(model.id);
    await summarise("Brand A", model.id, Date.now() - t1);

    // 3) Brand B: only "Greenway" + one invoice line.
    const b = (await repo.orgBySlug("brand-b"))!;
    const t2 = Date.now();
    const r = await runPrefill({ orgId: b.id, supplierQuery: "Greenway", invoiceLine: "E-Bike Akku 36V 16Ah 576Wh, Lieferant Greenway", name: "Z-Series 576 Wh pack" });
    console.log(`\nBrand B match: ${r.match?.matchType} — ${r.match?.reason}`);
    await summarise("Brand B", r.modelId, Date.now() - t2);
  }
  await store().flush();
}

async function summarise(label: string, modelId: string, ms: number) {
  const fields = await repo.passportFor(modelId);
  const flags = await repo.flagsFor(modelId);
  const requests = await repo.gapRequestsFor(modelId);
  const runs = await repo.runsForModel(modelId);
  const agentRuns = await repo.agentRunsForRuns(runs.map((r) => r.id));
  const c = catalogCounts();
  const count = (s: string) => fields.filter((f) => f.status === s).length;
  const network = fields.filter((f) => f.provenance === "network").length;
  console.log(`\n── ${label} (${(ms / 1000).toFixed(1)}s) ──`);
  console.log(`filled ${count("filled")} · flagged ${count("flagged")} · gaps ${count("gap")} · per-battery ${count("per_battery")} · BMS ${count("awaiting_bms")} · deferred ${count("deferred")} · n/a ${count("na")}  (applicable ${c.applicable})`);
  console.log(`from network: ${network} · LLM cost $${agentRuns.reduce((s, r) => s + Number(r.cost_usd), 0).toFixed(4)} over ${agentRuns.length} calls`);
  for (const f of fields.filter((x) => x.status === "filled" || x.status === "flagged").sort((x, y) => x.field_id.localeCompare(y.field_id))) {
    console.log(`  ${f.status === "flagged" ? "⚑" : "✓"} ${f.field_id.padEnd(30)} ${String(f.display).slice(0, 70)}  [${f.provenance}]`);
  }
  for (const f of flags) console.log(`  ${f.severity.toUpperCase().padEnd(8)} ${f.rule_id} ${f.title}`);
  if (requests[0]) console.log(`  chase draft: ${requests[0].field_ids.length} items, languages ${requests[0].languages.join("/")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
