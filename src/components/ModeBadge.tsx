"use client";
import { usePoll } from "./api";
import { Badge } from "./ui";

type Health = { modes: { llm: string; db: string; search: string; email: string; demoReplay: boolean } };

/** Shows which services run live vs mock, so nobody mistakes a mock demo for a live one. */
export function ModeBadge() {
  const { data } = usePoll<Health>("/api/health", { slowMs: 30000 });
  if (!data) return null;
  const m = data.modes;
  const items: [string, string][] = [["LLM", m.llm], ["DB", m.db], ["Search", m.search], ["Email", m.email]];
  return (
    <div className="flex items-center gap-1" title="live = real service; mock = deterministic local fallback">
      {m.demoReplay && <Badge tone="warn">replay</Badge>}
      {items.map(([k, v]) => (
        <Badge key={k} tone={v === "live" ? "ok" : "muted"}>{k} {v}</Badge>
      ))}
    </div>
  );
}
