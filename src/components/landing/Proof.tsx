"use client";
import Link from "next/link";
import type { BenchmarkResults, ContenderResult } from "@/benchmark/types";
import type { BenchmarkRunRow } from "@/lib/store/repo";
import { usePoll } from "../api";

type Data = { runs: BenchmarkRunRow[] };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const gapPts = (a: number, b: number) => {
  const d = Math.round(a * 100) - Math.round(b * 100);
  return d === 0 ? "±0 pts" : `${d > 0 ? "+" : "−"}${Math.abs(d)} pt${Math.abs(d) === 1 ? "" : "s"}`;
};

/** Four numbers from the latest benchmark: open model vs no AI vs the closed flagships. */
export function Proof() {
  const { data } = usePoll<Data>("/api/benchmarks", { slowMs: null });
  const res = data?.runs.find((r) => r.status === "done" && r.results)?.results as BenchmarkResults | undefined;
  const get = (id: string): ContenderResult["overall"] | null => res?.contenders.find((c) => c.id === id)?.overall ?? null;
  const vl = get("nebius_vl");
  const rules = get("rules");
  const claude = get("anthropic");
  const gpt = get("openai");

  const tiles = vl
    ? [
        { value: pct(vl.extraction), label: "of passport values found in supplier PDFs", sub: rules ? `no-AI rules baseline: ${pct(rules.extraction)}` : "" },
        { value: `$${vl.costPerPassport.toFixed(2)}`, label: "per passport on Nemotron Super VL", sub: claude && gpt ? `${(claude.costPerPassport / vl.costPerPassport).toFixed(1)}× cheaper than Claude, ${(gpt.costPerPassport / vl.costPerPassport).toFixed(1)}× than GPT` : "" },
        { value: gapPts(vl.extraction, Math.max(claude?.extraction ?? 0, gpt?.extraction ?? 0)), label: "accuracy gap to Claude Opus 5.5 and GPT-6.2 Astra", sub: claude && gpt ? `Nemotron ${pct(vl.extraction)} · Claude ${pct(claude.extraction)} · GPT ${pct(gpt.extraction)}` : "" },
        { value: pct(vl.scanExtraction ?? 0), label: "read from scanned pages (image only)", sub: rules ? `rules: ${pct(rules.scanExtraction ?? 0)}` : "" },
      ]
    : null;

  return (
    <div>
      {!tiles ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-32 animate-pulse rounded-2xl bg-panel-2" />)}</div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tiles.map((t, i) => (
            <div key={t.label} className="rounded-2xl border border-line bg-panel p-5" style={i === 1 ? { borderColor: "var(--accent)" } : undefined}>
              <div className="text-3xl font-semibold tracking-tight tabular-nums">{t.value}</div>
              <div className="mt-1 text-sm text-ink-2">{t.label}</div>
              {t.sub && <div className="mt-2 text-[12px] text-ink-3">{t.sub}</div>}
            </div>
          ))}
        </div>
      )}
      <p className="mt-4 text-center text-sm text-ink-2">
        {res ? `${res.docs.length} supplier PDFs · ${res.labels} hand-labelled values · all models run in parallel on the same tasks. ` : ""}
        <Link href="/benchmarks" className="font-medium text-accent hover:underline">See the full benchmark →</Link>
      </p>
    </div>
  );
}
