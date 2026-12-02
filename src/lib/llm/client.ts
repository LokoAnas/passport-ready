/**
 * LLM client for every agent: Nemotron on Nebius Token Factory (OpenAI-compatible),
 * Claude (Anthropic SDK) or GPT (OpenAI). Agents ask for a role; the provider comes
 * from env (LLM_PROVIDER) or a per-call override (`withLlm`, used by the benchmark).
 *
 * One entry point, `chatJson`, gives every agent the same robustness stack on every provider:
 *  - typed output (zod) with JSON extraction, one repair round, then typed failure
 *  - structured-output negotiation: json_schema → json_object → prompt-only, learned per model
 *  - retries with jittered backoff on 429/5xx/timeouts, honouring Retry-After
 *  - empty-content recovery (reasoning models can spend the budget thinking)
 *  - model fallback chain per role; refusals move down the chain
 *  - response cache (store) + cassettes on disk (offline demo replay)
 *  - telemetry: every call → agent_runs with tokens, USD and latency
 */
import OpenAI from "openai";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import pLimit from "p-limit";
import { z } from "zod";
import { env, modes, type ProviderId } from "../env";
import { cacheGet, cacheSet, recordAgentRun } from "../store/repo";
import { parseJsonWith } from "./json";
import { activeProvider, costUsd, EFFORT, FALLBACK_CHAIN, isVisionModel, llmContext, modelFor, providerOfModel, type ModelRole } from "./models";
import { callClaude, isAnthropicFormatRejection, isAnthropicRetriable, listClaudeModels, LlmRefusalError, toClaudeSchema, type AnthropicTurn } from "./anthropic";

export type ContentPart = { type: "text"; text: string } | { type: "image"; mime: "image/png" | "image/jpeg"; base64: string };

export interface ChatJsonRequest<T> {
  agent: string;
  agentVersion: string;
  role: ModelRole;
  system: string;
  user: string | ContentPart[];
  schema: z.ZodType<T>;
  schemaName: string;
  maxTokens?: number;
  temperature?: number;
  runId?: string | null;
}

export interface ChatJsonResult<T> {
  data: T;
  model: string;
  mode: "llm" | "cache" | "cassette";
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
}

export class LlmUnavailableError extends Error {
  constructor(msg = "No LLM provider key (Nebius, Anthropic or OpenAI) and no recorded cassette for this call") {
    super(msg);
    this.name = "LlmUnavailableError";
  }
}

export class LlmOutputError extends Error {
  constructor(
    msg: string,
    readonly model: string,
    readonly lastText: string,
  ) {
    super(msg);
    this.name = "LlmOutputError";
  }
}

export { LlmRefusalError };

type JsonMode = "json_schema" | "json_object" | "prompt";
const g = globalThis as unknown as {
  __passreadyJsonMode?: Map<string, JsonMode>;
  __passreadyClient?: OpenAI; // Nebius (tests inject a fake here)
  __passreadyOpenAI?: OpenAI; // OpenAI (tests inject a fake here)
};
const learnedMode = (g.__passreadyJsonMode ??= new Map());
// Concurrency cap per provider, so parallel providers (benchmark) don't throttle each other.
const limits = new Map<ProviderId, ReturnType<typeof pLimit>>();
// Nebius workers overload under event load (529): fewer parallel calls there.
const CONCURRENCY: Record<ProviderId, number> = { nebius: 4, anthropic: 8, openai: 8 };
const limitFor = (p: ProviderId) => limits.get(p) ?? limits.set(p, pLimit(CONCURRENCY[p])).get(p)!;

export function llmAvailable(): boolean {
  return activeProvider() !== null;
}

function openaiCompatClient(p: "nebius" | "openai"): OpenAI {
  const e = env();
  if (p === "nebius") return (g.__passreadyClient ??= new OpenAI({ apiKey: e.NEBIUS_API_KEY, baseURL: e.NEBIUS_BASE_URL, maxRetries: 0, timeout: e.LLM_TIMEOUT_MS }));
  return (g.__passreadyOpenAI ??= new OpenAI({ apiKey: e.OPENAI_API_KEY, baseURL: e.OPENAI_BASE_URL, maxRetries: 0, timeout: e.LLM_TIMEOUT_MS }));
}

// ── Cache keys & cassettes ─────────────────────────────────────────────
function hashUser(user: ChatJsonRequest<unknown>["user"]): unknown {
  if (typeof user === "string") return user;
  return user.map((p) => (p.type === "text" ? p : { type: "image", sha: createHash("sha256").update(p.base64).digest("hex") }));
}

export function cacheKey(req: ChatJsonRequest<unknown>, model: string): string {
  return createHash("sha256")
    .update(JSON.stringify({ v: 1, model, agent: req.agent, av: req.agentVersion, s: req.system, u: hashUser(req.user), n: req.schemaName }))
    .digest("hex");
}

const cassetteDir = () => path.resolve(process.cwd(), "data", "cassettes");

async function readCassette(key: string): Promise<{ model: string; data: unknown; tokensIn: number; tokensOut: number } | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(cassetteDir(), `${key}.json`), "utf8"));
  } catch {
    return null;
  }
}

async function writeCassette(key: string, payload: unknown) {
  await fs.mkdir(cassetteDir(), { recursive: true });
  await fs.writeFile(path.join(cassetteDir(), `${key}.json`), JSON.stringify(payload, null, 1));
}

// ── Messages ───────────────────────────────────────────────────────────
function jsonSchemaOf(schema: z.ZodType<unknown>): Record<string, unknown> | null {
  try {
    return z.toJSONSchema(schema) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function schemaInstruction(schema: z.ZodType<unknown>): string {
  const js = jsonSchemaOf(schema) ?? "(see instructions)";
  return `\n\nOUTPUT FORMAT: reply with ONE JSON object and nothing else (no prose, no markdown). It must validate against this JSON Schema:\n${JSON.stringify(js)}`;
}

function toOpenAIContent(user: string | ContentPart[], allowImages: boolean): OpenAI.Chat.ChatCompletionContentPart[] | string {
  if (typeof user === "string") return user;
  const parts: OpenAI.Chat.ChatCompletionContentPart[] = [];
  for (const p of user) {
    if (p.type === "text") parts.push({ type: "text", text: p.text });
    else if (allowImages) parts.push({ type: "image_url", image_url: { url: `data:${p.mime};base64,${p.base64}` } });
  }
  return parts;
}

// ── Retry policy ───────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryDelay(attempt: number, err: unknown): number {
  const ra = (err as { headers?: Headers })?.headers?.get?.("retry-after");
  if (ra && Number.isFinite(Number(ra))) return Math.min(Number(ra) * 1000, 20_000);
  return Math.min(500 * 2 ** attempt, 8_000) + Math.random() * 400;
}

function isRetriable(err: unknown): boolean {
  if (err instanceof OpenAI.APIConnectionTimeoutError || err instanceof OpenAI.APIConnectionError) return true;
  if (isAnthropicRetriable(err)) return true;
  const status = (err as { status?: number })?.status;
  return status === 429 || status === 408 || status === 529 || (typeof status === "number" && status >= 500);
}

function isFormatRejection(err: unknown): boolean {
  if (isAnthropicFormatRejection(err)) return true;
  const status = (err as { status?: number })?.status;
  const msg = String((err as Error)?.message ?? "");
  return (status === 400 || status === 422) && /response_format|json_schema|json_object|guided|structured|output_config/i.test(msg);
}

interface RawCall {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

/** Provider-neutral conversation: the system prompt plus user/assistant turns. */
interface Convo {
  system: string;
  turns: AnthropicTurn[];
}

async function callOnce(provider: ProviderId, model: string, convo: Convo, mode: JsonMode, req: ChatJsonRequest<unknown>, maxTokens: number): Promise<RawCall> {
  const effort = EFFORT[req.role];
  if (provider === "anthropic") {
    const schema = mode === "json_schema" ? (toClaudeSchema(jsonSchemaOf(req.schema)) as Record<string, unknown> | null) : null;
    return callClaude({ model, system: convo.system, turns: convo.turns, schema, maxTokens, effort });
  }
  const allowImages = isVisionModel(model);
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: convo.system },
    ...convo.turns.map((t) => (t.role === "user" ? { role: "user" as const, content: toOpenAIContent(t.content, allowImages) as string } : { role: "assistant" as const, content: String(t.content) })),
  ];
  const body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming = { model, messages };
  if (provider === "openai") {
    // GPT-6 family: reasoning models. max_completion_tokens includes reasoning; temperature is fixed.
    Object.assign(body, { max_completion_tokens: Math.max(maxTokens, 16_000), reasoning_effort: effort });
  } else {
    Object.assign(body, { max_tokens: maxTokens, temperature: req.temperature ?? 0 });
  }
  if (mode === "json_schema") {
    body.response_format = { type: "json_schema", json_schema: { name: req.schemaName, schema: jsonSchemaOf(req.schema) ?? {}, strict: false } };
  } else if (mode === "json_object") {
    body.response_format = { type: "json_object" };
  }
  const res = await openaiCompatClient(provider).chat.completions.create(body);
  const text = res.choices[0]?.message?.content ?? "";
  return { text, tokensIn: res.usage?.prompt_tokens ?? 0, tokensOut: res.usage?.completion_tokens ?? 0 };
}

/** One model, with format negotiation, retries, empty-content recovery and one repair round. */
async function runOnModel<T>(req: ChatJsonRequest<T>, model: string): Promise<{ data: T; tokensIn: number; tokensOut: number }> {
  const e = env();
  const provider = providerOfModel(model);
  const convo: Convo = { system: req.system + schemaInstruction(req.schema as z.ZodType<unknown>), turns: [{ role: "user", content: req.user }] };
  let mode: JsonMode = e.LLM_JSON_MODE === "auto" ? (learnedMode.get(model) ?? "json_schema") : e.LLM_JSON_MODE;
  if (provider === "anthropic" && mode === "json_object") mode = "prompt"; // Claude has schema or prompt, no bare JSON mode
  let maxTokens = req.maxTokens ?? 4096;
  let tokensIn = 0;
  let tokensOut = 0;
  let repaired = false;

  // Overloaded (529) shared GPU pools usually clear within seconds: allow two extra tries there.
  const maxRetries = e.LLM_MAX_RETRIES + (provider === "nebius" ? 2 : 0);
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let raw: RawCall;
    try {
      raw = await limitFor(provider)(() => callOnce(provider, model, convo, mode, req as ChatJsonRequest<unknown>, maxTokens));
    } catch (err) {
      if (isFormatRejection(err) && mode !== "prompt") {
        mode = mode === "json_schema" && provider !== "anthropic" ? "json_object" : "prompt";
        learnedMode.set(model, mode);
        attempt -= 1; // format negotiation is free
        continue;
      }
      if (isRetriable(err) && attempt < maxRetries) {
        await sleep(retryDelay(attempt, err));
        continue;
      }
      throw err;
    }
    tokensIn += raw.tokensIn;
    tokensOut += raw.tokensOut;

    if (!raw.text.trim()) {
      // Reasoning ate the budget: double it and retry.
      maxTokens = Math.min(maxTokens * 2, 32_768);
      continue;
    }
    const parsed = parseJsonWith(req.schema, raw.text);
    if (parsed.ok) {
      if (e.LLM_JSON_MODE === "auto") learnedMode.set(model, mode);
      return { data: parsed.data, tokensIn, tokensOut };
    }
    if (repaired) throw new LlmOutputError(parsed.error, model, raw.text);
    repaired = true;
    convo.turns.push({ role: "assistant", content: raw.text.slice(0, 8000) });
    convo.turns.push({ role: "user", content: `Your reply could not be used. ${parsed.error}\nReturn the corrected JSON object only.` });
  }
  throw new LlmOutputError("Exhausted retries without a usable reply", model, "");
}

/** Typed LLM call with the full robustness stack. Throws LlmUnavailableError when no provider applies. */
export async function chatJson<T>(req: ChatJsonRequest<T>): Promise<ChatJsonResult<T>> {
  const m = modes();
  const ctx = llmContext();
  const provider = activeProvider();
  const chain = FALLBACK_CHAIN[req.role];
  const started = Date.now();
  const record = (r: Omit<Parameters<typeof recordAgentRun>[0], "pipeline_run_id" | "agent" | "agent_version">) => {
    ctx.onCall?.({ agent: req.agent, model: r.model ?? "", ok: r.ok, mode: r.mode, tokensIn: r.tokens_in, tokensOut: r.tokens_out, costUsd: Number(r.cost_usd), latencyMs: r.latency_ms });
    return safeRecord({ pipeline_run_id: req.runId ?? null, agent: req.agent, agent_version: req.agentVersion, ...r });
  };

  if (ctx.disabled) throw new LlmUnavailableError("LLM disabled for this call (rules-only contender)");

  // 1) Cassettes (offline replay) and cache. Skipped for timed benchmark runs.
  if (!ctx.noCache) {
    const model = modelFor(chain[0], provider);
    const key = cacheKey(req as ChatJsonRequest<unknown>, model);
    const cas = await readCassette(key);
    const fromCas = cas ? req.schema.safeParse(cas.data) : null;
    if (fromCas?.success) {
      await record({ model, mode: "cassette", ok: true, error: null, tokens_in: 0, tokens_out: 0, cost_usd: 0, latency_ms: Date.now() - started });
      return { data: fromCas.data, model, mode: "cassette", tokensIn: cas!.tokensIn, tokensOut: cas!.tokensOut, costUsd: 0, latencyMs: Date.now() - started };
    }
    if (provider) {
      const hit = await cacheGet(key).catch(() => null);
      const parsed = hit ? req.schema.safeParse(hit) : null;
      if (parsed?.success) {
        await record({ model, mode: "cache", ok: true, error: null, tokens_in: 0, tokens_out: 0, cost_usd: 0, latency_ms: Date.now() - started });
        return { data: parsed.data, model, mode: "cache", tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: Date.now() - started };
      }
    }
  }

  if (!provider || m.demoReplay) throw new LlmUnavailableError();

  // 2) Live call down the fallback chain.
  let lastErr: unknown;
  for (const role of chain) {
    const model = modelFor(role, provider);
    const t0 = Date.now();
    try {
      const out = await runOnModel(req, model);
      const cost = costUsd(model, out.tokensIn, out.tokensOut);
      const latency = Date.now() - t0;
      await record({ model, mode: "llm", ok: true, error: null, tokens_in: out.tokensIn, tokens_out: out.tokensOut, cost_usd: cost, latency_ms: latency });
      if (!ctx.noCache) {
        const key = cacheKey(req as ChatJsonRequest<unknown>, modelFor(chain[0], provider));
        await cacheSet(key, model, out.data).catch(() => undefined);
        if (m.recordCassettes) await writeCassette(key, { model, data: out.data, tokensIn: out.tokensIn, tokensOut: out.tokensOut, agent: req.agent });
      }
      return { data: out.data, model, mode: "llm", tokensIn: out.tokensIn, tokensOut: out.tokensOut, costUsd: cost, latencyMs: latency };
    } catch (err) {
      lastErr = err;
      await record({ model, mode: "llm", ok: false, error: String((err as Error).message).slice(0, 500), tokens_in: 0, tokens_out: 0, cost_usd: 0, latency_ms: Date.now() - t0 });
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) break; // bad key: fallback won't help
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function safeRecord(r: Parameters<typeof recordAgentRun>[0]) {
  try {
    await recordAgentRun(r);
  } catch {
    /* telemetry must never break a run */
  }
}

/** Raw probe for `npm run doctor`: does this model return usable JSON (with an optional image)? */
export async function probeModel(model: string, opts: { image?: string } = {}): Promise<{ ok: boolean; jsonSchema: boolean; text: string; error?: string }> {
  const schema = z.object({ ok: z.boolean() });
  const provider = providerOfModel(model);
  const user: ContentPart[] = [{ type: "text", text: 'Reply with {"ok": true}' }];
  if (opts.image) user.push({ type: "image", mime: "image/png", base64: opts.image });
  const req = { agent: "doctor", agentVersion: "1", role: "fast" as const, system: "You answer with JSON only.", user, schema, schemaName: "probe", maxTokens: 2048 };
  const convo: Convo = { system: req.system, turns: [{ role: "user", content: user }] };
  try {
    const r = await callOnce(provider, model, convo, "json_schema", req, 2048);
    return { ok: parseJsonWith(schema, r.text).ok, jsonSchema: true, text: r.text };
  } catch (err) {
    if (!isFormatRejection(err)) return { ok: false, jsonSchema: false, text: "", error: (err as Error).message };
    try {
      const r = await callOnce(provider, model, convo, "prompt", req, 2048);
      return { ok: parseJsonWith(schema, r.text).ok, jsonSchema: false, text: r.text };
    } catch (e2) {
      return { ok: false, jsonSchema: false, text: "", error: (e2 as Error).message };
    }
  }
}

export async function listModels(provider: ProviderId = "nebius"): Promise<string[]> {
  if (provider === "anthropic") return listClaudeModels();
  const out: string[] = [];
  for await (const m of openaiCompatClient(provider).models.list()) out.push(m.id);
  return out;
}
