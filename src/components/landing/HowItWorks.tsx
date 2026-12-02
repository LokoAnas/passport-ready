"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import "./how.css";

type Stop = { id: string; label: string; model?: string; icon: ReactNode; text: string };

const I = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);
const ICON = {
  docs: I(<><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /><path d="M4 6v15h11" opacity=".5" /></>),
  scout: I(<><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5M8 10.5h5M10.5 8v5" /></>),
  intake: I(<><path d="M3 13h5l1.5 3h5L16 13h5" /><path d="M5 13 7 5h10l2 8v6H5z" /></>),
  reader: I(<><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  resolver: I(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  mapper: I(<><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><path d="M17 14v6M14 17h6" /></>),
  validator: I(<><path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6z" /><path d="m8.8 12 2.2 2.2 4.4-4.4" /></>),
  gaps: I(<><rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3 3" /><path d="M10 9.5a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.2v.5M12 16v.1" /></>),
  chase: I(<><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /></>),
  curator: I(<><circle cx="12" cy="5" r="2.2" /><circle cx="5" cy="18" r="2.2" /><circle cx="19" cy="18" r="2.2" /><path d="M11 7 6 16M13 7l5 9M7.2 18h9.6" /></>),
  passport: I(<><rect x="5" y="3" width="14" height="18" rx="2" /><circle cx="12" cy="10" r="3" /><path d="M9 16h6" /><path d="M9 10h6M12 7c1 1 1 5 0 6M12 7c-1 1-1 5 0 6" opacity=".6" /></>),
};

const INPUT: Stop = { id: "input", label: "Supplier PDFs", icon: ICON.docs, text: "Drop in the SDS, UN 38.3 test report, datasheet and declaration of conformity: text, scanned or mixed pages." };
const OUTPUT: Stop = { id: "output", label: "Battery passport", icon: ICON.passport, text: "Every value linked to its page and quote, errors flagged, gaps owned, and one QR code per battery." };
const PHASES: { title: string; agents: Stop[] }[] = [
  {
    title: "Find & read",
    agents: [
      { id: "scout", label: "Scout", model: "Lightning + Tavily", icon: ICON.scout, text: "Finds a supplier's public compliance documents on the web (SDS, UN 38.3, DoC, datasheets)." },
      { id: "intake", label: "Intake", model: "Super VL", icon: ICON.intake, text: "Classifies each document and pulls out its identity: type, languages, supplier, model codes, cell or pack." },
      { id: "reader", label: "Reader", model: "Super VL", icon: ICON.reader, text: "Reads every page, text or image, into facts that each carry a verified quote and a box on the page." },
      { id: "resolver", label: "Resolver", model: "Super VL + rules", icon: ICON.resolver, text: "Links documents to the right supplier and pack model: exact code, then fingerprint, then a model proposal." },
    ],
  },
  {
    title: "Decide & check",
    agents: [
      { id: "mapper", label: "Mapper", model: "code + Super VL", icon: ICON.mapper, text: "Reconciles all candidate facts into one value per passport field, with provenance and precedence." },
      { id: "validator", label: "Validator", model: "rules + Super VL judge", icon: ICON.validator, text: "Flags wrong, outdated or unsafe statements: deterministic rules plus an evidence-bound judge." },
    ],
  },
  {
    title: "Close gaps & share",
    agents: [
      { id: "gaps", label: "Gap Analyst", model: "catalog + Super VL", icon: ICON.gaps, text: "Turns every missing or flagged field into an owned, actionable gap." },
      { id: "chase", label: "Chase Writer", model: "Super VL", icon: ICON.chase, text: "Drafts one precise supplier request in English, Chinese and German. The reply goes back to the Reader." },
      { id: "curator", label: "Curator", model: "rules + Super VL", icon: ICON.curator, text: "Shares public documents across the network, so the next brand buying the same pack starts pre-filled." },
    ],
  },
];
const ORDER: Stop[] = [INPUT, ...PHASES.flatMap((p) => p.agents), OUTPUT];
/** Index in ORDER of the stop just before each phase (its incoming connector lights after it). */
const PHASE_FROM = PHASES.map((_, i) => PHASES.slice(0, i).reduce((n, p) => n + p.agents.length, 0));

type NodeState = "active" | "done" | "idle";
function Node({ s, big, state, pinned, onPick }: { s: Stop; big?: boolean; state: NodeState; pinned: boolean; onPick: (id: string) => void }) {
  return (
    <button type="button" className="hw-node" data-state={state} data-big={big || undefined} onClick={() => onPick(s.id)} aria-pressed={pinned}>
      <span className="hw-icon">{s.icon}</span>
      <span className="min-w-0 text-left">
        <span className="block truncate text-[13px] font-semibold leading-tight">{s.label}</span>
        {s.model && <span className="block truncate text-[10.5px] text-ink-3">{s.model}</span>}
      </span>
    </button>
  );
}
function Connector({ on }: { on: boolean }) {
  return (
    <div className="hw-link" data-on={on || undefined} aria-hidden>
      <span />
    </div>
  );
}
const STEP_MS = 1300;

export function HowItWorks() {
  const [step, setStep] = useState(0);
  const [pinned, setPinned] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Loops while on screen and nothing is pinned; holds a beat on the finished passport.
  useEffect(() => {
    if (!visible || pinned) return;
    const t = setTimeout(() => setStep((s) => (s + 1) % (ORDER.length + 1)), step === ORDER.length - 1 ? STEP_MS * 2 : STEP_MS);
    return () => clearTimeout(t);
  }, [step, visible, pinned]);

  const activeId = pinned ?? ORDER[Math.min(step, ORDER.length - 1)].id;
  const idx = (id: string) => ORDER.findIndex((s) => s.id === id);
  const cur = idx(activeId);
  const shown = ORDER[cur];
  const state = (id: string) => (id === activeId ? "active" : !pinned && step < ORDER.length && idx(id) < cur ? "done" : "idle");
  const pick = (id: string) => setPinned((p) => (p === id ? null : id));
  const flowing = (from: number) => !pinned && cur > from; // connector after stop `from` has carried the data

  const node = (s: Stop, big?: boolean) => <Node key={s.id} s={s} big={big} state={state(s.id)} pinned={pinned === s.id} onPick={pick} />;

  return (
    <div ref={ref} className="hw">
      <div className="hw-flow">
        <div className="hw-end">
          {node(INPUT, true)}
          <div className="hw-docs" aria-hidden>
            {["SDS", "UN 38.3", "DoC", "Datasheet"].map((d) => <span key={d}>{d}</span>)}
          </div>
        </div>
        {PHASES.map((p, i) => {
          return (
            <div key={p.title} className="contents">
              <Connector on={flowing(PHASE_FROM[i])} />
              <div className="hw-phase">
                <div className="hw-phase-title">{p.title}</div>
                <div className="hw-phase-body">
                  {p.agents.map((a) => node(a))}
                </div>
                {p.agents.some((a) => a.id === "chase") && (
                  <div className="hw-loops">
                    <span>↻ supplier reply → Reader</span>
                    <span>↻ next brand starts pre-filled</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <Connector on={flowing(ORDER.length - 2)} />
        <div className="hw-end">
          {node(OUTPUT, true)}
          <div className="hw-qr" data-on={activeId === "output" || undefined} aria-hidden>
            {Array.from({ length: 25 }, (_, i) => <span key={i} style={{ opacity: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 3, 11, 17].includes(i) ? 1 : 0.15 }} />)}
          </div>
        </div>
      </div>

      <div className="hw-caption" aria-live="polite">
        <span className="hw-caption-icon">{shown.icon}</span>
        <p className="min-w-0 text-sm">
          <b>{shown.label}</b>
          {shown.model && <span className="text-ink-3"> · {shown.model}</span>}
          <span className="block text-ink-2">{shown.text}</span>
        </p>
        <button type="button" onClick={() => setPinned(null)} className="ml-auto shrink-0 text-[12px] text-accent hover:underline" hidden={!pinned}>
          Resume ▶
        </button>
      </div>
      <p className="mt-2 text-center text-[12px] text-ink-3">Click any agent to read what it does.</p>
    </div>
  );
}
