import type { ModelRole, ProviderId } from "@/lib/llm/models";

export type ContenderId = "rules" | ProviderId | "nebius_vl";
export type Suite = "quick" | "full";

export interface AgentResult {
  agent: string; // agent name, e.g. "reader"
  label: string; // "Reader"
  task: string; // one line: what was asked
  score: number | null; // 0..1, null = not applicable
  detail: string; // how the score came about
  costUsd: number;
  seconds: number;
  calls: number;
  failures: number;
  tokensIn: number;
  tokensOut: number;
  models: string[];
}

export interface ContenderResult {
  id: ContenderId;
  label: string;
  unavailable?: string; // e.g. "add NEBIUS_API_KEY"
  error?: string;
  models: Partial<Record<ModelRole, string>> | null;
  agents: AgentResult[];
  overall: {
    extraction: number; // label recall, 0..1
    found: number;
    labels: number;
    pageAccuracy: number; // of found values, share on the labelled page
    scanExtraction?: number; // label recall on the same pages with the text layer removed (image-only)
    located?: number; // share of found values with a location box on the page
    agentScore: number; // mean of agent scores
    costPerPassport: number; // USD, estimate for a 3-document passport
    secondsPerPassport: number; // estimate for a 3-document passport
    totalCost: number;
    totalSeconds: number;
    calls: number;
    failures: number;
  } | null;
}

export interface BenchmarkResults {
  suite: Suite;
  docs: string[];
  labels: number;
  contenders: ContenderResult[];
  startedAt: string;
  finishedAt: string;
}
