"use client";
import { usePoll } from "./api";
import { Badge } from "./ui";

type Health = {
  models: Record<string, string>;
  catalog: { total: number; applicable: number };
  agents: { n: number; name: string; label: string; model: string; version: string; description: string; loop: string | null }[];
};

export function AgentRoster() {
  const { data } = usePoll<Health>("/api/health", { slowMs: null });
  return (
    <section>
      <div className="mb-3 flex items-end justify-between">
        <h2 className="text-lg font-semibold">The nine agents</h2>
        {data && <p className="text-[12px] text-ink-3">Catalog: {data.catalog.applicable} applicable of {data.catalog.total} rows</p>}
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(data?.agents ?? []).map((a) => (
          <li key={a.name} className="rounded-xl border border-line bg-panel p-4">
            <div className="mb-1 flex items-center gap-2">
              <span className="grid size-6 place-items-center rounded-full bg-panel-2 text-[11px] font-semibold">{a.n}</span>
              <h3 className="font-semibold">{a.label}</h3>
              <Badge className="ml-auto">{a.model}</Badge>
            </div>
            <p className="text-sm text-ink-2">{a.description}</p>
            {a.loop && <p className="mt-2 text-[12px] text-accent">↻ {a.loop}</p>}
          </li>
        ))}
      </ol>
      {data && (
        <p className="mt-3 text-[12px] text-ink-3">
          Models: {Object.entries(data.models).map(([k, v]) => `${k} = ${v}`).join(" · ")}
        </p>
      )}
    </section>
  );
}
