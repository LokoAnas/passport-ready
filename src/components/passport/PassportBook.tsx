"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePoll } from "../api";
import "./passport.css";

type Field = { id: string; row: number; name: string; category: string; status: string; display: string | null; provenance: string | null; owner: string | null; access: string };
export type Showcase = {
  passport: null | {
    id: string;
    name: string;
    operator: string | null;
    supplier: string | null;
    supplierModel: string | null;
    battery: { uid: string; serial: string; productionDate: string | null; batch: string | null } | null;
    batteries: number;
    qrUrl: string;
    qrSvg: string;
    fields: Field[];
    flags: { rule: string; severity: string; title: string; source: string }[];
    documents: { title: string; type: string | null; tier: string; pages: number | null }[];
    steps: { agent: string; label: string; detail: string | null; at: string | null }[];
    summary: { applicable: number; filled: number; flagged: number; gaps: number; fromNetwork: number; deferred: number; awaitingBms: number; perBattery: number };
    costUsd: number;
    models: string[];
    issuedAt: string;
  };
};
type P = NonNullable<Showcase["passport"]>;

// ── Small building blocks ─────────────────────────────────────────────────────────
const get = (p: P, id: string) => p.fields.find((f) => f.id === id);

function F({ p, id, label, long }: { p: P; id: string; label?: string; long?: boolean }) {
  const f = get(p, id);
  const missing = !f?.display || (f.status !== "filled" && f.status !== "flagged");
  const text = missing ? (f?.status === "per_battery" ? "per battery" : f?.status === "awaiting_bms" ? "awaiting BMS feed" : f?.status === "deferred" ? "not yet required" : "requested from supplier") : f!.display!;
  return (
    <div className="pb-field">
      <span className="pb-label">
        {f ? `${f.row}. ` : ""}
        {label ?? f?.name ?? id}
        {f?.provenance === "network" && <span style={{ color: "var(--pb-blue)" }}> · network</span>}
      </span>
      <span className={`pb-value${long ? " is-long" : ""}${missing ? " is-missing" : ""}`} title={f?.display ?? undefined}>
        {text}
      </span>
    </div>
  );
}

function Page({ title, sub, no, children, label = "Battery passport · Batteriepass · 电池护照" }: { title?: string; sub?: string; no?: number; children: ReactNode; label?: string }) {
  return (
    <div className="pb-page" style={{ height: "100%" }}>
      <div className="pb-head">
        <span>{label}</span>
        {no !== undefined && <span>{String(no).padStart(2, "0")}</span>}
      </div>
      {title && (
        <div>
          <div className="pb-title">{title}</div>
          {sub && <div className="pb-sub">{sub}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

function Emblem({ size = "13cqw" }: { size?: string }) {
  // Battery cell inside a ring of twelve bolts: a PassReady mark, deliberately not an official emblem.
  return (
    <svg viewBox="0 0 120 120" style={{ width: size, height: size }} aria-hidden>
      <defs>
        <linearGradient id="pb-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f1dc98" />
          <stop offset="0.5" stopColor="#d4b25e" />
          <stop offset="1" stopColor="#a9883a" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#pb-gold)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="60" cy="60" r="52" />
        <circle cx="60" cy="60" r="45" strokeWidth="1" />
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
          const x = 60 + Math.cos(a) * 48.5;
          const y = 60 + Math.sin(a) * 48.5;
          return <path key={i} d={`M${x - 1.6} ${y - 2.6} l2.4 0 -1.6 2.6 2.4 0`} strokeWidth="1.3" />;
        })}
        <rect x="42" y="34" width="36" height="58" rx="5" />
        <rect x="53" y="28" width="14" height="6" rx="1.5" />
        <path d="M63 46 L52 64 h10 l-5 16 L70 60 h-10 z" fill="url(#pb-gold)" stroke="none" />
      </g>
    </svg>
  );
}

function ChipMark() {
  return (
    <svg viewBox="0 0 60 36" style={{ width: "6cqw" }} aria-hidden>
      <g fill="none" stroke="url(#pb-gold)" strokeWidth="2.2">
        <rect x="2" y="2" width="56" height="32" rx="4" />
        <circle cx="30" cy="18" r="8" />
        <path d="M2 18 h20 M38 18 h20" />
      </g>
    </svg>
  );
}

function BatteryArt() {
  return (
    <svg viewBox="0 0 100 130" style={{ width: "72%" }} aria-hidden>
      <rect x="18" y="14" width="64" height="108" rx="9" fill="#1b2436" opacity="0.9" />
      <rect x="38" y="6" width="24" height="10" rx="2" fill="#1b2436" opacity="0.9" />
      <rect x="25" y="24" width="50" height="40" rx="3" fill="#f6f1e3" opacity="0.9" />
      <path d="M53 30 L42 46 h9 l-4 13 L60 42 h-9 z" fill="#2f6b3a" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x="25" y={72 + i * 11} width="50" height="6" rx="2" fill="#f6f1e3" opacity={0.25 + i * 0.12} />
      ))}
    </svg>
  );
}

/** Machine-readable zone, passport style: two 44-character lines from real passport values. */
function mrz(p: P): string {
  const clean = (s: string | null | undefined) => (s ?? "").toUpperCase().normalize("NFKD").replace(/[^A-Z0-9]+/g, "<").replace(/^<+|<+$/g, "");
  const pad = (s: string) => (s + "<".repeat(44)).slice(0, 44);
  const v = (id: string) => clean(get(p, id)?.status === "filled" || get(p, id)?.status === "flagged" ? get(p, id)?.display : "");
  const date = (p.battery?.productionDate ?? p.issuedAt).slice(2, 7).replace("-", "");
  const l1 = pad(`BP<LMT<${clean(p.supplierModel ?? v("battery_model")).slice(0, 14)}<<${clean(p.name).slice(0, 22)}`);
  const l2 = pad(`${clean(p.battery?.uid ?? p.id.slice(0, 10))}<${v("battery_chemistry").slice(0, 4)}<${v("nominal_voltage").replace(/<V$/, "V")}<${v("rated_capacity")}<<${date}`);
  return `${l1}\n${l2}`;
}

const INK = ["var(--pb-blue)", "var(--pb-red)", "var(--pb-green)", "var(--pb-violet)"];
const AGENT_LABEL: Record<string, string> = { render: "Render", intake: "Intake", reader: "Reader", resolver: "Resolver", curator: "Curator", mapper: "Mapper", validator: "Validator", gaps: "Gap analyst", chase: "Chase writer", scout: "Scout" };

// ── The pages ─────────────────────────────────────────────────────────────────────
function buildPages(p: P): { front: ReactNode; back: ReactNode }[] {
  const issued = new Date(p.issuedAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  const agents = [...new Map(p.steps.filter((s) => AGENT_LABEL[s.agent]).map((s) => [s.agent, s])).values()];
  const gaps = p.fields.filter((f) => f.status === "gap");
  const byOwner = Object.entries(gaps.reduce<Record<string, Field[]>>((a, f) => ((a[f.owner ?? "supplier"] ??= []).push(f), a), {}));
  const reviewed = (id: string) => get(p, id)?.status === "flagged";

  const cover = (
    <div className="pb-cover">
      <div>
        <div className="pb-foil pb-cover-meta">PassReady</div>
      </div>
      <div style={{ display: "grid", justifyItems: "center", gap: "2.4cqw" }}>
        <div className="pb-foil pb-cover-title">BATTERY<br />PASSPORT</div>
        <Emblem />
        <div className="pb-foil pb-cover-langs">BATTERIEPASS · 电池护照</div>
      </div>
      <div style={{ display: "grid", justifyItems: "center", gap: "1.2cqw" }}>
        <ChipMark />
        <div className="pb-foil pb-cover-meta">LMT battery · Regulation (EU) 2023/1542</div>
      </div>
    </div>
  );

  const insideCover = (
    <Page title="Issued by nine agents" sub="Assembled from supplier documents; every value keeps its source page." label="PassReady · demo passport">
      <div className="pb-grid2">
        <F p={p} id="responsible_operator" label="Economic operator" />
        <div className="pb-field"><span className="pb-label">Date of issue</span><span className="pb-value">{issued}</span></div>
        <div className="pb-field"><span className="pb-label">Passport no.</span><span className="pb-value" style={{ fontFamily: "var(--font-geist-mono)" }}>{p.battery?.uid ?? p.id.slice(0, 13).toUpperCase()}</span></div>
        <div className="pb-field"><span className="pb-label">Supplier</span><span className="pb-value">{p.supplier ?? "—"}</span></div>
      </div>
      <div className="pb-field">
        <span className="pb-label">Documents read</span>
        <div style={{ display: "grid", gap: "0.5cqw", marginTop: "0.3cqw" }}>
          {p.documents.slice(0, 5).map((d) => (
            <div key={d.title} style={{ display: "flex", justifyContent: "space-between", gap: "1cqw", fontSize: "1.05cqw" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.title}</span>
              <span className={`pb-chip${d.tier === "network" ? " is-net" : ""}`}>{d.type ?? "doc"}{d.pages ? ` · ${d.pages} p.` : ""}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="pb-grid2">
        <div className="pb-field"><span className="pb-label">Read by</span><span className="pb-value is-long">{p.models.length ? p.models.join(", ").replace(/nvidia\//g, "") : "rules only"}</span></div>
        <div className="pb-field">
          <span className="pb-label">AI cost of this passport</span>
          <span className="pb-value">{p.costUsd >= 0.001 ? `$${p.costUsd.toFixed(3)}` : "$0 · documents already read"}</span>
        </div>
      </div>
      <p style={{ marginTop: "auto", fontSize: "0.95cqw", color: "var(--pb-ink-3)" }}>
        Demonstration passport. Not registered with the EU battery registry; the economic operator stays the legal signer.
      </p>
    </Page>
  );

  const dataPage = (
    <Page no={1} label="Battery passport · data page">
      <div style={{ display: "grid", gridTemplateColumns: "28% 1fr", gap: "1.6cqw" }}>
        <div style={{ display: "grid", gap: "1cqw", alignContent: "start" }}>
          <div className="pb-photo"><BatteryArt /></div>
          <div className="pb-qr" title={p.qrUrl} dangerouslySetInnerHTML={{ __html: p.qrSvg }} />
          <div style={{ fontSize: "0.82cqw", color: "var(--pb-ink-3)", textAlign: "center" }}>Scan for the public passport</div>
        </div>
        <div style={{ display: "grid", gap: "0.95cqw", alignContent: "start" }}>
          <div className="pb-grid2">
            <F p={p} id="battery_category" label="Type" />
            <div className="pb-field"><span className="pb-label">Code</span><span className="pb-value">{p.supplierModel ?? "—"}</span></div>
          </div>
          <F p={p} id="battery_model" label="Model" />
          <F p={p} id="manufacturer_identification" label="Manufacturer (passport holder)" />
          <F p={p} id="manufacturing_place" label="Place of manufacture" long />
          <div className="pb-grid2">
            <F p={p} id="battery_chemistry" label="Chemistry" />
            <F p={p} id="nominal_voltage" label="Nominal voltage" />
            <F p={p} id="rated_capacity" label="Rated capacity" />
            <F p={p} id="battery_mass" label="Mass" />
            <div className="pb-field"><span className="pb-label">Serial · batch</span><span className="pb-value">{p.battery ? `${p.battery.serial} · ${p.battery.batch ?? "—"}` : "per battery"}</span></div>
            <div className="pb-field"><span className="pb-label">Date of manufacture</span><span className="pb-value">{p.battery?.productionDate?.slice(0, 7) ?? "per battery"}</span></div>
          </div>
          <F p={p} id="battery_status" label="Status" />
        </div>
      </div>
      <div className="pb-mrz">{mrz(p)}</div>
    </Page>
  );

  const materials = (
    <Page no={2} title="Materials" sub="What the pack is made of, as the supplier documents state it.">
      <F p={p} id="battery_chemistry" />
      <F p={p} id="critical_raw_materials" long />
      <F p={p} id="hazardous_substances" long />
      <F p={p} id="detailed_composition" long />
      {reviewed("hazardous_substances") && <div className="pb-review">UNDER REVIEW</div>}
      <div className="pb-pageno">· 2 ·</div>
    </Page>
  );

  const performance = (
    <Page no={3} title="Performance & safety" sub="Ratings from the pack documents; per-unit values come from the BMS.">
      <div className="pb-grid2">
        <F p={p} id="nominal_voltage" />
        <F p={p} id="rated_capacity" />
        <F p={p} id="minimum_voltage" />
        <F p={p} id="maximum_voltage" />
        <F p={p} id="expected_lifetime_cycles" label="Expected lifetime" />
        <F p={p} id="temperature_range_idle" />
      </div>
      <F p={p} id="extinguishing_agent" />
      <F p={p} id="remaining_capacity" label="State of health" />
      <div className="pb-pageno">· 3 ·</div>
    </Page>
  );

  const endOfLife = (
    <Page no={4} title="End of life" sub="Collection, safety and dismantling.">
      <F p={p} id="waste_battery_information" long />
      <F p={p} id="safety_measures" long />
      <F p={p} id="separate_collection_symbol" />
      <F p={p} id="dismantling_information" />
      {reviewed("waste_battery_information") && <div className="pb-review" style={{ top: "26%" }}>UNSAFE ADVICE</div>}
      <div className="pb-pageno">· 4 ·</div>
    </Page>
  );

  const compliance = (
    <Page no={5} title="Compliance" sub="Checked by rules and an evidence-bound reviewer.">
      <F p={p} id="eu_declaration_of_conformity" long />
      <div className="pb-field">
        <span className="pb-label">Open findings ({p.flags.length})</span>
        <div style={{ display: "grid", gap: "0.45cqw", marginTop: "0.3cqw" }}>
          {p.flags.slice(0, 6).map((f, i) => (
            <div key={`${f.rule}-${i}`} style={{ display: "flex", gap: "0.8cqw", alignItems: "baseline", fontSize: "1.05cqw" }}>
              <span className={`pb-chip${f.severity === "critical" || f.severity === "error" ? " is-warn" : ""}`}>{f.severity}</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.title}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="pb-grid2" style={{ marginTop: "auto" }}>
        <div className="pb-field"><span className="pb-label">Fields filled</span><span className="pb-value">{p.summary.filled + p.summary.flagged} of {p.summary.applicable}</span></div>
        <div className="pb-field"><span className="pb-label">From supplier network</span><span className="pb-value">{p.summary.fromNetwork}</span></div>
      </div>
      <div className="pb-pageno">· 5 ·</div>
    </Page>
  );

  const visas = (
    <Page no={6} title="Visas" sub="Each agent stamps what it did for this passport.">
      <div className="pb-stamps">
        {agents.slice(0, 9).map((s, i) => (
          <div key={s.agent} className={`pb-stamp${i % 3 === 1 ? " is-round" : ""}`} style={{ color: INK[i % INK.length], transform: `rotate(${((i * 37) % 17) - 8}deg)` }} title={s.detail ?? s.label}>
            <b>{AGENT_LABEL[s.agent]}</b>
            <small>{(s.detail ?? s.label).slice(0, i % 3 === 1 ? 34 : 52)}</small>
            <small>{s.at ? new Date(s.at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) : ""}</small>
          </div>
        ))}
      </div>
      <div className="pb-pageno">· 6 ·</div>
    </Page>
  );

  const openItems = (
    <Page no={7} title="Open items" sub={`${gaps.length} fields still owed; the supplier request is drafted in EN · 中文 · DE.`}>
      {byOwner.map(([owner, list]) => (
        <div key={owner} className="pb-field">
          <span className="pb-label">{owner} · {list.length}</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4cqw", marginTop: "0.3cqw" }}>
            {list.slice(0, 9).map((f) => <span key={f.id} className="pb-chip">{f.name.length > 32 ? `${f.name.slice(0, 31)}…` : f.name}</span>)}
            {list.length > 9 && <span className="pb-chip">+{list.length - 9}</span>}
          </div>
        </div>
      ))}
      <div className="pb-grid2" style={{ marginTop: "auto" }}>
        <div className="pb-field"><span className="pb-label">Awaiting BMS feed</span><span className="pb-value">{p.summary.awaitingBms} fields</span></div>
        <div className="pb-field"><span className="pb-label">Deferred by the Commission</span><span className="pb-value">{p.summary.deferred} fields</span></div>
      </div>
      <div className="pb-pageno">· 7 ·</div>
    </Page>
  );

  const endPaperLeft = (
    <Page no={8} title="Notes" label="PassReady">
      <p className="pb-sub">Values are shown exactly as the supplier documents state them. Anything the documents do not prove stays empty and goes into the supplier request: a gap, never a guess.</p>
      <p className="pb-sub">Fields marked “network” were pre-filled from public documents another brand already processed for the same pack.</p>
      <div className="pb-pageno">· 8 ·</div>
    </Page>
  );

  const verify = (
    <Page no={9} title="Verify this passport" sub="Public fields are open to anyone; the rest only to persons with a legitimate interest and to authorities.">
      <div style={{ width: "46%", margin: "1cqw auto 0" }}>
        <div className="pb-qr" dangerouslySetInnerHTML={{ __html: p.qrSvg }} />
      </div>
      <div style={{ textAlign: "center", fontFamily: "var(--font-geist-mono)", fontSize: "0.95cqw", color: "var(--pb-ink-2)", overflowWrap: "anywhere" }}>{p.qrUrl}</div>
      <div className="pb-pageno">· 9 ·</div>
    </Page>
  );

  const backCover = (
    <div className="pb-cover" style={{ justifyContent: "center", gap: "2cqw" }}>
      <Emblem size="8cqw" />
      <div className="pb-foil pb-cover-meta">Supplier PDFs in · battery passport out</div>
    </div>
  );

  return [
    { front: cover, back: insideCover },
    { front: dataPage, back: materials },
    { front: performance, back: endOfLife },
    { front: compliance, back: visas },
    { front: openItems, back: endPaperLeft },
    { front: verify, back: backCover },
  ];
}

// ── The book ──────────────────────────────────────────────────────────────────────
/** `compact`: fits any column width (small text, the hero preview). `keyboard`: ← → turn pages. */
export function PassportBook({ compact = false, keyboard = true, showcase }: { compact?: boolean; keyboard?: boolean; showcase?: Showcase | null } = {}) {
  const polled = usePoll<Showcase>(showcase === undefined ? "/api/showcase" : null, { slowMs: null }).data;
  const data = showcase === undefined ? polled : showcase;
  const p = data?.passport ?? null;
  const leaves = useMemo(() => (p ? buildPages(p) : []), [p]);
  const n = leaves.length;
  const [flipped, setFlipped] = useState(0); // leaves turned to the left
  const [moving, setMoving] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const go = useCallback(
    (dir: 1 | -1) => {
      lastDir.current = dir;
      setFlipped((k) => {
        const next = Math.min(n, Math.max(0, k + dir));
        if (next !== k) {
          setMoving(dir === 1 ? k : next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setMoving(null), 900);
        }
        return next;
      });
    },
    [n],
  );

  // Narrow screens scroll the book sideways: bring the page that just turned into view.
  const wrapRef = useRef<HTMLDivElement>(null);
  const lastDir = useRef<1 | -1>(1);
  useEffect(() => {
    const w = wrapRef.current;
    if (!w || w.scrollWidth <= w.clientWidth + 4) return;
    const max = w.scrollWidth - w.clientWidth;
    const left = flipped === 0 || flipped === n ? max / 2 : lastDir.current === 1 ? max : 0;
    w.scrollTo({ left, behavior: "smooth" });
  }, [flipped, n]);

  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (!n || (e.target as HTMLElement)?.closest?.("input,textarea,select")) return;
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, n, keyboard]);

  if (!data) return <div className="mx-auto aspect-[1.42/1] w-full max-w-[900px] animate-pulse rounded-2xl bg-panel-2" />;
  if (!p) return null;

  // Closed (front or back): centre the single cover. Open: the spread fills the stage.
  const shift = flipped === 0 ? "-25%" : flipped === n ? "25%" : "0%";
  const spread = flipped === 1 ? "the inside cover and data page" : `pages ${flipped * 2 - 2}–${flipped * 2 - 1}`;

  return (
    <div>
    <div className={`pb-wrap${compact ? " pb-compact" : ""}`} ref={wrapRef}>
      <div className={`pb-book${flipped === 0 ? " is-closed" : flipped === n ? " is-back" : ""}`}>
        {flipped === 0 && (
          <div className="pb-hint" aria-hidden>
            <span className="pb-hint-text">Click to open</span>
            <svg viewBox="0 0 120 80" className="pb-hint-arrow" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 14c26-10 62-4 80 22 6 9 9 18 10 28" />
              <path d="m86 54 12 12 10-15" />
            </svg>
          </div>
        )}
        <div className="pb-stage" style={{ transform: `translateX(${shift})` }}>
          {leaves.map((leaf, i) => {
            const isFlipped = i < flipped;
            const z = moving === i ? 100 : isFlipped ? i + 1 : n - i;
            return (
              <div key={i} className={`pb-leaf${isFlipped ? " is-flipped" : ""}`} style={{ zIndex: z }} aria-hidden={!(i === flipped || i === flipped - 1)}>
                <div className="pb-face">{leaf.front}</div>
                <div className="pb-face is-back">{leaf.back}</div>
              </div>
            );
          })}
        </div>
        {/* Click zones: left half turns back, right half turns forward. */}
        {/* A closed book opens from anywhere on its cover (front or back). */}
        <button type="button" className="pb-zone" style={{ left: 0 }} onClick={() => go(flipped === 0 ? 1 : -1)} aria-label={flipped === 0 ? "Open the passport" : "Previous page"} />
        <button type="button" className="pb-zone" style={{ right: 0 }} onClick={() => go(flipped === n ? -1 : 1)} aria-label={flipped === 0 ? "Open the passport" : flipped === n ? "Open the passport from the back" : "Next page"} />
      </div>
    </div>
      <p className={`mt-2 text-center text-ink-3 ${compact ? "text-[11px]" : "text-[12px]"}`} aria-live="polite">
        {flipped === 0 ? "Click the cover to open the passport" : flipped === n ? "Click the left side to open it again" : `Showing ${spread} · click right to turn, left to go back (← → keys work too)`}
      </p>
    </div>
  );
}
