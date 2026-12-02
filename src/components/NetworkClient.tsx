"use client";
import { useState } from "react";
import { postJson, usePoll } from "./api";
import { Badge, Button, Card, Empty, Input, Stat } from "./ui";

type Doc = { id: string; title: string; docType: string | null; sourceUrl: string | null; status?: string };
type Network = {
  suppliers: { id: string; name: string; key: string; claimed: boolean; country: string | null; aliases: string[]; models: { id: string; key: string; codes: string[]; fingerprint: Record<string, unknown>; documents: Doc[] }[]; documents: Doc[] }[];
  unlinked: Doc[];
  totals: { suppliers: number; models: number; documents: number };
};
type ScoutOut = { candidates: { url: string; title: string; docType: string; score: number; reason: string }[]; mode: string; notes: string[] };

const fp = (f: Record<string, unknown>) => [f.voltage_v && `${f.voltage_v} V`, f.capacity_ah && `${f.capacity_ah} Ah`, f.energy_wh && `${f.energy_wh} Wh`, f.chemistry].filter(Boolean).join(" · ");

export function NetworkClient() {
  const { data } = usePoll<Network>("/api/network", { slowMs: 15000 });
  const [q, setQ] = useState("Greenway");
  const [scout, setScout] = useState<ScoutOut | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const search = async () => {
    setBusy(true);
    setErr(null);
    try {
      setScout(await postJson<ScoutOut>("/api/scout", { supplierName: q }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Supplier network</h1>
        <p className="max-w-3xl text-sm text-ink-2">
          Only documents with a public source URL enter the network. Private uploads never leave the brand that uploaded them. Each supplier model is keyed by its normalised model code and a spec fingerprint.
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:max-w-md">
        <Stat label="Suppliers" value={data?.totals.suppliers ?? "…"} tone="net" />
        <Stat label="Models" value={data?.totals.models ?? "…"} />
        <Stat label="Public docs" value={data?.totals.documents ?? "…"} />
      </div>
      <Card title="Scout: find public supplier documents">
        <div className="flex gap-2 sm:max-w-lg">
          <Input value={q} onChange={(e) => setQ(e.target.value)} />
          <Button busy={busy} onClick={search}>Search</Button>
        </div>
        {err && <p className="mt-2 text-sm text-bad">{err}</p>}
        {scout && (
          <div className="mt-3 space-y-1">
            <p className="text-[12px] text-ink-3">mode: {scout.mode}{scout.notes.length ? ` · ${scout.notes.join("; ")}` : ""}</p>
            {!scout.candidates.length && <Empty>No candidates.</Empty>}
            {scout.candidates.map((c) => (
              <div key={c.url} className="flex items-center gap-2 text-sm">
                <Badge>{c.docType}</Badge>
                <a className="min-w-0 flex-1 truncate text-accent underline" href={c.url} target="_blank" rel="noreferrer">{c.title}</a>
                <span className="text-[12px] text-ink-3">{Math.round(c.score * 100)}%</span>
              </div>
            ))}
          </div>
        )}
      </Card>
      {!data ? <p className="text-sm text-ink-3">Loading…</p> : !data.suppliers.length ? (
        <Empty>The network is empty. Run the demo (Brand A) or <code>npm run network:seed</code>.</Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.suppliers.map((s) => (
            <Card key={s.id} title={<span className="flex items-center gap-2">{s.name}<Badge tone={s.claimed ? "ok" : "muted"}>{s.claimed ? "claimed" : "unclaimed"}</Badge></span>}>
              {s.models.map((m) => (
                <div key={m.id} className="mb-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono font-medium">{m.key}</span>
                    <span className="text-[12px] text-ink-3">{fp(m.fingerprint)}</span>
                  </div>
                  <ul className="mt-1 space-y-0.5 pl-3 text-sm">
                    {m.documents.map((d) => <DocLine key={d.id} d={d} />)}
                  </ul>
                </div>
              ))}
              {s.documents.length > 0 && (
                <>
                  <p className="text-[11px] uppercase tracking-wide text-ink-3">Supplier-wide</p>
                  <ul className="mt-1 space-y-0.5 pl-3 text-sm">{s.documents.map((d) => <DocLine key={d.id} d={d} />)}</ul>
                </>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function DocLine({ d }: { d: Doc }) {
  return (
    <li className="flex items-center gap-2">
      <Badge tone="net">{d.docType ?? "doc"}</Badge>
      {d.sourceUrl ? <a className="min-w-0 flex-1 truncate hover:underline" href={d.sourceUrl} target="_blank" rel="noreferrer">{d.title}</a> : <span className="truncate">{d.title}</span>}
    </li>
  );
}
