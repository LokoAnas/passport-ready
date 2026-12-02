"use client";
import { useMemo, useState } from "react";
import type { ModelView } from "@/lib/views";
import { Badge, STATUS_LABEL, STATUS_TONE, cn } from "./ui";

type Field = ModelView["fields"][number];
type Fact = ModelView["facts"][number];
type Doc = ModelView["documents"][number];

const PROV: Record<string, { label: string; tone: "net" | "accent" | "muted" | "ok" }> = {
  own_document: { label: "own doc", tone: "muted" },
  network: { label: "network", tone: "net" },
  supplier_reply: { label: "supplier reply", tone: "ok" },
  org_profile: { label: "brand profile", tone: "accent" },
  system: { label: "system", tone: "muted" },
  manual: { label: "manual", tone: "accent" },
};

export function ProvenanceBadge({ field, docs, facts }: { field: Field; docs: Doc[]; facts: Fact[] }) {
  if (!field.provenance) return null;
  const p = PROV[field.provenance] ?? { label: field.provenance, tone: "muted" as const };
  const fact = facts.find((f) => f.id === field.factId);
  const doc = fact ? docs.find((d) => d.id === fact.documentId) : null;
  const label = field.provenance === "network" && doc ? `from public ${doc.docTypeLabel ?? "doc"}` : p.label;
  return (
    <Badge tone={p.tone} title={doc ? `${doc.title}${fact ? `, p. ${fact.page}` : ""}` : undefined}>
      {label}
      {fact && <span className="opacity-70">· p.{fact.page}</span>}
    </Badge>
  );
}

/** All catalog rows grouped by category; click a row for its evidence. */
export function PassportTable({ view, filter = "all", highlight }: { view: ModelView; filter?: "all" | "filled" | "open"; highlight?: Set<string> }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => {
    const rows = view.fields.filter((f) => {
      if (filter === "filled") return f.status === "filled" || f.status === "flagged";
      if (filter === "open") return f.status === "gap" || f.status === "flagged";
      return true;
    });
    const by = new Map<string, Field[]>();
    for (const f of rows) by.set(f.categoryLabel, [...(by.get(f.categoryLabel) ?? []), f]);
    return [...by.entries()];
  }, [view.fields, filter]);

  return (
    <div className="space-y-5">
      {groups.map(([cat, rows]) => (
        <div key={cat}>
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{cat}</h3>
          <div className="divide-y divide-line rounded-lg border border-line">
            {rows.map((f) => (
              <div key={f.id} className={cn(highlight?.has(f.id) && "fill-in")}>
                <button onClick={() => setOpen(open === f.id ? null : f.id)} className="grid w-full grid-cols-[2.5rem_minmax(0,1.3fr)_minmax(0,1.6fr)_auto] items-center gap-3 px-3 py-2 text-left text-sm hover:bg-panel-2">
                  <span className="font-mono text-[11px] text-ink-3">{f.row}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{f.name}</span>
                    <span className="block truncate text-[11px] text-ink-3">
                      {f.access === "public" ? "public" : f.access === "legit_interest" ? "legitimate interest" : "authorities"}
                      {f.owner && f.status === "gap" ? ` · owner: ${f.owner}` : ""}
                    </span>
                  </span>
                  <span className={cn("min-w-0 truncate", f.display ? "text-ink" : "text-ink-3")} title={f.display ?? f.note ?? f.statusNote ?? ""}>
                    {f.display ?? f.note ?? f.statusNote ?? "—"}
                  </span>
                  <span className="flex items-center justify-end gap-1.5">
                    <ProvenanceBadge field={f} docs={view.documents} facts={view.facts} />
                    <Badge tone={STATUS_TONE[f.status]}>{STATUS_LABEL[f.status]}</Badge>
                  </span>
                </button>
                {open === f.id && <Evidence field={f} view={view} />}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Evidence({ field, view }: { field: Field; view: ModelView }) {
  const ids = [...new Set([field.factId, ...field.sourceFactIds].filter(Boolean) as string[])];
  const facts = ids.map((id) => view.facts.find((f) => f.id === id)).filter(Boolean) as Fact[];
  const flags = view.flags.filter((f) => f.field_id === field.id);
  return (
    <div className="space-y-2 border-t border-line bg-panel-2 px-4 py-3 text-sm">
      {field.note && <p className="text-ink-2">{field.note}</p>}
      {!facts.length && !flags.length && <p className="text-ink-3">No evidence. {field.status === "gap" ? "This field goes into the supplier request." : field.statusNote ?? ""}</p>}
      {facts.map((f) => {
        const doc = view.documents.find((d) => d.id === f.documentId);
        return (
          <div key={f.id} className="rounded-md border border-line bg-panel p-2.5">
            <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-2">
              <span className="font-medium text-ink">{doc?.title ?? "document"}</span>
              <span>page {f.page}</span>
              {doc && <Badge tone={doc.tier === "network" ? "net" : "muted"}>{doc.tier}</Badge>}
              <Badge tone={f.quoteVerified ? "ok" : "warn"}>{f.quoteVerified ? (f.evidence === "image" ? "read from page image" : "quote verified") : "unverified (image only)"}</Badge>
              <Badge>{f.extractor}</Badge>
              <Badge>{Math.round(f.confidence * 100)}%</Badge>
              {f.scope !== "pack" && <Badge tone={f.scope === "cell" ? "warn" : "muted"}>{f.scope}</Badge>}
              <span className="ml-auto flex gap-2">
                {doc && <a className="text-accent underline" href={`/api/files?path=${encodeURIComponent(`pages/${doc.id}/${f.page}.png`)}`} target="_blank" rel="noreferrer">page image</a>}
                {doc?.sourceUrl && <a className="text-accent underline" href={`${doc.sourceUrl}#page=${f.page}`} target="_blank" rel="noreferrer">source</a>}
              </span>
            </div>
            {doc && f.bbox && <PageHighlight src={`/api/files?path=${encodeURIComponent(`pages/${doc.id}/${f.page}.png`)}`} box={f.bbox} approx={f.bboxSource === "model"} />}
            <blockquote className="border-l-2 border-accent pl-2 font-mono text-[12px] text-ink-2">“{f.quote}”</blockquote>
            <div className="mt-1 text-[12px] text-ink-3">→ {f.display}</div>
          </div>
        );
      })}
      {flags.map((fl) => (
        <p key={fl.id} className="text-[13px] text-warn">⚑ {fl.rule_id}: {fl.title}</p>
      ))}
    </div>
  );
}

type Box4 = [number, number, number, number];

/**
 * The evidence on the page itself: a crop around the located quote with the box drawn on it.
 * Boxes from the text layer are exact; boxes proposed by the vision model are marked approximate.
 */
function PageHighlight({ src, box, approx }: { src: string; box: Box4; approx: boolean }) {
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const [x0, y0, x1, y1] = box;
  // Crop: the box plus some context, full width when the box is wide.
  const cx0 = Math.max(0, x0 - 0.06);
  const cx1 = Math.min(1, x1 + 0.06);
  const cy0 = Math.max(0, y0 - 0.035);
  const cy1 = Math.min(1, y1 + 0.035);
  return (
    <figure className="mb-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="hidden" onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} onError={() => setFailed(true)} />
      {dims ? (
        <div className="relative w-full max-w-xl overflow-hidden rounded border border-line bg-white" style={{ aspectRatio: `${(cx1 - cx0) * dims.w} / ${(cy1 - cy0) * dims.h}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt="Source page, cropped around the evidence"
            className="absolute max-w-none"
            style={{ width: `${100 / (cx1 - cx0)}%`, left: `${(-cx0 / (cx1 - cx0)) * 100}%`, top: `${(-cy0 / (cy1 - cy0)) * 100}%` }}
          />
          <div
            className={cn("absolute rounded-sm border-2", approx ? "border-dashed border-warn bg-warn/10" : "border-accent bg-accent/15")}
            style={{ left: `${((x0 - cx0) / (cx1 - cx0)) * 100}%`, top: `${((y0 - cy0) / (cy1 - cy0)) * 100}%`, width: `${((x1 - x0) / (cx1 - cx0)) * 100}%`, height: `${((y1 - y0) / (cy1 - cy0)) * 100}%` }}
          />
        </div>
      ) : (
        <div className="h-16 w-full max-w-xl animate-pulse rounded bg-panel" />
      )}
      <figcaption className="mt-1 text-[11px] text-ink-3">{approx ? "Location proposed by the vision model (approximate)" : "Exact location from the PDF text layer"}</figcaption>
    </figure>
  );
}
