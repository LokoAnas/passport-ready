/**
 * Claude transport (official Anthropic SDK). One attempt per call; retries, repair,
 * fallback chain, cache and telemetry stay in client.ts so every provider gets the
 * same robustness stack.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlockParam, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { env } from "../env";
import type { ContentPart } from "./client";

const g = globalThis as unknown as { __passreadyAnthropic?: Anthropic };

export function anthropicClient(): Anthropic {
  const e = env();
  return (g.__passreadyAnthropic ??= new Anthropic({ apiKey: e.ANTHROPIC_API_KEY, maxRetries: 0, timeout: e.LLM_TIMEOUT_MS }));
}

/** Claude declined on safety grounds; the client moves on down the fallback chain. */
export class LlmRefusalError extends Error {
  constructor(
    readonly model: string,
    readonly category: string | null,
  ) {
    super(`${model} refused (${category ?? "no category"})`);
    this.name = "LlmRefusalError";
  }
}

export interface AnthropicTurn {
  role: "user" | "assistant";
  content: string | ContentPart[];
}

// Structured outputs accept a JSON Schema subset: drop validation-only keywords
// (zod still validates them afterwards) and close every object.
const DROP = new Set(["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "pattern", "format", "minItems", "maxItems", "default", "multipleOf"]);
export function toClaudeSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toClaudeSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (!DROP.has(k)) out[k] = toClaudeSchema(v);
  if (out.type === "object" && out.properties && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

function toBlocks(content: string | ContentPart[]): string | BetaContentBlockParam[] {
  if (typeof content === "string") return content;
  return content.map((p) => (p.type === "text" ? { type: "text" as const, text: p.text } : { type: "image" as const, source: { type: "base64" as const, media_type: p.mime, data: p.base64 } }));
}

/** Opus / Sonnet 5.5 / Fable accept server-side refusal fallbacks; Haiku does not. */
const supportsFallbacks = (model: string) => /^claude-(opus|fable|sonnet-5-5)/.test(model);

export async function callClaude(a: {
  model: string;
  system: string;
  turns: AnthropicTurn[];
  schema: Record<string, unknown> | null; // null = prompt-only JSON
  maxTokens: number;
  effort: "low" | "medium" | "high";
}): Promise<{ text: string; tokensIn: number; tokensOut: number }> {
  const messages: BetaMessageParam[] = a.turns.map((t) => ({ role: t.role, content: toBlocks(t.content) }));
  const fallback = supportsFallbacks(a.model);
  const res = await anthropicClient().beta.messages.create({
    model: a.model,
    // Thinking is adaptive on current models and counts against max_tokens: leave room.
    max_tokens: Math.max(a.maxTokens, 16_000),
    system: a.system,
    messages,
    output_config: { effort: a.effort, ...(a.schema ? { format: { type: "json_schema" as const, schema: a.schema } } : {}) },
    ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });
  if (res.stop_reason === "refusal") throw new LlmRefusalError(a.model, res.stop_details?.category ?? null);
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const u = res.usage;
  return { text, tokensIn: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), tokensOut: u.output_tokens ?? 0 };
}

export function isAnthropicFormatRejection(err: unknown): boolean {
  return err instanceof Anthropic.BadRequestError && /output_config|format|schema/i.test(err.message);
}

export function isAnthropicRetriable(err: unknown): boolean {
  return err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError || err instanceof Anthropic.APIConnectionError || (err instanceof Anthropic.APIError && (err.status === 408 || err.status === 529));
}

export async function listClaudeModels(): Promise<string[]> {
  const out: string[] = [];
  for await (const m of anthropicClient().models.list()) out.push(m.id);
  return out;
}
