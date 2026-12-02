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
type Data = { runs: BenchmarkRunRow[]; contenders: Configured[]; canRun: boolean };

const COLOR: Record<ContenderId, string> = { rules: "var(--c-rules)", nebius: "var(--c-nebius)", nebius_vl: "var(--c-nebius-vl)", anthropic: "var(--c-anthropic)", openai: "var(--c-openai)" };
const KEY: Record<ContenderId, string> = { rules: "", nebius: "NEBIUS_API_KEY", nebius_vl: "NEBIUS_API_KEY", anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const usd = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(3)}`);
const sec = (x: number) => (x < 10 ? `${x.toFixed(1)} s` : `${Math.round(x)} s`);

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
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <AgentMatrix results={results} />
              <CostAccuracy results={results} />
            </div>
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
            <p className="mt-0.5 truncate font-mono text-[11px] text-ink-3" title={cfg.models ? Object.entries(cfg.models).map(([k, m]) => `${k}: ${m.id}`).join("\n") : undefined}>
              {cfg.models ? [...new Set(Object.values(cfg.models).map((m) => m.id))].slice(0, 2).join(" · ") : "deterministic extractors + rules"}
            </p>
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

/* ───────────────────────── Cost vs accuracy ───────────────────────── */

function CostAccuracy({ results }: { results: BenchmarkResults }) {
  const pts = results.contenders.filter((c) => c.overall).map((c) => ({ id: c.id, label: c.label, x: c.overall!.costPerPassport, y: c.overall!.extraction }));
  const W = 320;
  const H = 220;
  const pad = { l: 40, r: 16, t: 14, b: 34 };
  const maxX = Math.max(...pts.map((p) => p.x), 0.01) * 1.15;
  const minY = Math.max(0, Math.floor((Math.min(...pts.map((p) => p.y)) - 0.1) * 10) / 10);
  const sx = (x: number) => pad.l + (x / maxX) * (W - pad.l - pad.r);
  const sy = (y: number) => H - pad.b - ((y - minY) / (1 - minY)) * (H - pad.t - pad.b);
  const yTicks = [minY, (minY + 1) / 2, 1];
  return (
    <Card title="Cost vs accuracy">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Cost per passport against extraction accuracy for each contender">
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} stroke="var(--line)" />
            <text x={pad.l - 6} y={sy(t) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)">{pct(t)}</text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke="var(--ink-3)" />
        <text x={pad.l} y={H - 10} fontSize="10" fill="var(--ink-3)">$0</text>
        <text x={W - pad.r} y={H - 10} textAnchor="end" fontSize="10" fill="var(--ink-3)">{usd(maxX)} per passport</text>
        {labelled(pts.map((p) => ({ ...p, cx: sx(p.x), cy: sy(p.y) })), W).map((p) => (
          <g key={p.id}>
            <circle cx={p.cx} cy={p.cy} r={6} fill={COLOR[p.id]} />
            <text x={p.lx} y={p.ly} textAnchor={p.anchor} fontSize="11" fill="var(--ink)">{p.label}</text>
          </g>
        ))}
      </svg>
      <p className="mt-2 text-[12px] text-ink-3">Up and to the left is better: more values found for less money.</p>
    </Card>
  );
}

/** Place point labels so close points don't print on top of each other. */
function labelled<P extends { cx: number; cy: number }>(pts: P[], W: number) {
  const placed: { x: number; y: number }[] = [];
  return [...pts]
    .sort((a, b) => a.cy - b.cy || a.cx - b.cx)
    .map((p) => {
      const anchor: "start" | "end" = p.cx > W - 90 ? "end" : "start";
      const lx = p.cx + (anchor === "end" ? -9 : 9);
      let ly = p.cy + 4;
      while (placed.some((q) => Math.abs(q.x - lx) < 70 && Math.abs(q.y - ly) < 13)) ly += 13;
      placed.push({ x: lx, y: ly });
      return { ...p, lx, ly, anchor };
    });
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
                <li key={k} className="flex items-center gap-2 text-[13px]"><span className="size-2 rounded-full" style={{ background: COLOR[k as ContenderId] }} /><span className="w-20 text-ink-2">{k}</span><span className="text-ink-3">{v}</span></li>
              ))}
            </ul>
          </div>
        ) : data.canRun ? (
          <div className="space-y-2">
            <p className="text-sm text-ink-2">Quick suite: 2 PDFs (Greenway SDS + Prophete DoC) and all agent tasks, every configured provider in parallel. About a minute; uses real API credit.</p>
            <div className="flex gap-2">
              <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Benchmark token" autoComplete="off" />
              <Button onClick={start} busy={busy} disabled={!token}>Run quick benchmark</Button>
            </div>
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
