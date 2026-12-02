"use client";
import { useEffect, useState } from "react";
import type { AgentResult, BenchmarkResults, ContenderId, ContenderResult } from "@/benchmark/types";
import type { BenchmarkRunRow } from "@/lib/store/repo";
import { postJson, usePoll } from "./api";
import { Badge, Button, Card, Empty, Input, Spinner, cn } from "./ui";

type Configured = {
  id: ContenderId;
  available: boolean;
  label: string;
  models: Record<string, { id: string; price: { in: number; out: number } | null }> | null;
};
type Data = { runs: BenchmarkRunRow[]; contenders: Configured[]; canRun: boolean; demoToken: string | null };

const COLOR: Record<ContenderId, string> = { rules: "var(--c-rules)", nebius: "var(--c-nebius)", nebius_vl: "var(--c-nebius-vl)", anthropic: "var(--c-anthropic)", openai: "var(--c-openai)" };
const KEY: Record<ContenderId, string> = { rules: "", nebius: "NEBIUS_API_KEY", nebius_vl: "NEBIUS_API_KEY", anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const usd = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(3)}`);
const sec = (x: number) => (x < 10 ? `${x.toFixed(1)} s` : `${Math.round(x)} s`);

/** "claude-opus-5-5" → "Claude Opus 5.5", "gpt-6.2-astra" → "GPT-6.2 Astra", "nvidia/Nemotron-3_5-Lightning" → "Nemotron 3.5 Lightning". */
export function modelName(id: string): string {
  const bare = id.replace(/^.*\//, "");
  const claude = bare.match(/^claude-([a-z]+)-(\d+)-(\d+)$/);
  if (claude) return `Claude ${cap(claude[1])} ${claude[2]}.${claude[3]}`;
  const gpt = bare.match(/^gpt-([\d.]+)-?([a-z]*)$/);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${cap(gpt[2])}` : ""}`;
  if (/^nemotron/i.test(bare)) {
    return bare
      .replace(/^nemotron/i, "Nemotron")
      .replace(/-(\d)_(\d)/, " $1.$2")
      .split("-")
      .map((part, i) => (i === 0 ? part : /^\d+b$|^a\d+b$/i.test(part) ? part.toUpperCase() : /^vl$/i.test(part) ? "VL" : cap(part)))
      .join(" ")
      .replace(/(\d+B) (A\d+B)/, "$1-$2");
  }
  return bare;
}
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

const ROLE_LABEL: Record<string, string> = { vision: "reading", judge: "judging", fast: "fast agents", fallback: "fallback" };
const ROLE_ORDER = ["vision", "judge", "fast", "fallback"];

/** Distinct models with the roles each one plays, reading model first. */
function modelRoles(models: Record<string, string> | null): { id: string; name: string; roles: string[] }[] {
  if (!models) return [];
  const out: { id: string; name: string; roles: string[] }[] = [];
  for (const role of ROLE_ORDER) {
    const id = models[role];
    if (!id) continue;
    const hit = out.find((m) => m.id === id);
    if (hit) hit.roles.push(ROLE_LABEL[role]);
    else out.push({ id, name: modelName(id), roles: [ROLE_LABEL[role]] });
  }
  return out;
}
const configuredModels = (c: Configured) => (c.models ? Object.fromEntries(Object.entries(c.models).map(([k, m]) => [k, m.id])) : null);

export function BenchmarksClient() {
  const { data, reload } = usePoll<Data>("/api/benchmarks", { fast: (d) => d.runs[0]?.status === "running", fastMs: 2500, slowMs: 30000 });
  const latestDone = data?.runs.find((r) => r.status === "done" && r.results);
  const running = data?.runs[0]?.status === "running" ? data.runs[0] : null;
  const allResults = latestDone?.results as BenchmarkResults | undefined;
  const [hidden, setHidden] = useHidden();
  const results = allResults && { ...allResults, contenders: allResults.contenders.filter((c) => !hidden.has(c.id)) };
  const configured = data?.contenders.filter((c) => !hidden.has(c.id)) ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-semibold tracking-tight">Model benchmark</h1>
          <p className="mt-1 text-sm text-ink-2">
            The same agent tasks on the same hand-labelled supplier PDFs, run in parallel on every model provider. Rules only is the no-AI baseline. Scores are computed automatically; cost and time are measured, not estimated from list prices.
          </p>
        </div>
        {results && (
          <p className="text-[12px] text-ink-3">
            {results.suite} suite · {results.docs.length} PDFs · {results.labels} labels · {new Date(results.finishedAt).toLocaleString()}
          </p>
        )}
      </header>

      {!data ? (
        <div className="h-48 animate-pulse rounded-xl bg-panel-2" />
      ) : (
        <>
          <ShowHide contenders={data.contenders} hidden={hidden} onChange={setHidden} />
          {configured.length === 0 ? (
            <Empty>All models are hidden. Turn one back on above.</Empty>
          ) : (
            <ContenderCards results={results} configured={configured} />
          )}
          {results && results.contenders.some((c) => c.overall) && (
            <>
              <Leaderboard results={results} configured={data.contenders} />
              <AgentMatrix results={results} />
            </>
          )}
          {!results && !running && <Empty>No benchmark yet. Run <code>npm run bench</code> or start a quick run below.</Empty>}
          <RunPanel data={data} running={running} onStarted={reload} />
        </>
      )}
    </div>
  );
}

/* ───────────────────────── Show / hide ───────────────────────── */

const HIDDEN_KEY = "passready.bench.hidden";

/** Which contenders are hidden; remembered per browser (falls back to in-memory). */
function useHidden(): [Set<ContenderId>, (next: Set<ContenderId>) => void] {
  const [hidden, setHiddenState] = useState<Set<ContenderId>>(new Set());
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]") as ContenderId[];
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved.length) setHiddenState(new Set(saved));
    } catch {}
  }, []);
  const set = (next: Set<ContenderId>) => {
    setHiddenState(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
    } catch {}
  };
  return [hidden, set];
}

function ShowHide({ contenders, hidden, onChange }: { contenders: Configured[]; hidden: Set<ContenderId>; onChange: (next: Set<ContenderId>) => void }) {
  const toggle = (id: ContenderId) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show or hide models">
      <span className="text-[12px] text-ink-3">Show</span>
      {contenders.map((c) => {
        const on = !hidden.has(c.id);
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(c.id)}
            className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition", on ? "border-line bg-panel text-ink" : "border-dashed border-line text-ink-3 line-through")}
          >
            <span className="size-2 rounded-full" style={{ background: on ? COLOR[c.id] : "var(--line)" }} />
            {c.label}
          </button>
        );
      })}
      {hidden.size > 0 && (
        <button type="button" onClick={() => onChange(new Set())} className="text-[12px] text-accent hover:underline">
          Show all
        </button>
      )}
    </div>
  );
}

/* ───────────────────────── Contender cards ───────────────────────── */

/** Every contender tied for the best value (ties all get the badge). */
function best(results: BenchmarkResults | undefined, pick: (c: ContenderResult) => number, lowerIsBetter = false, excludeRules = false): Set<ContenderId> {
  const vals = (results?.contenders ?? []).filter((c) => c.overall && !(excludeRules && c.id === "rules")).map((c) => ({ id: c.id, v: pick(c) }));
  if (vals.length < 2) return new Set();
  const top = lowerIsBetter ? Math.min(...vals.map((x) => x.v)) : Math.max(...vals.map((x) => x.v));
  return new Set(vals.filter((x) => Math.abs(x.v - top) < 1e-9).map((x) => x.id));
}

function ContenderCards({ results, configured }: { results?: BenchmarkResults; configured: Configured[] }) {
  const bestExtraction = best(results, (c) => c.overall!.extraction);
  const bestAgents = best(results, (c) => c.overall!.agentScore);
  const cheapest = best(results, (c) => c.overall!.costPerPassport, true, true);
  const fastest = best(results, (c) => c.overall!.secondsPerPassport, true, true);
  const bestScan = best(results, (c) => c.overall!.scanExtraction ?? 0);
  const bestLocated = best(results, (c) => c.overall!.located ?? 0);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
      {configured.map((cfg) => {
        const r = results?.contenders.find((c) => c.id === cfg.id);
        const o = r?.overall;
        return (
          <section key={cfg.id} className={cn("min-w-0 rounded-xl border bg-panel p-4", cfg.available ? "border-line" : "border-dashed border-line")}>
            <div className="flex items-center gap-2">
              <span className="size-2.5 rounded-full" style={{ background: COLOR[cfg.id] }} />
              <h2 className="font-semibold">{cfg.label}</h2>
              {(cfg.id === "nebius" || cfg.id === "nebius_vl") && <Badge tone="accent">open model</Badge>}
            </div>
            {cfg.models ? (
              <ul className="mt-1.5 space-y-0.5">
                {modelRoles(r?.models ? (r.models as Record<string, string>) : configuredModels(cfg)).map((m) => (
                  <li key={m.id} className="text-[12px] leading-snug" title={m.id}>
                    <span className="font-medium text-ink">{m.name}</span> <span className="text-ink-3">· {m.roles.join(", ")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-[12px] text-ink-3">No model · deterministic extractors + rules</p>
            )}
            {!cfg.available ? (
              <p className="mt-6 text-sm text-ink-3">Not configured. Add <code>{KEY[cfg.id]}</code> and it joins the next run.</p>
            ) : r?.error ? (
              <p className="mt-4 text-sm text-bad">{r.error}</p>
            ) : !o ? (
              <p className="mt-6 text-sm text-ink-3">Not in the latest run yet.</p>
            ) : (
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
                <Metric label="Extraction" value={pct(o.extraction)} hint={`${o.found}/${o.labels} labels`} best={bestExtraction.has(cfg.id)} />
                <Metric label="Agent score" value={pct(o.agentScore)} hint="mean of 5 tasks" best={bestAgents.has(cfg.id)} />
                <Metric label="Per passport" value={usd(o.costPerPassport)} hint="3-document est." best={cheapest.has(cfg.id)} />
                <Metric label="Time" value={sec(o.secondsPerPassport)} hint="per passport" best={fastest.has(cfg.id)} />
                {o.scanExtraction !== undefined && <Metric label="Scanned pages" value={pct(o.scanExtraction)} hint="image-only reading" best={bestScan.has(cfg.id)} />}
                {o.located !== undefined && <Metric label="Located" value={pct(o.located)} hint="values boxed on page" best={bestLocated.has(cfg.id)} />}
              </dl>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Metric({ label, value, hint, best }: { label: string; value: string; hint: string; best: boolean }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-ink-3">{label}</dt>
      <dd className="flex items-center gap-1.5 text-lg font-semibold tabular-nums">
        {value}
        {best && <Badge tone="ok">best</Badge>}
      </dd>
      <dd className="text-[11px] text-ink-3">{hint}</dd>
    </div>
  );
}

/* ───────────────────────── Agent matrix ───────────────────────── */

function AgentMatrix({ results }: { results: BenchmarkResults }) {
  const cols = results.contenders.filter((c) => c.overall);
  const rows = cols[0]?.agents.map((a) => ({ agent: a.agent, label: a.label, task: a.task })) ?? [];
  return (
    <Card title="Per agent">
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-ink-3">
              <th className="pb-2 font-medium">Agent · task</th>
              {cols.map((c) => (
                <th key={c.id} className="pb-2 font-medium">
                  <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: COLOR[c.id] }} />{c.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => {
              const cells = cols.map((c) => c.agents.find((a) => a.agent === row.agent));
              const top = Math.max(...cells.map((a) => a?.score ?? -1));
              return (
                <tr key={row.agent} className="align-top">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium">{row.label}</div>
                    <div className="text-[12px] text-ink-3">{row.task}</div>
                  </td>
                  {cells.map((a, i) => (
                    <td key={cols[i].id} className="py-2.5 pr-3">{a ? <Cell a={a} color={COLOR[cols[i].id]} top={a.score !== null && a.score === top && top > 0} /> : "—"}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Cell({ a, color, top }: { a: AgentResult; color: string; top: boolean }) {
  return (
    <div className="min-w-[110px]" title={a.detail}>
      <div className="flex items-baseline gap-1.5">
        <span className={cn("text-base font-semibold tabular-nums", top && "text-ok")}>{a.score === null ? "—" : pct(a.score)}</span>
        {a.failures > 0 && <Badge tone="warn">{a.failures} failed</Badge>}
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-panel-2">
        <div className="h-1.5 rounded-full" style={{ width: `${Math.round((a.score ?? 0) * 100)}%`, background: color }} />
      </div>
      <div className="mt-1 text-[11px] tabular-nums text-ink-3">{usd(a.costUsd)} · {sec(a.seconds)}{a.calls ? ` · ${a.calls} calls` : ""}</div>
      <div className="mt-0.5 line-clamp-2 text-[11px] text-ink-3">{a.detail}</div>
    </div>
  );
}

/* ───────────────────────── Leaderboard ───────────────────────── */

type MetricKey = "extraction" | "agents" | "scan" | "cost" | "time";
const METRICS: { key: MetricKey; label: string; lowerIsBetter?: boolean; pick: (o: NonNullable<ContenderResult["overall"]>) => number | undefined; fmt: (x: number) => string; note: string }[] = [
  { key: "extraction", label: "Extraction", pick: (o) => o.extraction, fmt: pct, note: "Share of hand-labelled passport values found in the supplier PDFs, with a verified quote." },
  { key: "agents", label: "Agent score", pick: (o) => o.agentScore, fmt: pct, note: "Mean score across the agent tasks (intake, reading, judging, chasing, matching)." },
  { key: "scan", label: "Scanned pages", pick: (o) => o.scanExtraction, fmt: pct, note: "Same pages with the text layer removed: the model must read the image." },
  { key: "cost", label: "Cost", lowerIsBetter: true, pick: (o) => o.costPerPassport, fmt: usd, note: "Measured API spend for one 3-document passport. Shorter bar is better." },
  { key: "time", label: "Time", lowerIsBetter: true, pick: (o) => o.secondsPerPassport, fmt: sec, note: "Wall-clock seconds for one 3-document passport. Shorter bar is better." },
];

function Leaderboard({ results, configured }: { results: BenchmarkResults; configured: Configured[] }) {
  const [key, setKey] = useState<MetricKey>("extraction");
  const metric = METRICS.find((m) => m.key === key)!;
  const rows = results.contenders
    .filter((c) => c.overall && metric.pick(c.overall) !== undefined)
    .filter((c) => !(metric.lowerIsBetter && c.id === "rules")) // free and instant, but finds nothing new
    .map((c) => ({ c, v: metric.pick(c.overall!)! }))
    .sort((a, b) => (metric.lowerIsBetter ? a.v - b.v : b.v - a.v));
  const max = Math.max(...rows.map((r) => r.v), 1e-9);
  const leader = rows[0]?.v ?? 0;
  const scale = metric.lowerIsBetter ? max : Math.max(1, max); // percentages run 0..100%
  const rank = (v: number) => 1 + rows.filter((r) => (metric.lowerIsBetter ? r.v < v - 1e-9 : r.v > v + 1e-9)).length;
  const gap = (v: number) => {
    if (Math.abs(v - leader) < 1e-9) return "leader";
    if (metric.key === "cost" || metric.key === "time") return `${(v / leader).toFixed(1)}× the leader`;
    return `−${Math.round((leader - v) * 100)} pts`;
  };
  const primary = (c: ContenderResult) => {
    const cfg = configured.find((x) => x.id === c.id);
    const m = modelRoles(c.models ? (c.models as Record<string, string>) : cfg ? configuredModels(cfg) : null)[0];
    return m ? m.name : "no model";
  };

  return (
    <Card title="Leaderboard">
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Rank by">
        {METRICS.map((m) => (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={m.key === key}
            onClick={() => setKey(m.key)}
            className={cn("rounded-full border px-3 py-1 text-[13px] transition", m.key === key ? "border-ink bg-ink text-panel" : "border-line text-ink-2 hover:bg-panel-2")}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="mb-4 text-[12px] text-ink-3">{metric.note}</p>
      <ol className="space-y-2.5">
        {rows.map(({ c, v }) => {
          const r = rank(v);
          const first = r === 1;
          return (
            <li key={c.id} className="grid grid-cols-[1.75rem_minmax(0,1fr)_4.5rem] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[1.75rem_minmax(0,13rem)_minmax(0,1fr)_4.5rem]">
              <span className={cn("grid size-7 place-items-center rounded-full text-[13px] font-semibold tabular-nums", first ? "bg-ok text-panel" : "bg-panel-2 text-ink-2")}>{r}</span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 truncate text-sm font-medium">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: COLOR[c.id] }} />
                  {c.label}
                </div>
                <div className="truncate text-[11px] text-ink-3">{primary(c)}</div>
              </div>
              <div className="relative col-span-3 row-start-2 h-6 min-w-0 overflow-hidden rounded-md bg-panel-2 sm:col-span-1 sm:col-start-3 sm:row-start-1">
                  <div
                    className="absolute inset-y-0 left-0 rounded-md transition-[width] duration-700 ease-out"
                    style={{ width: `${Math.max(2, (v / scale) * 100)}%`, background: COLOR[c.id], opacity: first ? 1 : 0.7 }}
                  />
                {!metric.lowerIsBetter && [0.25, 0.5, 0.75].map((t) => <span key={t} className="absolute inset-y-0 w-px bg-line" style={{ left: `${t * 100}%` }} />)}
              </div>
              <div className="col-start-3 row-start-1 text-right sm:col-start-4">
                <div className="text-sm font-semibold tabular-nums">{metric.fmt(v)}</div>
                <div className={cn("text-[10.5px] tabular-nums", first ? "text-ok" : "text-ink-3")}>{gap(v)}</div>
              </div>
            </li>
          );
        })}
      </ol>
      <ValueStrip results={results} />
    </Card>
  );
}

/** One line per contender: accuracy and price side by side, the trade-off in plain numbers. */
function ValueStrip({ results }: { results: BenchmarkResults }) {
  const llm = results.contenders.filter((c) => c.overall && c.id !== "rules" && c.overall.costPerPassport > 0);
  if (llm.length < 2) return null;
  const cheapest = Math.min(...llm.map((c) => c.overall!.costPerPassport));
  return (
    <div className="mt-5 border-t border-line pt-3">
      <p className="mb-2 text-[11px] uppercase tracking-wide text-ink-3">Accuracy for the money</p>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {[...llm].sort((a, b) => a.overall!.costPerPassport - b.overall!.costPerPassport).map((c) => (
          <div key={c.id} className="rounded-lg border border-line px-3 py-2">
            <div className="flex items-center gap-1.5 text-[13px] font-medium"><span className="size-2 rounded-full" style={{ background: COLOR[c.id] }} />{c.label}</div>
            <div className="mt-0.5 text-[12px] tabular-nums text-ink-2">
              {pct(c.overall!.extraction)} at {usd(c.overall!.costPerPassport)}
              <span className="text-ink-3"> · {c.overall!.costPerPassport / cheapest < 1.05 ? "cheapest" : `${(c.overall!.costPerPassport / cheapest).toFixed(1)}× cost`}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────── Run + history ───────────────────────── */

function RunPanel({ data, running, onStarted }: { data: Data; running: BenchmarkRunRow | null; onStarted: () => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await postJson("/api/benchmarks", { token, suite: "quick" });
      onStarted();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title="Run">
        {running ? (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm"><Spinner className="text-accent" /> {running.suite} benchmark running since {new Date(running.started_at).toLocaleTimeString()}</p>
            <ul className="space-y-1">
              {Object.entries(running.progress ?? {}).map(([k, v]) => (
                <li key={k} className="flex items-center gap-2 text-[13px]"><span className="size-2 rounded-full" style={{ background: COLOR[k as ContenderId] }} /><span className="w-36 shrink-0 text-ink-2">{data.contenders.find((c) => c.id === k)?.label ?? k}</span><span className="text-ink-3">{v}</span></li>
              ))}
            </ul>
          </div>
        ) : data.canRun ? (
          <div className="space-y-2">
            <p className="text-sm text-ink-2">Quick suite: 2 PDFs (Greenway SDS + Prophete DoC) and all agent tasks, every configured provider in parallel. About a minute; uses real API credit.</p>
            <div className="flex gap-2">
              <Input type="text" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Benchmark token" autoComplete="off" />
              <Button onClick={start} busy={busy} disabled={!token}>Run quick benchmark</Button>
            </div>
            {data.demoToken && (
              <p className="flex flex-wrap items-center gap-1.5 rounded-md bg-panel-2 px-2.5 py-1.5 text-[12px] text-ink-2">
                Demo token: <code className="rounded bg-panel px-1.5 py-0.5 font-mono text-ink">{data.demoToken}</code>
                <button type="button" onClick={() => setToken(data.demoToken!)} className="font-medium text-accent hover:underline">Use it</button>
                <span className="text-ink-3">· one run at a time, 10 min cooldown</span>
              </p>
            )}
            {msg && <p className="text-sm text-bad">{msg}</p>}
          </div>
        ) : (
          <p className="text-sm text-ink-3">Read-only here. Full runs: <code>npm run bench</code>.</p>
        )}
      </Card>
      <Card title="History">
        {!data.runs.length ? (
          <p className="text-sm text-ink-3">No runs yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.runs.map((r) => {
              const res = r.results as BenchmarkResults | null;
              const top = res?.contenders.filter((c) => c.overall).sort((a, b) => b.overall!.extraction - a.overall!.extraction)[0];
              return (
                <li key={r.id} className="flex items-center gap-2 py-1.5 text-sm">
                  <span className="w-36 shrink-0 text-ink-2">{new Date(r.started_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>
                  <Badge>{r.suite}</Badge>
                  <Badge tone={r.status === "done" ? "ok" : r.status === "error" ? "bad" : "warn"}>{r.status}</Badge>
                  <span className="min-w-0 truncate text-[12px] text-ink-3" title={r.error ?? undefined}>{top ? `best: ${top.label} ${pct(top.overall!.extraction)}` : r.error ?? ""}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
