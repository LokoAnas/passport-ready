/**
 * Nemotron client on Nebius Token Factory (OpenAI-compatible).
 *
 * One entry point, `chatJson`, gives every agent:
 *  - typed output (zod) with JSON extraction, one repair round, then typed failure
 *  - structured-output negotiation: json_schema → json_object → prompt-only, learned per model
 *  - retries with jittered backoff on 429/5xx/timeouts, honouring Retry-After
 *  - empty-content recovery (reasoning models can spend the budget thinking)
 *  - model fallback chain per role (vision → text-only fallback keeps the text layer)
 *  - response cache (store) + cassettes on disk (offline demo replay)
 *  - telemetry: every call → agent_runs with tokens, USD and latency
 */
import OpenAI from "openai";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import pLimit from "p-limit";
import { z } from "zod";
import { env, modes } from "../env";
import { cacheGet, cacheSet, recordAgentRun } from "../store/repo";
import { parseJsonWith } from "./json";
import { costUsd, FALLBACK_CHAIN, isVisionModel, modelFor, type ModelRole } from "./models";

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
  constructor(msg = "No NEBIUS_API_KEY and no recorded cassette for this call") {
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

type JsonMode = "json_schema" | "json_object" | "prompt";
const g = globalThis as unknown as { __passreadyJsonMode?: Map<string, JsonMode>; __passreadyLimit?: ReturnType<typeof pLimit>; __passreadyClient?: OpenAI };
const learnedMode = (g.__passreadyJsonMode ??= new Map());
const limit = (g.__passreadyLimit ??= pLimit(6));

export function llmAvailable(): boolean {
  return modes().llm === "live";
}

function client(): OpenAI {
  const e = env();
  if (!g.__passreadyClient) {
    g.__passreadyClient = new OpenAI({ apiKey: e.NEBIUS_API_KEY, baseURL: e.NEBIUS_BASE_URL, maxRetries: 0, timeout: e.LLM_TIMEOUT_MS });
  }
  return g.__passreadyClient;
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
function schemaInstruction(schema: z.ZodType<unknown>): string {
  let js: unknown;
  try {
    js = z.toJSONSchema(schema);
  } catch {
    js = "(see instructions)";
  }
  return `\n\nOUTPUT FORMAT: reply with ONE JSON object and nothing else (no prose, no markdown). It must validate against this JSON Schema:\n${JSON.stringify(js)}`;
}

function toOpenAIContent(user: ChatJsonRequest<unknown>["user"], allowImages: boolean): OpenAI.Chat.ChatCompletionContentPart[] | string {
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
  const status = (err as { status?: number })?.status;
  return status === 429 || status === 408 || (typeof status === "number" && status >= 500);
}

function isFormatRejection(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const msg = String((err as Error)?.message ?? "");
  return (status === 400 || status === 422) && /response_format|json_schema|json_object|guided|structured/i.test(msg);
}

interface RawCall {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

async function callOnce(model: string, messages: OpenAI.Chat.ChatCompletionMessageParam[], mode: JsonMode, req: ChatJsonRequest<unknown>, maxTokens: number): Promise<RawCall> {
  const body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming = {
    model,
    messages,
    max_tokens: maxTokens,
    temperature: req.temperature ?? 0,
  };
  if (mode === "json_schema") {
    body.response_format = { type: "json_schema", json_schema: { name: req.schemaName, schema: z.toJSONSchema(req.schema) as Record<string, unknown>, strict: false } };
  } else if (mode === "json_object") {
    body.response_format = { type: "json_object" };
  }
  const res = await client().chat.completions.create(body);
  const text = res.choices[0]?.message?.content ?? "";
  return { text, tokensIn: res.usage?.prompt_tokens ?? 0, tokensOut: res.usage?.completion_tokens ?? 0 };
}

/** One model, with format negotiation, retries, empty-content recovery and one repair round. */
async function runOnModel<T>(req: ChatJsonRequest<T>, model: string): Promise<{ data: T; tokensIn: number; tokensOut: number }> {
  const e = env();
  const allowImages = isVisionModel(model);
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: req.system + schemaInstruction(req.schema as z.ZodType<unknown>) },
    { role: "user", content: toOpenAIContent(req.user, allowImages) as string },
  ];
  let mode: JsonMode = e.LLM_JSON_MODE === "auto" ? (learnedMode.get(model) ?? "json_schema") : e.LLM_JSON_MODE;
  let maxTokens = req.maxTokens ?? 4096;
  let tokensIn = 0;
  let tokensOut = 0;
  let repaired = false;

  for (let attempt = 0; attempt <= e.LLM_MAX_RETRIES; attempt++) {
    let raw: RawCall;
    try {
      raw = await limit(() => callOnce(model, messages, mode, req as ChatJsonRequest<unknown>, maxTokens));
    } catch (err) {
      if (isFormatRejection(err) && mode !== "prompt") {
        mode = mode === "json_schema" ? "json_object" : "prompt";
        learnedMode.set(model, mode);
        attempt -= 1; // format negotiation is free
        continue;
      }
      if (isRetriable(err) && attempt < e.LLM_MAX_RETRIES) {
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
    messages.push({ role: "assistant", content: raw.text.slice(0, 8000) });
    messages.push({ role: "user", content: `Your reply could not be used. ${parsed.error}\nReturn the corrected JSON object only.` });
  }
  throw new LlmOutputError("Exhausted retries without a usable reply", model, "");
}

/** Typed LLM call with the full robustness stack. Throws LlmUnavailableError in mock mode. */
export async function chatJson<T>(req: ChatJsonRequest<T>): Promise<ChatJsonResult<T>> {
  const m = modes();
  const chain = FALLBACK_CHAIN[req.role];
  const started = Date.now();

  // 1) Cassettes (offline replay) and cache.
  for (const role of chain) {
    const model = modelFor(role);
    const key = cacheKey(req as ChatJsonRequest<unknown>, model);
    const cas = await readCassette(key);
    if (cas) {
      const parsed = req.schema.safeParse(cas.data);
      if (parsed.success) {
        await safeRecord({ pipeline_run_id: req.runId ?? null, agent: req.agent, agent_version: req.agentVersion, model, mode: "cassette", ok: true, error: null, tokens_in: 0, tokens_out: 0, cost_usd: 0, latency_ms: Date.now() - started });
        return { data: parsed.data, model, mode: "cassette", tokensIn: cas.tokensIn, tokensOut: cas.tokensOut, costUsd: 0, latencyMs: Date.now() - started };
      }
    }
    if (m.llm === "live") {
      const hit = await cacheGet(key).catch(() => null);
      const parsed = hit ? req.schema.safeParse(hit) : null;
      if (parsed?.success) {
        await safeRecord({ pipeline_run_id: req.runId ?? null, agent: req.agent, agent_version: req.agentVersion, model, mode: "cache", ok: true, error: null, tokens_in: 0, tokens_out: 0, cost_usd: 0, latency_ms: Date.now() - started });
        return { data: parsed.data, model, mode: "cache", tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: Date.now() - started };
      }
    }
    break; // cache is keyed on the primary model only
  }

  if (m.llm !== "live" || m.demoReplay) throw new LlmUnavailableError();

  // 2) Live call down the fallback chain.
  let lastErr: unknown;
  for (const role of chain) {
    const model = modelFor(role);
    const t0 = Date.now();
    try {
      const out = await runOnModel(req, model);
      const cost = costUsd(model, out.tokensIn, out.tokensOut);
      const latency = Date.now() - t0;
      await safeRecord({ pipeline_run_id: req.runId ?? null, agent: req.agent, agent_version: req.agentVersion, model, mode: "llm", ok: true, error: null, tokens_in: out.tokensIn, tokens_out: out.tokensOut, cost_usd: cost, latency_ms: latency });
      const key = cacheKey(req as ChatJsonRequest<unknown>, modelFor(chain[0]));
      await cacheSet(key, model, out.data).catch(() => undefined);
      if (m.recordCassettes) await writeCassette(key, { model, data: out.data, tokensIn: out.tokensIn, tokensOut: out.tokensOut, agent: req.agent });
      return { data: out.data, model, mode: "llm", tokensIn: out.tokensIn, tokensOut: out.tokensOut, costUsd: cost, latencyMs: latency };
    } catch (err) {
      lastErr = err;
      await safeRecord({ pipeline_run_id: req.runId ?? null, agent: req.agent, agent_version: req.agentVersion, model, mode: "llm", ok: false, error: String((err as Error).message).slice(0, 500), tokens_in: 0, tokens_out: 0, cost_usd: 0, latency_ms: Date.now() - t0 });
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

/** Raw probe for `npm run doctor`: does this model accept json_schema / images? */
export async function probeModel(model: string, opts: { image?: string } = {}): Promise<{ ok: boolean; jsonSchema: boolean; text: string; error?: string }> {
  const schema = z.object({ ok: z.boolean() });
  const content: OpenAI.Chat.ChatCompletionContentPart[] = [{ type: "text", text: 'Reply with {"ok": true}' }];
  if (opts.image) content.push({ type: "image_url", image_url: { url: `data:image/png;base64,${opts.image}` } });
  const base = { model, max_tokens: 2048, temperature: 0, messages: [{ role: "user" as const, content }] };
  try {
    const r = await client().chat.completions.create({ ...base, response_format: { type: "json_schema", json_schema: { name: "probe", schema: z.toJSONSchema(schema) as Record<string, unknown> } } });
    const text = r.choices[0]?.message?.content ?? "";
    return { ok: parseJsonWith(schema, text).ok, jsonSchema: true, text };
  } catch (err) {
    if (!isFormatRejection(err)) return { ok: false, jsonSchema: false, text: "", error: (err as Error).message };
    try {
      const r = await client().chat.completions.create(base);
      const text = r.choices[0]?.message?.content ?? "";
      return { ok: parseJsonWith(schema, text).ok, jsonSchema: false, text };
    } catch (e2) {
      return { ok: false, jsonSchema: false, text: "", error: (e2 as Error).message };
    }
  }
}

export async function listModels(): Promise<string[]> {
  const out: string[] = [];
  for await (const m of client().models.list()) out.push(m.id);
  return out;
}
