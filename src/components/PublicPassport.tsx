"use client";
import { use } from "react";
import { usePoll } from "./api";
import { Badge } from "./ui";

type Pub = {
  uid: string;
  serial: string;
  model: string;
  operator: string | null;
  fields: { id: string; name: string; category: string; display: string | null; status: "filled" | "deferred" | "under_review" | "pending" }[];
  restricted: number;
};

/** What a consumer sees after scanning the QR on the battery. Public fields only. */
export function PublicPassport({ params }: { params: Promise<{ uid: string }> }) {
  const { uid } = use(params);
  const { data, error } = usePoll<Pub>(`/api/public/${uid}`, { slowMs: null });
  if (error) return <p className="mx-auto max-w-xl text-bad">{error}</p>;
  if (!data) return <div className="mx-auto h-96 max-w-xl animate-pulse rounded-xl bg-panel-2" />;
  const cats = [...new Set(data.fields.map((f) => f.category))];
  return (
    <article className="mx-auto max-w-xl space-y-4">
      <header className="rounded-xl border border-line bg-panel p-4">
        <p className="text-[12px] uppercase tracking-wide text-ink-3">EU battery passport · LMT</p>
        <h1 className="text-xl font-semibold">{data.model}</h1>
        <p className="text-sm text-ink-2">{data.operator}</p>
        <p className="mt-2 font-mono text-[12px] text-ink-3">{data.uid} · serial {data.serial}</p>
        <Badge tone="warn" className="mt-2">Demo passport — not registered with the EU registry</Badge>
      </header>
      {cats.map((c) => (
        <section key={c} className="rounded-xl border border-line bg-panel">
          <h2 className="border-b border-line px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-ink-3">{c}</h2>
          <dl className="divide-y divide-line">
            {data.fields.filter((f) => f.category === c).map((f) => (
              <div key={f.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-3 px-4 py-2 text-sm">
                <dt className="text-ink-2">{f.name}</dt>
                <dd>{f.display ?? <span className="text-ink-3">{f.status === "deferred" ? "Not yet required" : f.status === "under_review" ? "Under review" : "Pending"}</span>}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="text-center text-[12px] text-ink-3">{data.restricted} further fields are available only to persons with a legitimate interest and to authorities.</p>
    </article>
  );
}
