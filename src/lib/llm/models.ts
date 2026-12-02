import { env } from "../env";

/**
 * Model roles. Agents ask for a role, never a model id, so swapping models is
 * an env change. Prices: Token Factory, USD per 1M tokens (2 Dec 2026).
 */
export type ModelRole = "fast" | "vision" | "judge" | "fallback";

export function modelFor(role: ModelRole): string {
  const e = env();
  return { fast: e.MODEL_FAST, vision: e.MODEL_VISION, judge: e.MODEL_JUDGE, fallback: e.MODEL_FALLBACK }[role];
}

/** Which roles to try, in order, when a role fails. */
export const FALLBACK_CHAIN: Record<ModelRole, ModelRole[]> = {
  fast: ["fast", "fallback"],
  vision: ["vision", "fallback"], // fallback is text-only: images are dropped, text layer kept
  judge: ["judge", "fallback"],
  fallback: ["fallback"],
};

export const VISION_CAPABLE = new Set(["nvidia/Nemotron-3.5-Super-VL"]);

const PRICES: Record<string, { in: number; out: number }> = {
  "nvidia/Nemotron-3_5-Lightning": { in: 0.06, out: 0.24 },
  "nvidia/Nemotron-3.5-Super-VL": { in: 0.3, out: 0.9 },
  "nvidia/Nemotron-3-Ultra-550b-a55b": { in: 1.0, out: 3.0 },
  "nvidia/nemotron-3-super-120b-a12b": { in: 0.3, out: 0.9 },
  "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": { in: 0.06, out: 0.24 },
};

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const p = PRICES[model];
  if (!p) return 0;
  return (tokensIn * p.in + tokensOut * p.out) / 1_000_000;
}

export function isVisionModel(model: string): boolean {
  return VISION_CAPABLE.has(model) || /-VL\b|vision/i.test(model);
}
