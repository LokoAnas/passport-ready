"use client";
import { usePoll } from "./api";
import { Badge } from "./ui";

type Health = { modes: { llm: string; llmProvider: string | null; db: string; search: string; email: string; demoReplay: boolean } };

const PROVIDER: Record<string, string> = { nebius: "Nemotron", anthropic: "Claude", openai: "GPT" };

/** Shows which services run live vs mock, so nobody mistakes a mock demo for a live one. */
export function ModeBadge() {
  const { data } = usePoll<Health>("/api/health", { slowMs: 30000 });
  if (!data) return null;
  const m = data.modes;
  const items: [string, string, string][] = [
    ["LLM", m.llm, m.llmProvider ? PROVIDER[m.llmProvider] ?? m.llmProvider : "mock"],
    ["DB", m.db, m.db],
    ["Search", m.search, m.search],
    ["Email", m.email, m.email],
  ];
  return (
    <div className="flex items-center gap-1" title="live = real service; mock = deterministic local fallback">
      {m.demoReplay && <Badge tone="warn">replay</Badge>}
      {items.map(([k, v, text]) => (
        <span key={k} className={k === "LLM" ? "contents" : "hidden xl:contents"}>
          <Badge tone={v === "live" ? "ok" : "muted"}>{k} {text}</Badge>
        </span>
      ))}
    </div>
  );
}
