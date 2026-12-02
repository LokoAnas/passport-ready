"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import "./stack.css";

type Layer = {
  n: string;
  name: string;
  problem: string;
  answer: string;
  points: string[];
  agents: string[];
  stat?: { value: string; label: string };
};

/** Bottom to top: each layer answers one reason brands fail at battery passports today. */
const LAYERS: Layer[] = [
  {
    n: "01",
    name: "Rulebook",
    problem: "Brands don’t know which fields they need.",
    answer: "Regulation (EU) 2023/1542 and the Commission’s LMT data model, written as code. The passport starts as a checklist, not a blank page.",
    points: ["Every data point with unit, owner and access level", "Filtered to what applies to an LMT battery pack", "Items the Commission deferred are shown, never faked"],
    agents: [],
    stat: { value: "1", label: "source of truth for every field" },
  },
  {
    n: "02",
    name: "Reading",
    problem: "Even when they know, the data is buried in supplier PDFs.",
    answer: "Nemotron 3.5 Super VL reads text pages, scans and mixed pages. Each value keeps its document, page, quote and a box on the page.",
    points: ["SDS, UN 38.3 reports, datasheets, DoCs, in any layout", "Cell-level values never fill pack-level fields", "No quote on the page, no value"],
    agents: ["Intake", "Reader", "Resolver", "Mapper"],
    stat: { value: "72%", label: "of labelled values found, at about $0.10 per passport" },
  },
  {
    n: "03",
    name: "Checks",
    problem: "Supplier documents ship with errors.",
    answer: "Code checks the numbers and a judge model reviews the rest. Wrong or unsafe values are flagged before anyone publishes.",
    points: ["V × Ah ≈ Wh, CAS numbers, chemistry codes in code", "Unsafe disposal advice and contradictions flagged", "Every finding cites its page"],
    agents: ["Validator"],
    stat: { value: "2 / 2", label: "planted errors caught in the benchmark" },
  },
  {
    n: "04",
    name: "Chase",
    problem: "Some data simply isn’t there.",
    answer: "The gaps become one precise request to the supplier, in English, Chinese and German. The reply goes straight back into the reader.",
    points: ["Exact list of missing fields, units and typical source", "Facts and dates inserted by code, wording by the model", "Back-translated before it is sent"],
    agents: ["Gap Analyst", "Chase Writer"],
    stat: { value: "EN · 中文 · DE", label: "one email, three languages" },
  },
  {
    n: "05",
    name: "Network",
    problem: "Every brand chases the same supplier for the same pack.",
    answer: "PassReady sits between suppliers and brands. Public supplier documents are read once and reused, so the next brand buying that pack starts pre-filled.",
    points: ["Suppliers answer once, for every brand", "Private uploads never cross organisations", "Each new brand makes the network more complete"],
    agents: ["Scout", "Curator"],
    stat: { value: "5 s", label: "for the second brand’s pre-filled passport" },
  },
  {
    n: "06",
    name: "No paperwork",
    problem: "Compliance means spreadsheets, email threads and consultants.",
    answer: "Upload the PDFs, review what’s flagged, publish. A packing list turns one model passport into a QR code per battery.",
    points: ["One QR code and public page per serial number", "Access levels for the public, authorities and recyclers", "Status of every field visible at a glance"],
    agents: [],
    stat: { value: "Minutes", label: "instead of weeks of back-and-forth" },
  },
  {
    n: "07",
    name: "PassReady",
    problem: "The result:",
    answer: "A live EU battery passport that links every value to its evidence, ready before the 18 February 2027 deadline.",
    points: ["Nine agents, one deterministic pipeline", "Works on Nemotron, Claude or GPT, and on rules alone", "Evidence or nothing, at every layer"],
    agents: [],
  },
];

const GAP = 46; // px between plates at rest
const LIFT = 92; // extra space opened above the selected plate

export function SolutionStack() {
  const [active, setActive] = useState(LAYERS.length - 1);
  const [ready, setReady] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  // Plates arrive collapsed and fan out once the stack scrolls into view.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setReady(true);
        io.disconnect();
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const go = (i: number) => setActive(Math.max(0, Math.min(LAYERS.length - 1, i)));
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    go(active + step);
  };
  const layer = LAYERS[active];

  return (
    <section className="ss-wrap" aria-labelledby="ss-title">
      <div className="mb-6 text-center">
        <p className="text-sm font-medium text-accent">How it fits together</p>
        <h2 id="ss-title" className="text-2xl font-semibold tracking-tight">Seven layers, one passport</h2>
        <p className="mx-auto max-w-xl text-sm text-ink-2">Each layer answers one reason brands can’t produce battery passports today. Click a layer.</p>
      </div>

      <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]" onKeyDown={onKey}>
        <div ref={stageRef} className="ss-stage" data-ready={ready || undefined}>
          <div className="ss-scene">
            {LAYERS.map((l, i) => {
              const z = ready ? i * GAP + (i > active ? LIFT : 0) + (i === active ? 14 : 0) : i * 6;
              return (
                <button
                  key={l.n}
                  type="button"
                  className="ss-plate"
                  data-active={i === active || undefined}
                  data-top={i === LAYERS.length - 1 || undefined}
                  style={{ transform: `translateZ(${z}px)`, transitionDelay: ready ? "0ms" : `${i * 70}ms`, ["--i" as string]: i }}
                  onClick={() => go(i)}
                  aria-label={`${l.n} ${l.name}`}
                  aria-pressed={i === active}
                >
                  <span className="ss-face">
                    <span className="ss-num">{l.n}</span>
                    <span className="ss-name">{l.name}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Layers">
            {LAYERS.map((l, i) => (
              <button
                key={l.n}
                type="button"
                role="tab"
                aria-selected={i === active}
                onClick={() => go(i)}
                className={`rounded-full border px-2.5 py-1 text-[12px] tabular-nums transition ${i === active ? "border-ink bg-ink text-panel" : "border-line text-ink-2 hover:bg-panel-2"}`}
              >
                {l.n} <span className="hidden sm:inline">{l.name}</span>
              </button>
            ))}
          </div>

          <article key={layer.n} className="ss-card rounded-2xl border border-line bg-panel p-5 sm:p-6" role="tabpanel">
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-3xl font-semibold text-accent tabular-nums">{layer.n}</span>
              <h3 className="text-xl font-semibold tracking-tight">{layer.name}</h3>
            </div>
            <p className="mt-3 text-[15px] font-medium text-bad">{layer.problem}</p>
            <p className="mt-1.5 text-ink-2">{layer.answer}</p>
            <ul className="mt-4 space-y-1.5 text-sm">
              {layer.points.map((p) => (
                <li key={p} className="flex gap-2"><span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-accent" />{p}</li>
              ))}
            </ul>
            <div className="mt-5 flex flex-wrap items-end justify-between gap-4 border-t border-line pt-4">
              {layer.stat ? (
                <div>
                  <div className="text-2xl font-semibold tabular-nums">{layer.stat.value}</div>
                  <div className="text-[12px] text-ink-3">{layer.stat.label}</div>
                </div>
              ) : (
                <Link href="/demo" className="cta-pulse inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-panel transition hover:-translate-y-0.5">
                  <svg viewBox="0 0 20 20" className="size-3.5" fill="currentColor" aria-hidden><path d="M6 4.5v11l9-5.5z" /></svg>
                  See it run
                </Link>
              )}
              {layer.agents.length > 0 && (
                <div className="text-right">
                  <div className="mb-1 text-[11px] uppercase tracking-wide text-ink-3">Agents on this layer</div>
                  <div className="flex flex-wrap justify-end gap-1">
                    {layer.agents.map((a) => <span key={a} className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-medium text-accent">{a}</span>)}
                  </div>
                </div>
              )}
            </div>
          </article>

          <div className="mt-3 flex items-center justify-between text-[12px] text-ink-3">
            <button type="button" onClick={() => go(active - 1)} disabled={active === 0} className="rounded-md px-2 py-1 hover:bg-panel-2 disabled:opacity-40">↓ Layer below</button>
            <span className="tabular-nums">{active + 1} / {LAYERS.length}</span>
            <button type="button" onClick={() => go(active + 1)} disabled={active === LAYERS.length - 1} className="rounded-md px-2 py-1 hover:bg-panel-2 disabled:opacity-40">Layer above ↑</button>
          </div>
        </div>
      </div>
    </section>
  );
}
