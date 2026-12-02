import Link from "next/link";
import type { ReactNode } from "react";
import { Deadline } from "@/components/landing/Deadline";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { PassportPreview } from "@/components/landing/PassportPreview";
import { Proof } from "@/components/landing/Proof";
import { SectionNav } from "@/components/landing/SectionNav";
import { SolutionStack } from "@/components/stack/SolutionStack";

const SECTIONS = [
  { id: "top", label: "PassReady" },
  { id: "how", label: "How it works" },
  { id: "proof", label: "Benchmark" },
  { id: "layers", label: "Seven layers" },
];

/** Bottom button per panel: two words on what comes next; the last one returns to the top. */
const NEXT: Record<string, { to: string; hint: string; up?: boolean }> = {
  top: { to: "how", hint: "Agent flow" },
  how: { to: "proof", hint: "Hard numbers" },
  proof: { to: "layers", hint: "Seven layers" },
  layers: { to: "top", hint: "Start over", up: true },
};

function NextButton({ id }: { id: string }) {
  const n = NEXT[id];
  if (!n) return null;
  return (
    <div className="mt-6 flex justify-center">
      <a
        href={`#${n.to}`}
        data-up={n.up || undefined}
        className="next-btn group inline-flex items-center gap-2.5 rounded-full border border-line bg-panel py-1.5 pl-4 pr-1.5 text-sm font-medium text-ink-2 shadow-sm transition-colors hover:border-accent hover:text-ink"
      >
        {n.hint}
        <span className="grid size-7 place-items-center rounded-full bg-accent-soft text-accent transition group-hover:bg-accent group-hover:text-panel">
          <svg viewBox="0 0 16 16" className={`size-3.5 ${n.up ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" />
          </svg>
        </span>
      </a>
    </div>
  );
}

function Panel({ id, eyebrow, title, sub, children }: { id: string; eyebrow?: string; title?: string; sub?: string; children: ReactNode }) {
  return (
    <section id={id} className="flex min-h-[calc(100svh-3rem)] scroll-mt-12 snap-start flex-col pb-5 pt-8">
      <div className="flex flex-1 flex-col justify-center">
      {title && (
        <div className="mb-8 text-center">
          {eyebrow && <p className="text-sm font-medium text-accent">{eyebrow}</p>}
          <h2 className="text-3xl font-semibold tracking-tight">{title}</h2>
          {sub && <p className="mx-auto mt-1 max-w-2xl text-sm text-ink-2">{sub}</p>}
        </div>
      )}
      {children}
      </div>
      <NextButton id={id} />
    </section>
  );
}

export default function Home() {
  return (
    <div className="-mt-6">
      <SectionNav sections={SECTIONS} />

      <Panel id="top">
        <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div className="space-y-4">
            <p className="text-sm font-medium text-accent">EU battery passport · e-bikes, scooters and other LMT</p>
            <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">Supplier PDFs in.<br />Battery passport out.</h1>
            <Deadline />
            <p className="max-w-xl text-ink-2">
              The data sits in supplier PDFs that brands can’t read at scale. Nine Nemotron agents read every page, fill the passport with the source for
              each value, flag supplier errors and chase what is missing.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/demo"
                className="cta-pulse group relative isolate inline-flex items-center gap-3 rounded-xl bg-accent px-6 py-4 text-base font-semibold text-panel shadow-lg shadow-accent/25 transition hover:-translate-y-0.5 hover:shadow-xl"
              >
                <svg viewBox="0 0 20 20" className="size-5" fill="currentColor" aria-hidden><path d="M6 4.5v11l9-5.5z" /></svg>
                Run the two-brand demo
                <span className="text-sm font-normal opacity-80">~2 min</span>
              </Link>
              <Link href="/network" className="rounded-xl border border-line bg-panel px-4 py-3.5 text-sm font-medium hover:bg-panel-2">Browse the supplier network</Link>
            </div>
            <p className="text-[12px] text-ink-3">Brand A builds a passport from supplier PDFs. Brand B buys the same pack and starts pre-filled from the network.</p>
          </div>
          <PassportPreview />
        </div>
      </Panel>

      <Panel id="how" eyebrow="Nine agents, one pipeline" title="How it works in a nutshell" sub="Supplier documents go in; a checked, evidence-linked passport comes out. Click any agent.">
        <HowItWorks />
      </Panel>

      <Panel id="proof" eyebrow="Measured, not claimed" title="An open model, flagship accuracy" sub="The same agent tasks on hand-labelled supplier PDFs, run on Nemotron (Nebius Token Factory), Claude, GPT and a no-AI baseline.">
        <Proof />
      </Panel>

      <Panel id="layers">
        <SolutionStack />
      </Panel>
    </div>
  );
}
