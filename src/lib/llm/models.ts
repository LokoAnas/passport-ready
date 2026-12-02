import { AsyncLocalStorage } from "node:async_hooks";
import { defaultProvider, env, providerKey, type Env, type ProviderId } from "../env";

/**
 * Model roles. Agents ask for a role, never a model id, so swapping models or the
 * whole provider (Nemotron on Nebius, Claude, GPT) is an env change.
 */
export type ModelRole = "fast" | "vision" | "judge" | "fallback";
export type { ProviderId };

export const PROVIDER_LABEL: Record<ProviderId, string> = { nebius: "Nemotron", anthropic: "Claude", openai: "GPT" };

/** Effort per role: cheap and quick for high-volume roles, deeper for reading and judging. */
export const EFFORT: Record<ModelRole, "low" | "medium" | "high"> = { fast: "low", vision: "medium", judge: "high", fallback: "low" };

const MODELS: Record<ProviderId, (e: Env) => Record<ModelRole, string>> = {
  nebius: (e) => (e.LLM_PROFILE === "super_vl" ? superVl(e) : tiered(e)),
  anthropic: (e) => ({ fast: e.CLAUDE_MODEL_FAST, vision: e.CLAUDE_MODEL_VISION, judge: e.CLAUDE_MODEL_JUDGE, fallback: e.CLAUDE_MODEL_FALLBACK }),
  openai: (e) => ({ fast: e.OPENAI_MODEL_FAST, vision: e.OPENAI_MODEL_VISION, judge: e.OPENAI_MODEL_JUDGE, fallback: e.OPENAI_MODEL_FALLBACK }),
};

/** Nemotron sized per role: Lightning for fast agents, Super VL for reading, Ultra for judging. */
export function tiered(e: Env = env()): Record<ModelRole, string> {
  return { fast: e.MODEL_FAST, vision: e.MODEL_VISION, judge: e.MODEL_JUDGE, fallback: e.MODEL_FALLBACK };
}

/** Every role on Nemotron 3.5 Super VL; the text-only fallback stays as the safety net. */
export function superVl(e: Env = env()): Record<ModelRole, string> {
  return { fast: e.MODEL_VISION, vision: e.MODEL_VISION, judge: e.MODEL_VISION, fallback: e.MODEL_FALLBACK };
}

// ── Per-call context (benchmark runs several providers in parallel in one process) ──
export interface LlmContext {
  provider?: ProviderId;
  /** Skip the response cache (cassettes still apply unless replay is off): timed benchmark runs. */
  noCache?: boolean;
  /** Force heuristics only (the "rules" contender). */
  disabled?: boolean;
  /** Replace the provider's role → model map for this call (benchmark profiles). */
  models?: Partial<Record<ModelRole, string>>;
  /** Telemetry tap: every finished LLM attempt (benchmark aggregates per agent). */
  onCall?: (c: LlmCallInfo) => void;
}
export interface LlmCallInfo {
  agent: string;
  model: string;
  ok: boolean;
  mode: "llm" | "cache" | "cassette" | "heuristic";
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
}
const als = new AsyncLocalStorage<LlmContext>();

export function withLlm<T>(ctx: LlmContext, fn: () => Promise<T>): Promise<T> {
  return als.run({ ...als.getStore(), ...ctx }, fn);
}
export const llmContext = (): LlmContext => als.getStore() ?? {};

/** Provider for the current call: explicit override, else the configured default. */
export function activeProvider(): ProviderId | null {
  const ctx = llmContext();
  if (ctx.disabled) return null;
  if (ctx.provider) return providerKey(env(), ctx.provider) ? ctx.provider : null;
  return defaultProvider();
}

export function modelFor(role: ModelRole, provider: ProviderId | null = activeProvider()): string {
  return llmContext().models?.[role] ?? MODELS[provider ?? "nebius"](env())[role];
}

export function modelsFor(provider: ProviderId): Record<ModelRole, string> {
  return MODELS[provider](env());
}

/** Which roles to try, in order, when a role fails. */
export const FALLBACK_CHAIN: Record<ModelRole, ModelRole[]> = {
  fast: ["fast", "fallback"],
  vision: ["vision", "fallback"], // Nemotron fallback is text-only: images dropped, text layer kept
  judge: ["judge", "fallback"],
  fallback: ["fallback"],
};

export function providerOfModel(model: string): ProviderId {
  if (model.startsWith("claude-")) return "anthropic";
  if (/^(gpt-|o\d)/.test(model)) return "openai";
  return "nebius";
}

/** USD per 1M tokens (input / output), 2 Dec 2026. Unknown models cost 0 and are flagged in the UI. */
const PRICES: Record<string, { in: number; out: number }> = {
  "nvidia/Nemotron-3_5-Lightning": { in: 0.06, out: 0.24 },
  "nvidia/Nemotron-3.5-Super-VL": { in: 0.3, out: 0.9 },
  "nvidia/Nemotron-3-Ultra-550b-a55b": { in: 1.0, out: 3.0 },
  "nvidia/nemotron-3-super-120b-a12b": { in: 0.3, out: 0.9 },
  "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": { in: 0.06, out: 0.24 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-opus-5-5": { in: 4, out: 20 },
  "claude-fable-5-2": { in: 8, out: 40 },
  "gpt-6-luna": { in: 0.1, out: 0.5 },
  "gpt-6.1-terra": { in: 1, out: 5 },
  "gpt-6.2-sol": { in: 2, out: 10 },
  "gpt-6.2-astra": { in: 8, out: 40 },
};

export const priceOf = (model: string) => PRICES[model] ?? null;

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const p = PRICES[model];
  if (!p) return 0;
  return (tokensIn * p.in + tokensOut * p.out) / 1_000_000;
}

export const VISION_CAPABLE = new Set(["nvidia/Nemotron-3.5-Super-VL"]);

export function isVisionModel(model: string): boolean {
  if (providerOfModel(model) !== "nebius") return true; // current Claude and GPT models all take images
  return VISION_CAPABLE.has(model) || /-VL\b|vision/i.test(model);
}
