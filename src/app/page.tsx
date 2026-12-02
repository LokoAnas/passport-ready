import Link from "next/link";
import { AgentRoster } from "@/components/AgentRoster";
import { PassportBook } from "@/components/passport/PassportBook";
import { SolutionStack } from "@/components/stack/SolutionStack";

export default function Home() {
  return (
    <div className="space-y-10">
      <section className="grid gap-8 py-6 lg:grid-cols-[1.2fr_1fr] lg:items-center">
        <div className="space-y-4">
          <p className="text-sm font-medium text-accent">EU battery passport · light means of transport</p>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">Supplier PDFs in.<br />Battery passport out.</h1>
          <p className="max-w-xl text-ink-2">
            Drop in the SDS, UN 38.3 report and declaration of conformity. Nine Nemotron agents read every page, fill the passport with the source page for each value, flag the errors suppliers ship, and draft the request for what is missing — in English, Chinese and German.
          </p>
          <p className="max-w-xl text-ink-2">
            Public supplier documents join a shared network. The next brand buying the same pack starts pre-filled.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <Link href="/demo" className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-panel hover:opacity-90">Run the two-brand demo</Link>
            <Link href="/network" className="rounded-lg border border-line bg-panel px-4 py-2 text-sm font-medium hover:bg-panel-2">Browse the supplier network</Link>
          </div>
        </div>
        <div className="rounded-xl border border-line bg-panel p-5 text-sm">
          <h2 className="mb-3 font-semibold">What a passport needs, and where it comes from</h2>
          <ul className="space-y-2 text-ink-2">
            <li><b className="text-ink">Supplier documents</b> — chemistry, ratings, mass, composition, safety: Reader + Mapper</li>
            <li><b className="text-ink">Brand profile</b> — operator identity, address, DoC link</li>
            <li><b className="text-ink">Packing list</b> — serial, production date → one QR per battery</li>
            <li><b className="text-ink">BMS feed</b> — state of health rows, marked “awaiting BMS feed”</li>
            <li><b className="text-ink">Deferred by the Commission</b> — carbon footprint, due diligence, recycled content: shown, never faked</li>
          </ul>
        </div>
      </section>
      <section className="space-y-2">
        <div className="text-center">
          <p className="text-sm font-medium text-accent">A real passport, built by the agents</p>
          <h2 className="text-2xl font-semibold tracking-tight">Open it</h2>
          <p className="mx-auto max-w-xl text-sm text-ink-2">Every value below was read from supplier PDFs by Nemotron and checked against its source page. Empty means the documents don’t prove it yet.</p>
        </div>
        <PassportBook />
      </section>
      <SolutionStack />
      <AgentRoster />
    </div>
  );
}
