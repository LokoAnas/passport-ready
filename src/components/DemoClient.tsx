"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ModelView } from "@/lib/views";
import { postJson, usePoll } from "./api";
import { ProvenanceBadge } from "./PassportTable";
import { RunSteps } from "./RunSteps";
import { Badge, Button, Card, Input, SEVERITY_TONE, Stat, cn } from "./ui";
import { useFreshFields } from "./useFreshFields";
import { isRunning } from "./ModelWorkspace";

const BRAND_A_DOCS = [
  { id: "prophete-greenway-sds", label: "Greenway SDS (pack, DE)" },
  { id: "prophete-doc-576", label: "Prophete declaration of conformity" },
  { id: "samsung-50e-datasheet", label: "Samsung INR21700-50E cell datasheet" },
];
const KEY = "passready.demo.v1";

function useStoredIds() {
  const [ids, setIds] = useState<{ a?: string; b?: string }>({});
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (raw) setIds(JSON.parse(raw));
    } catch {}
  }, []);
  const save = (next: { a?: string; b?: string }) => {
    setIds(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {}
  };
  return [ids, save] as const;
}

export function DemoClient() {
  const [ids, setIds] = useStoredIds();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Two brands, one supplier</h1>
          <p className="max-w-3xl text-sm text-ink-2">
            Brand A builds a passport from three public PDFs. Those public documents join the network. Brand B buys the same Greenway pack: one supplier name and one invoice line, and the passport starts pre-filled — with the same flags, because the same supplier errors travel with the documents.
          </p>
        </div>
        <Button variant="ghost" onClick={() => setIds({})}>Reset demo</Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <BrandA modelId={ids.a} onModel={(a) => setIds({ ...ids, a })} />
        <BrandB modelId={ids.b} onModel={(b) => setIds({ ...ids, b })} networkReady={!!ids.a} />
      </div>
    </div>
  );
}

function BrandA({ modelId, onModel }: { modelId?: string; onModel: (id: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { data: view, reload } = usePoll<ModelView>(modelId ? `/api/models/${modelId}` : null, { fast: isRunning, slowMs: 10000 });

  const start = async () => {
    setErr(null);
    try {
      setBusy("Creating battery model…");
      const { model } = await postJson<{ model: { id: string } }>("/api/orgs/brand-a/models", { name: "SideClick 576 Wh e-bike pack" });
      for (const d of BRAND_A_DOCS) {
        setBusy(`Importing ${d.label}…`);
        await postJson(`/api/models/${model.id}/documents`, { datasetId: d.id });
      }
      setBusy("Starting agents…");
      await postJson(`/api/models/${model.id}/run`);
      onModel(model.id);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card
      title={<span className="flex items-center gap-2"><Badge tone="accent">Brand A</Badge> First customer: documents in</span>}
      actions={modelId && <Link className="text-sm text-accent hover:underline" href={`/brand/brand-a/models/${modelId}`}>Open passport →</Link>}
    >
      {!modelId ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">Public documents from the dataset (network tier, each with its source URL):</p>
          <ul className="space-y-1 text-sm">
            {BRAND_A_DOCS.map((d) => <li key={d.id} className="flex items-center gap-2"><span className="text-ink-3">▢</span>{d.label}</li>)}
          </ul>
          <Button onClick={start} busy={!!busy}>{busy ?? "Import 3 PDFs and run the agents"}</Button>
          {err && <p className="text-sm text-bad">{err}</p>}
        </div>
      ) : (
        <ModelLive view={view} />
      )}
    </Card>
  );
}

function BrandB({ modelId, onModel, networkReady }: { modelId?: string; onModel: (id: string) => void; networkReady: boolean }) {
  const [supplier, setSupplier] = useState("Greenway");
  const [invoice, setInvoice] = useState("E-Bike Akku 36V 16Ah 576Wh, Lieferant Greenway");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { data: view, reload } = usePoll<ModelView>(modelId ? `/api/models/${modelId}` : null, { fast: isRunning, slowMs: 10000 });

  const start = async () => {
    setErr(null);
    setBusy(true);
    try {
      const r = await postJson<{ modelId: string }>("/api/prefill", { orgSlug: "brand-b", supplierQuery: supplier, invoiceLine: invoice });
      onModel(r.modelId);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const match = view?.run?.steps.find((s) => s.agent === "curator")?.detail;

  return (
    <Card
      title={<span className="flex items-center gap-2"><Badge tone="net">Brand B</Badge> Next customer: supplier name in</span>}
      actions={modelId && <Link className="text-sm text-accent hover:underline" href={`/brand/brand-b/models/${modelId}`}>Open passport →</Link>}
    >
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
          <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} aria-label="Supplier" />
          <Input value={invoice} onChange={(e) => setInvoice(e.target.value)} aria-label="Invoice line" />
          <Button onClick={start} busy={busy} disabled={supplier.trim().length < 2}>Pre-fill</Button>
        </div>
        {!networkReady && !modelId && <p className="text-[12px] text-ink-3">Tip: run Brand A first (or <code>npm run network:seed</code>) so the network knows Greenway.</p>}
        {err && <p className="text-sm text-bad">{err}</p>}
        {match && (
          <p className="rounded-md bg-net-soft px-2.5 py-1.5 text-sm text-net">
            Network match — {match}
          </p>
        )}
        {modelId && <ModelLive view={view} />}
      </div>
    </Card>
  );
}

/** Compact live view: counters, running steps, filled fields with provenance, flags. */
function ModelLive({ view }: { view: ModelView | null }) {
  const fresh = useFreshFields(view);
  if (!view) return <p className="text-sm text-ink-3">Loading…</p>;
  const s = view.summary;
  const filled = view.fields.filter((f) => f.status === "filled" || f.status === "flagged");
  const openFlags = view.flags.filter((f) => f.resolution === "open");
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-2">
        <Stat label="Filled" value={`${filled.length}/${s.applicable}`} tone="ok" />
        <Stat label="Network" value={s.fromNetwork} tone="net" />
        <Stat label="Flags" value={s.openFlags} tone={s.openFlags ? "warn" : undefined} />
        <Stat label="Time" value={view.telemetry.wallSeconds !== null ? `${view.telemetry.wallSeconds.toFixed(1)}s` : "…"} hint={`$${view.telemetry.costUsd.toFixed(3)}`} />
      </div>
      {view.run && (view.run.status === "running" || view.run.status === "error") && (
        <div className="rounded-lg border border-line p-3">
          {view.run.error && <p className="mb-2 text-sm text-bad">{view.run.error}</p>}
          <RunSteps steps={view.run.steps} status={view.run.status} compact />
        </div>
      )}
      {filled.length > 0 && (
        <ul className="max-h-[340px] divide-y divide-line overflow-auto rounded-lg border border-line">
          {filled.map((f) => (
            <li key={f.id} className={cn("flex items-center gap-2 px-3 py-1.5 text-sm", fresh.has(f.id) && "fill-in")}>
              <span className="w-6 shrink-0 font-mono text-[11px] text-ink-3">{f.row}</span>
              <span className="w-44 shrink-0 truncate text-ink-2" title={f.name}>{f.name}</span>
              <span className="min-w-0 flex-1 truncate" title={f.display ?? ""}>{f.display}</span>
              {f.status === "flagged" && <Badge tone="warn">flagged</Badge>}
              <ProvenanceBadge field={f} docs={view.documents} facts={view.facts} />
            </li>
          ))}
        </ul>
      )}
      {openFlags.length > 0 && (
        <ul className="space-y-1">
          {openFlags.slice(0, 5).map((f) => {
            const doc = view.documents.find((d) => d.id === f.document_id);
            return (
              <li key={f.id} className="flex items-start gap-2 text-sm">
                <Badge tone={SEVERITY_TONE[f.severity]}>{f.severity}</Badge>
                <span className="min-w-0 flex-1">
                  {f.title}
                  {doc && <span className="text-ink-3"> — {doc.docTypeLabel ?? doc.title}{doc.tier === "network" ? " (public)" : ""}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {view.requests[0] && (
        <p className="text-[12px] text-ink-3">
          Supplier request drafted for {view.requests[0].field_ids.length} fields in {view.requests[0].languages.join(" / ").toUpperCase()}.
        </p>
      )}
    </div>
  );
}
