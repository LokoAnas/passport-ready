"use client";
import type { PipelineStepRow } from "@/domain/types";
import { Badge, Spinner, cn } from "./ui";

const ms = (s: PipelineStepRow) => (s.finished_at ? new Date(s.finished_at).getTime() - new Date(s.started_at).getTime() : null);

/** Live pipeline timeline: one line per agent step, newest last. */
export function RunSteps({ steps, status, compact }: { steps: PipelineStepRow[]; status?: string | null; compact?: boolean }) {
  if (!steps.length) return <p className="text-sm text-ink-3">{status === "running" ? "Starting…" : "No run yet."}</p>;
  const shown = compact ? steps.slice(-8) : steps;
  return (
    <ol className="space-y-1">
      {compact && steps.length > shown.length && <li className="text-[11px] text-ink-3">… {steps.length - shown.length} earlier steps</li>}
      {shown.map((s) => (
        <li key={s.id} className="flex items-start gap-2 text-sm">
          <span className="mt-0.5 w-4 shrink-0 text-center">
            {s.status === "running" ? <Spinner className="text-accent" /> : s.status === "done" ? <span className="text-ok">✓</span> : s.status === "error" ? <span className="text-bad">✕</span> : <span className="text-ink-3">–</span>}
          </span>
          <span className="w-24 shrink-0 font-medium">{s.agent}</span>
          <span className={cn("min-w-0 flex-1", s.status === "skipped" ? "text-ink-3" : "text-ink-2")}>
            {s.label}
            {s.detail && <span className="block truncate text-[12px] text-ink-3" title={s.detail}>{s.detail}</span>}
          </span>
          {ms(s) !== null && <Badge className="tabular-nums">{(ms(s)! / 1000).toFixed(1)}s</Badge>}
        </li>
      ))}
    </ol>
  );
}
