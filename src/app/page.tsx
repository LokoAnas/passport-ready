import Link from "next/link";
import type { ReactNode } from "react";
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

function Panel({ id, eyebrow, title, sub, children }: { id: string; eyebrow?: string; title?: string; sub?: string; children: ReactNode }) {
  return (
    <section id={id} className="flex min-h-[calc(100svh-3rem)] scroll-mt-12 snap-start flex-col justify-center py-10">
      {title && (
        <div className="mb-8 text-center">
          {eyebrow && <p className="text-sm font-medium text-accent">{eyebrow}</p>}
          <h2 className="text-3xl font-semibold tracking-tight">{title}</h2>
          {sub && <p className="mx-auto mt-1 max-w-2xl text-sm text-ink-2">{sub}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

export default function Home() {
  return (
    <div className="-mt-6">
      <SectionNav sections={SECTIONS} />

      <Panel id="top">
        <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div className="space-y-5">
            <p className="text-sm font-medium text-accent">EU battery passport · e-bikes, scooters and other LMT</p>
            <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">Supplier PDFs in.<br />Battery passport out.</h1>
            <p className="max-w-xl text-ink-2">
              From February 2027 every e-bike battery sold in the EU needs a digital passport. The data sits in supplier PDFs that brands can’t read at scale.
              Nine Nemotron agents read every page, fill the passport with the source for each value, flag supplier errors and chase what is missing.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/demo"
                className="group relative isolate inline-flex items-center gap-3 rounded-xl bg-accent px-6 py-4 text-base font-semibold text-panel shadow-lg shadow-accent/25 transition hover:-translate-y-0.5 hover:shadow-xl"
              >
                <span className="absolute inset-0 -z-10 animate-ping rounded-xl bg-accent/30 [animation-duration:2.4s]" aria-hidden />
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
