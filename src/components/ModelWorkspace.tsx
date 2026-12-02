"use client";
import Link from "next/link";
import { useState } from "react";
import type { ModelView } from "@/lib/views";
import { postJson, usePoll } from "./api";
import { PassportTable } from "./PassportTable";
import { BatteriesPanel, DocumentsPanel, FlagsPanel, GapsPanel, PipelinePanel } from "./ModelPanels";
import { RunSteps } from "./RunSteps";
import { Badge, Button, Card, Spinner, Stat, cn } from "./ui";
import { useFreshFields } from "./useFreshFields";

const TABS = ["Passport", "Flags", "Gaps & request", "Documents", "Batteries & QR", "Pipeline & cost"] as const;
type Tab = (typeof TABS)[number];

export const isRunning = (v: ModelView | null) => v?.run?.status === "running";

export function ModelWorkspace({ id }: { id: string }) {
  const { data: view, error, reload } = usePoll<ModelView>(`/api/models/${id}`, { fast: isRunning, slowMs: 8000 });
  const [tab, setTab] = useState<Tab>("Passport");
  const [filter, setFilter] = useState<"all" | "filled" | "open">("all");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const fresh = useFreshFields(view);

  if (error && !view) return <p className="p-6 text-bad">{error}</p>;
  if (!view) return <WorkspaceSkeleton />;

  const s = view.summary;
  const running = isRunning(view);
  const start = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await postJson(`/api/models/${id}/run`);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[12px] text-ink-3">
            <Link className="hover:underline" href={`/brand/${view.org?.slug}`}>{view.org?.name}</Link> / battery model
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{view.model.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
            {view.supplier ? <Badge tone="net">supplier: {view.supplier.name}</Badge> : <Badge>supplier unknown</Badge>}
            {view.supplierModel && <Badge tone="net">model {view.supplierModel.key}</Badge>}
            {view.model.article_numbers.map((a) => <Badge key={a}>art. {a}</Badge>)}
            {view.model.invoice_line && <span className="text-[12px] text-ink-3">“{view.model.invoice_line}”</span>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {running && <span className="flex items-center gap-1.5 text-sm text-ink-2"><Spinner className="text-accent" /> running</span>}
          <Button onClick={start} busy={busy} disabled={running || !view.documents.length} title={!view.documents.length ? "Attach documents first" : undefined}>
            {view.run ? "Re-run pipeline" : "Run pipeline"}
          </Button>
        </div>
      </div>
      {msg && <p className="text-sm text-bad">{msg}</p>}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Filled" value={`${s.filled + s.flagged} / ${s.applicable}`} hint="applicable fields" tone="ok" />
        <Stat label="From network" value={s.fromNetwork} hint="public supplier docs" tone="net" />
        <Stat label="Open flags" value={s.openFlags} tone={s.openFlags ? "warn" : undefined} />
        <Stat label="Gaps" value={s.gaps} hint="go to supplier request" tone={s.gaps ? "bad" : undefined} />
        <Stat label="Per battery" value={s.perBattery} hint={`${view.batteries.count} batteries`} />
        <Stat label="Cost" value={`$${view.telemetry.costUsd.toFixed(3)}`} hint={view.telemetry.wallSeconds !== null ? `${view.telemetry.wallSeconds.toFixed(1)} s last run` : view.modes.llm === "mock" ? "mock LLM" : undefined} />
      </div>

      {running && view.run && (
        <Card title="Agents at work">
          <RunSteps steps={view.run.steps} status={view.run.status} compact />
        </Card>
      )}

      <div className="flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === t ? "border-ink font-medium" : "border-transparent text-ink-2 hover:text-ink")}>
            {t}
            {t === "Flags" && s.openFlags > 0 && <Badge tone="warn" className="ml-1.5">{s.openFlags}</Badge>}
            {t === "Gaps & request" && s.gaps > 0 && <Badge tone="bad" className="ml-1.5">{s.gaps}</Badge>}
          </button>
        ))}
      </div>

      {tab === "Passport" && (
        <div className="space-y-3">
          <div className="flex gap-1">
            {(["all", "filled", "open"] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)} className={cn("rounded-md px-2 py-1 text-[12px]", filter === f ? "bg-ink text-panel" : "text-ink-2 hover:bg-panel-2")}>
                {f === "all" ? "All rows" : f === "filled" ? "Filled" : "Needs work"}
              </button>
            ))}
          </div>
          <PassportTable view={view} filter={filter} highlight={fresh} />
        </div>
      )}
      {tab === "Flags" && <FlagsPanel view={view} refresh={reload} />}
      {tab === "Gaps & request" && <GapsPanel view={view} refresh={reload} onRun={() => reload()} />}
      {tab === "Documents" && <DocumentsPanel view={view} refresh={reload} />}
      {tab === "Batteries & QR" && <BatteriesPanel view={view} refresh={reload} />}
      {tab === "Pipeline & cost" && <PipelinePanel view={view} />}
    </div>
  );
}

export function WorkspaceSkeleton() {
  return (
    <div className="animate-pulse space-y-4">
      <div className="h-8 w-64 rounded bg-panel-2" />
      <div className="grid grid-cols-6 gap-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-16 rounded-lg bg-panel-2" />)}</div>
      <div className="h-96 rounded-lg bg-panel-2" />
    </div>
  );
}
