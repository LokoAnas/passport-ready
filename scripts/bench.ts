/**
 * npm run bench            — full suite (6 labelled PDFs) on every contender, in parallel
 * npm run bench -- --quick — 2 PDFs (what the UI button runs)
 *
 * Results are saved to benchmark_runs (Supabase when configured) and shown on /benchmarks.
 */
import "./_env";
import { benchmarkContenders, runBenchmark } from "@/benchmark/run";
import { store } from "@/lib/store";
import * as repo from "@/lib/store/repo";

const pct = (x: number) => `${Math.round(x * 100)}%`;

async function main() {
  const suite = process.argv.includes("--quick") ? "quick" : "full";
  const contenders = benchmarkContenders();
  const run = await repo.startBenchmarkRun(suite, contenders.filter((c) => c.available).map((c) => c.id));
  console.log(`benchmark ${run.id} · suite=${suite} · contenders: ${contenders.map((c) => `${c.id}${c.available ? "" : " (no key)"}`).join(", ")}\n`);
  let last = "";
  try {
    const results = await runBenchmark(suite, (p) => {
      const line = Object.entries(p).map(([k, v]) => `${k}: ${v}`).join(" | ");
      if (line !== last) console.log(`  ${line}`);
      last = line;
      void repo.updateBenchmarkRun(run.id, { progress: p }).catch(() => undefined);
    });
    await repo.updateBenchmarkRun(run.id, { status: "done", results, finished_at: new Date().toISOString() });
    console.log("");
    for (const c of results.contenders) {
      if (!c.overall) {
        console.log(`${c.label.padEnd(12)} ${c.unavailable ?? c.error}`);
        continue;
      }
      const o = c.overall;
      console.log(`${c.label.padEnd(12)} extraction ${pct(o.extraction).padStart(4)} (${o.found}/${o.labels}) · agents ${pct(o.agentScore).padStart(4)} · $${o.costPerPassport.toFixed(3)}/passport · ${o.secondsPerPassport.toFixed(1)} s/passport · ${o.calls} calls, ${o.failures} failed`);
      for (const a of c.agents) console.log(`    ${a.label.padEnd(18)} ${a.score === null ? "  — " : pct(a.score).padStart(4)}  ${a.detail}  ($${a.costUsd.toFixed(4)}, ${a.seconds.toFixed(1)} s)`);
    }
  } catch (e) {
    await repo.updateBenchmarkRun(run.id, { status: "error", error: (e as Error).message, finished_at: new Date().toISOString() });
    throw e;
  } finally {
    await store().flush();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
