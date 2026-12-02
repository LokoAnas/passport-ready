"use client";
import { useMemo, useState } from "react";
import type { ModelView } from "@/lib/views";
import { postForm, postJson, postText, usePoll } from "./api";
import { Badge, Button, Empty, Input, SEVERITY_TONE, Textarea, cn } from "./ui";
import { RunSteps } from "./RunSteps";

type Refresh = () => void;

/* ───────────────────────────── Flags ───────────────────────────── */

export function FlagsPanel({ view, refresh }: { view: ModelView; refresh: Refresh }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const decide = async (id: string, resolution: "accepted" | "overridden") => {
    setBusy(id);
    setErr(null);
    try {
      await postJson(`/api/flags/${id}`, { resolution, reason: reason[id] ?? null, actor: "compliance@brand (demo)" });
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  if (!view.flags.length) return <Empty>No flags. Run the pipeline to validate documents.</Empty>;
  return (
    <div className="space-y-3">
      {err && <p className="text-sm text-bad">{err}</p>}
      {view.flags.map((f) => {
        const doc = view.documents.find((d) => d.id === f.document_id);
        return (
          <article key={f.id} className={cn("rounded-lg border p-3", f.resolution === "open" ? "border-line" : "border-line opacity-60")}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={SEVERITY_TONE[f.severity]}>{f.severity}</Badge>
              <span className="font-mono text-[11px] text-ink-3">{f.rule_id}</span>
              <Badge>{f.source === "judge" ? "Ultra judge" : "rule"}</Badge>
              <h3 className="text-sm font-semibold">{f.title}</h3>
              {doc && <Badge tone={doc.tier === "network" ? "net" : "muted"} title={doc.title}>{doc.role === "supplier_wide" ? "supplier-wide doc" : doc.docTypeLabel ?? "doc"}</Badge>}
              {f.resolution !== "open" && <Badge tone="ok">{f.resolution}</Badge>}
            </div>
            <p className="mt-1.5 text-sm text-ink-2">{f.message}</p>
            {f.evidence.filter((e) => e.quote).slice(0, 2).map((e, i) => (
              <blockquote key={i} className="mt-1.5 border-l-2 border-warn pl-2 font-mono text-[12px] text-ink-2">
                “{e.quote}” <span className="text-ink-3">— p.{e.page_no}</span>
              </blockquote>
            ))}
            {f.override_reason && <p className="mt-1.5 text-[12px] text-ink-3">Override by {f.overridden_by}: {f.override_reason}</p>}
            {f.resolution === "open" && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <Button variant="ghost" busy={busy === f.id} onClick={() => decide(f.id, "accepted")}>Accept flag</Button>
                <Input className="max-w-sm flex-1" placeholder="Override reason (required, ≥ 10 chars, audited)" value={reason[f.id] ?? ""} onChange={(e) => setReason({ ...reason, [f.id]: e.target.value })} />
                <Button variant="danger" disabled={(reason[f.id] ?? "").trim().length < 10} busy={busy === f.id} onClick={() => decide(f.id, "overridden")}>Override</Button>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

/* ─────────────────────────── Gaps & request ─────────────────────────── */

const LANG: Record<string, string> = { en: "English", zh: "中文", de: "Deutsch" };

export function GapsPanel({ view, refresh, onRun }: { view: ModelView; refresh: Refresh; onRun: (runId: string) => void }) {
  const gaps = useMemo(() => view.fields.filter((f) => f.status === "gap" || f.status === "flagged"), [view.fields]);
  const byOwner = useMemo(() => {
    const m = new Map<string, typeof gaps>();
    for (const g of gaps) m.set(g.owner ?? "unassigned", [...(m.get(g.owner ?? "unassigned") ?? []), g]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [gaps]);
  const req = view.requests[0] ?? null;
  const [lang, setLang] = useState("en");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const send = async () => {
    if (!req) return;
    setBusy("send");
    try {
      const r = await postJson<{ delivery: string }>(`/api/requests/${req.id}/send`);
      setMsg(`Sent via ${r.delivery}.`);
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const submitReply = async () => {
    if (!req) return;
    setBusy("reply");
    try {
      const r = await postText<{ runId: string }>(`/api/requests/${req.id}/reply`, reply);
      setReply("");
      setMsg("Reply received. Reader is re-reading it (Loop 1).");
      onRun(r.runId);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const sampleReply = () => {
    const mass = gaps.find((g) => g.id === "battery_mass");
    setReply(
      [
        "Dear customer, please find the requested data for the battery pack below.",
        mass ? "Weight: 3.1 kg" : "",
        "Cycle life: 800 cycles at 80% capacity",
        "Operating temperature: -10 ~ 45 °C",
        "Manufacturing place: Dongguan, Guangdong, China",
        "Best regards, supplier quality team",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-3">
        {!gaps.length && <Empty>No open gaps.</Empty>}
        {byOwner.map(([owner, rows]) => (
          <div key={owner}>
            <h3 className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              {owner} <Badge>{rows.length}</Badge>
            </h3>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {rows.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                  <span className="truncate"><span className="mr-2 font-mono text-[11px] text-ink-3">{g.row}</span>{g.name}</span>
                  <Badge tone={g.status === "flagged" ? "warn" : "bad"}>{g.status}</Badge>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="space-y-3">
        {!req ? (
          <Empty>The Chase Writer drafts a supplier request after the first run.</Empty>
        ) : (
          <div className="rounded-lg border border-line">
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
              {req.languages.map((l) => (
                <button key={l} onClick={() => setLang(l)} className={cn("rounded-md px-2 py-1 text-sm", lang === l ? "bg-ink text-panel" : "text-ink-2 hover:bg-panel-2")}>{LANG[l] ?? l}</button>
              ))}
              <Badge tone={req.status === "answered" ? "ok" : req.status === "sent" ? "net" : "muted"}>{req.status}</Badge>
              {Boolean(req.checks?.framingFromLlm) ? <Badge tone="accent">LLM framing, checked</Badge> : <Badge>template</Badge>}
              <span className="ml-auto" />
              <Button variant="ghost" onClick={() => navigator.clipboard.writeText(`${req.subject[lang]}\n\n${req.body[lang]}`)}>Copy</Button>
              <Button busy={busy === "send"} disabled={req.status !== "draft"} onClick={send}>{view.modes.email === "live" ? "Send via n8n" : "Mark sent (mock email)"}</Button>
            </div>
            <div className="max-h-[420px] overflow-auto p-3">
              <p className="mb-2 text-sm font-semibold">{req.subject[lang]}</p>
              <pre className="whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-ink-2">{req.body[lang]}</pre>
            </div>
          </div>
        )}
        {req && (
          <div className="rounded-lg border border-dashed border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Supplier reply → Loop 1</h3>
              <Button variant="ghost" onClick={sampleReply}>Fill synthetic reply</Button>
            </div>
            <Textarea rows={5} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Paste the supplier's email reply. The Reader extracts values with quotes; the passport recomposes." />
            <div className="mt-2 flex items-center gap-2">
              <Button busy={busy === "reply"} disabled={reply.trim().length < 10} onClick={submitReply}>Process reply</Button>
              <span className="text-[12px] text-ink-3">Synthetic replies are labelled “supplier reply” in provenance.</span>
            </div>
          </div>
        )}
        {msg && <p className="text-sm text-ink-2">{msg}</p>}
      </div>
    </div>
  );
}

/* ───────────────────────────── Documents ───────────────────────────── */

type Manifest = { documents: { id: string; title: string; supplier: string; docType: string; url: string }[] };

export function DocumentsPanel({ view, refresh }: { view: ModelView; refresh: Refresh }) {
  const { data: manifest } = usePoll<Manifest>("/api/dataset", { slowMs: null });
  const [datasetId, setDatasetId] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const attached = new Set(view.documents.map((d) => d.sourceUrl));

  const run = async (kind: string, fn: () => Promise<unknown>) => {
    setBusy(kind);
    setMsg(null);
    try {
      await fn();
      refresh();
      setMsg("Attached. Run the pipeline to read it.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-ink-2">Public dataset (network tier)</label>
          <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)} className="w-full rounded-lg border border-line bg-panel px-2 py-1.5 text-sm">
            <option value="">Choose a document…</option>
            {manifest?.documents.map((d) => (
              <option key={d.id} value={d.id} disabled={attached.has(d.url)}>{d.title}</option>
            ))}
          </select>
          <Button variant="ghost" disabled={!datasetId} busy={busy === "ds"} onClick={() => run("ds", () => postJson(`/api/models/${view.model.id}/documents`, { datasetId }))}>Attach</Button>
        </div>
        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-ink-2">Public PDF URL (network tier)</label>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/sds.pdf" />
          <Button variant="ghost" disabled={!url.startsWith("https://")} busy={busy === "url"} onClick={() => run("url", () => postJson(`/api/models/${view.model.id}/documents`, { url }))}>Import</Button>
        </div>
        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-ink-2">Upload (private, never shared)</label>
          <input
            type="file"
            accept="application/pdf"
            className="block w-full text-sm file:mr-2 file:rounded-md file:border file:border-line file:bg-panel file:px-2 file:py-1"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const form = new FormData();
              form.set("file", file);
              run("up", () => postForm(`/api/models/${view.model.id}/documents`, form));
              e.target.value = "";
            }}
          />
          {busy === "up" && <p className="text-[12px] text-ink-3">Uploading…</p>}
        </div>
      </div>
      {msg && <p className="text-sm text-ink-2">{msg}</p>}
      {!view.documents.length ? (
        <Empty>No documents yet.</Empty>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {view.documents.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium" title={d.title}>{d.title}</span>
              {d.docTypeLabel && <Badge>{d.docTypeLabel}</Badge>}
              <Badge tone={d.tier === "network" ? "net" : d.tier === "private" ? "muted" : "accent"}>{d.tier}</Badge>
              <Badge tone={d.role === "network" ? "net" : d.role === "supplier_reply" ? "ok" : "muted"}>{d.role === "supplier_wide" ? "supplier-wide evidence" : d.role}</Badge>
              {d.pageCount ? <span className="text-[12px] text-ink-3">{d.pageCount} p.</span> : null}
              <Badge tone={d.status === "read" ? "ok" : d.status === "error" ? "bad" : "warn"} title={d.error ?? undefined}>{d.status}</Badge>
              {d.intake?.needsReview && <Badge tone="warn" title={d.intake.reasons?.join("; ")}>review</Badge>}
              {d.sourceUrl && <a className="text-[12px] text-accent underline" href={d.sourceUrl} target="_blank" rel="noreferrer">source</a>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ──────────────────────────── Batteries / QR ──────────────────────────── */

function syntheticCsv(n: number) {
  const rows = ["serial,production_date,batch"];
  for (let i = 1; i <= n; i++) rows.push(`SYN-${String(240000 + i)},2026-${String(1 + (i % 11)).padStart(2, "0")},LOT-${1 + Math.floor(i / 20)}`);
  return rows.join("\n");
}

export function BatteriesPanel({ view, refresh }: { view: ModelView; refresh: Refresh }) {
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Record<string, unknown> | null>(null);
  const upload = async () => {
    setBusy("csv");
    setMsg(null);
    try {
      const r = await postText<{ count: number }>(`/api/models/${view.model.id}/batteries`, csv, "text/csv");
      setMsg(`${r.count} battery passports created.`);
      setCsv("");
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const submit = async () => {
    setBusy("reg");
    try {
      setReceipt(await postJson(`/api/registry/submit`, { modelId: view.model.id }));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
        <Textarea rows={4} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="serial,production_date,batch&#10;SN0001,2026-10,LOT-7" className="font-mono text-[12px]" />
        <div className="flex flex-col gap-2">
          <Button variant="ghost" onClick={() => setCsv(syntheticCsv(50))}>Synthetic 50-row CSV</Button>
          <Button busy={busy === "csv"} disabled={!csv.trim()} onClick={upload}>Create passports</Button>
          <Button variant="ghost" busy={busy === "reg"} onClick={submit} title="MOCK: no data leaves this system">Submit to registry (MOCK)</Button>
        </div>
      </div>
      {msg && <p className="text-sm text-ink-2">{msg}</p>}
      {receipt && (
        <pre className="overflow-auto rounded-lg border border-line bg-panel-2 p-3 text-[12px]">{JSON.stringify(receipt, null, 2)}</pre>
      )}
      <p className="text-sm text-ink-2">
        {view.batteries.count} batteries. Each QR opens the public passport (public fields only).
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {view.batteries.sample.slice(0, 24).map((b) => (
          <a key={b.id} href={`/p/${b.uid}`} target="_blank" rel="noreferrer" className="rounded-lg border border-line bg-white p-2 text-center hover:border-accent">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/qr/${b.uid}`} alt={`QR for ${b.uid}`} className="mx-auto aspect-square w-full" loading="lazy" />
            <span className="mt-1 block truncate font-mono text-[10px] text-zinc-600">{b.serial}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

/* ──────────────────────────── Pipeline / cost ──────────────────────────── */

export function PipelinePanel({ view }: { view: ModelView }) {
  const t = view.telemetry;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div>
        <h3 className="mb-2 text-sm font-semibold">
          Latest run {view.run && <Badge tone={view.run.status === "done" ? "ok" : view.run.status === "error" ? "bad" : "warn"}>{view.run.kind} · {view.run.status}</Badge>}
        </h3>
        {view.run?.error && <p className="mb-2 text-sm text-bad">{view.run.error}</p>}
        <RunSteps steps={view.run?.steps ?? []} status={view.run?.status} />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Cost and time (all runs)</h3>
        <dl className="mb-3 grid grid-cols-3 gap-2 text-sm">
          <div><dt className="text-[11px] text-ink-3">LLM calls</dt><dd className="tabular-nums">{t.calls} <span className="text-ink-3">(+{t.cached} cached)</span></dd></div>
          <div><dt className="text-[11px] text-ink-3">Tokens in/out</dt><dd className="tabular-nums">{t.tokensIn.toLocaleString()} / {t.tokensOut.toLocaleString()}</dd></div>
          <div><dt className="text-[11px] text-ink-3">Cost</dt><dd className="tabular-nums">${t.costUsd.toFixed(4)}</dd></div>
        </dl>
        {!t.byAgent.length ? (
          <p className="text-sm text-ink-3">{view.modes.llm === "mock" ? "Mock mode: agents ran on deterministic heuristics, no LLM calls. Add NEBIUS_API_KEY for Nemotron." : "No agent calls yet."}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase text-ink-3"><tr><th className="py-1">Agent</th><th>Model</th><th className="text-right">Calls</th><th className="text-right">ms</th><th className="text-right">USD</th></tr></thead>
            <tbody className="divide-y divide-line">
              {t.byAgent.map((a) => (
                <tr key={a.agent}><td className="py-1">{a.agent}</td><td className="truncate font-mono text-[11px] text-ink-3">{a.model ?? "—"}</td><td className="text-right tabular-nums">{a.calls}</td><td className="text-right tabular-nums">{a.ms}</td><td className="text-right tabular-nums">{a.costUsd.toFixed(4)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

