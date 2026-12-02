/**
 * Kit + agent tests against a fake OpenAI-compatible client: no network, deterministic.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import os from "node:os";
import path from "node:path";
import { resetEnvCache } from "@/lib/env";
import { setStore } from "@/lib/store";
import { MemoryStore } from "@/lib/store/memory";
import { chatJson } from "@/lib/llm/client";
import { readerAgent } from "./reader";
import { intakeAgent } from "./intake";
import { chaseWriterAgent } from "./chase";
import { curatorAgent } from "./curator";
import { resolverAgent } from "./resolver";
import { activeProvider, modelFor, withLlm } from "@/lib/llm/models";

type Reply = { status?: number; message?: string; content?: string };
const g = globalThis as unknown as { __passreadyClient?: unknown; __passreadyOpenAI?: unknown; __passreadyAnthropic?: unknown; __passreadyJsonMode?: Map<string, string> };
let calls: Record<string, unknown>[] = [];

function fakeClient(replies: Reply[]) {
  g.__passreadyClient = {
    chat: {
      completions: {
        create: async (body: Record<string, unknown>) => {
          calls.push(body);
          const r = replies.shift() ?? { content: "{}" };
          if (r.status) throw Object.assign(new Error(r.message ?? `HTTP ${r.status}`), { status: r.status, headers: new Headers() });
          return { choices: [{ message: { content: r.content } }], usage: { prompt_tokens: 100, completion_tokens: 50 } };
        },
      },
    },
  };
}

beforeEach(() => {
  process.env.NEBIUS_API_KEY = "test-key";
  process.env.LLM_MAX_RETRIES = "2";
  resetEnvCache();
  setStore(new MemoryStore(path.join(os.tmpdir(), `passready-test-${Math.random().toString(36).slice(2)}`)));
  g.__passreadyJsonMode?.clear();
  calls = [];
});
afterEach(() => {
  process.env.NEBIUS_API_KEY = "";
  process.env.ANTHROPIC_API_KEY = "";
  process.env.OPENAI_API_KEY = "";
  process.env.LLM_PROVIDER = "auto";
  resetEnvCache();
  g.__passreadyClient = undefined;
  g.__passreadyOpenAI = undefined;
  g.__passreadyAnthropic = undefined;
});

const req = { agent: "t", agentVersion: "1", role: "fast" as const, system: "s", user: "u", schema: z.object({ ok: z.boolean() }), schemaName: "t" };

describe("llm kit", () => {
  it("downgrades json_schema → json_object when the provider rejects it", async () => {
    fakeClient([{ status: 400, message: "response_format json_schema not supported" }, { content: '{"ok":true}' }]);
    const r = await chatJson({ ...req, user: "a" });
    expect(r.data.ok).toBe(true);
    expect((calls[0].response_format as { type: string }).type).toBe("json_schema");
    expect((calls[1].response_format as { type: string }).type).toBe("json_object");
  });

  it("strips <think> and markdown fences", async () => {
    fakeClient([{ content: '<think>let me reason {"ok":false}</think>\n```json\n{"ok": true,}\n```' }]);
    expect((await chatJson({ ...req, user: "b" })).data.ok).toBe(true);
  });

  it("runs one repair round with the zod error", async () => {
    fakeClient([{ content: '{"ok":"yes"}' }, { content: '{"ok":true}' }]);
    const r = await chatJson({ ...req, user: "c" });
    expect(r.data.ok).toBe(true);
    const msgs = calls[1].messages as { role: string; content: string }[];
    expect(msgs.at(-1)!.content).toMatch(/Schema validation failed/);
  });

  it("retries on 429 and recovers from empty content", async () => {
    fakeClient([{ status: 429 }, { content: "" }, { content: '{"ok":true}' }]);
    const r = await chatJson({ ...req, user: "d" });
    expect(r.data.ok).toBe(true);
    expect(calls.at(-1)!.max_tokens).toBe(8192);
  });

  it("falls back to the next model in the chain", async () => {
    fakeClient([{ content: "nope" }, { content: "still nope" }, { content: '{"ok":true}' }]);
    const r = await chatJson({ ...req, user: "e" });
    expect(r.model).toBe("nvidia/nemotron-3-super-120b-a12b");
  });

  it("serves the second identical call from cache", async () => {
    fakeClient([{ content: '{"ok":true}' }]);
    await chatJson({ ...req, user: "f" });
    const r = await chatJson({ ...req, user: "f" });
    expect(r.mode).toBe("cache");
    expect(calls).toHaveLength(1);
  });
});

describe("agents", () => {
  const page = "Product: Li-ion battery pack\nRated: 36V 16Ah 576Wh\nModel: ZZ3611005-B\nWeight: 3,2 kg";

  it("Reader keeps verified LLM facts and drops hallucinated quotes", async () => {
    fakeClient([
      {
        content: JSON.stringify({
          facts: [
            { fieldId: "battery_mass", value: "3,2 kg", unit: "kg", quote: "Weight: 3,2 kg", scope: "pack" },
            { fieldId: "expected_lifetime_cycles", value: "1000", unit: "cycles", quote: "Cycle life: 1000 cycles", scope: "pack" },
          ],
          composition: [],
        }),
      },
    ]);
    const r = await readerAgent.invoke({ docType: "sds", page: 1, pageCount: 1, text: page, imagePngBase64: null, docScope: "pack" });
    const ids = r.output.facts.map((f) => f.fieldId);
    expect(ids).not.toContain("expected_lifetime_cycles");
    expect(r.output.dropped.join(" ")).toMatch(/quote not found/);
    const mass = r.output.facts.find((f) => f.fieldId === "battery_mass")!;
    expect(mass).toMatchObject({ value: 3.2, extractor: "both" });
    expect(mass.confidence).toBeGreaterThan(0.8);
  });

  it("Reader works with no LLM at all", async () => {
    process.env.NEBIUS_API_KEY = "";
    resetEnvCache();
    const r = await readerAgent.invoke({ docType: "sds", page: 1, pageCount: 1, text: page, imagePngBase64: null, docScope: "pack" });
    expect(r.mode).toBe("heuristic");
    expect(r.output.facts.find((f) => f.fieldId === "rated_capacity")?.value).toBe(16);
  });

  it("Intake ignores model codes the LLM invented", async () => {
    fakeClient([{ content: JSON.stringify({ docType: "sds", confidence: 0.9, languages: ["en"], manufacturerName: "Dongguan Greenway Battery Co., Ltd", supplierName: null, brandName: null, modelCodes: ["ZZ3611005-B", "FAKE-9999"], articleNumbers: [], scope: "pack", reason: "SDS sections" }) }]);
    const r = await intakeAgent.invoke({ fileName: "x.pdf", pages: [{ page: 1, text: `Safety Data Sheet\n${page}` }] });
    expect(r.output.modelCodes).toContain("ZZ3611005-B");
    expect(r.output.modelCodes).not.toContain("FAKE-9999");
  });

  it("Chase Writer rejects LLM framing that adds numbers and keeps the deadline", async () => {
    const framing = (extra: string) => ({ subject: "Request", intro: `Please reply by 2027-01-15. ${extra}`, closing: "Thanks" });
    fakeClient([{ content: JSON.stringify({ en: framing("We pay 5000 EUR."), zh: framing(""), de: framing("") }) }]);
    const r = await chaseWriterAgent.invoke({ supplierName: "Greenway", brandName: "Brand A", modelLabel: "SideClick", modelCodes: [], deadline: "2027-01-15", languages: ["en", "zh"], gaps: [{ fieldId: "battery_mass", askFor: "mass", evidenceDoc: "pack specification sheet" }] });
    expect(r.output.checks.framingFromLlm).toBe(false);
    expect(r.output.checks.strayNumbers).toContain("5000");
    expect(r.output.body.zh).toContain("电池重量");
    expect(r.output.body.en).toContain("2027-01-15");
  });

  it("Curator: LLM may name an abbreviated supplier, but only a matching pack counts", async () => {
    const graph = { suppliers: [{ id: "s-gw", key: "greenway", name: "Dongguan Greenway Battery Co., Ltd", aliases: ["Greenway"] }], models: [{ id: "m-zz36", supplierId: "s-gw", key: "ZZ3611005B", codes: ["ZZ3611005-B"], fingerprint: { voltage_v: 36, capacity_ah: 16, energy_wh: 576 } }] };
    fakeClient([{ content: JSON.stringify({ existingIndex: 0, reason: "GW = Greenway" }) }, { content: JSON.stringify({ existingIndex: 0, reason: "wrong guess" }) }]);
    const ok = await curatorAgent.invoke({ op: "prefill", supplierQuery: "Dongguan GW Battery", invoiceLine: "Rahmenakku 36 V / 16,0 Ah", ...graph });
    expect(ok.output).toMatchObject({ supplierModelId: "m-zz36", matchType: "llm", needsConfirmation: true });
    const trap = await curatorAgent.invoke({ op: "prefill", supplierQuery: "Bosch", invoiceLine: "PowerTube 625 Wh", ...graph });
    expect(trap.output).toMatchObject({ supplierModelId: null, matchType: "none" });
  });

  it("Curator never publishes private documents", async () => {
    const r = await curatorAgent.invoke({ op: "publish", document: { id: "d", tier: "private", sourceUrl: "https://x.example/a.pdf", docType: "sds", title: "t" }, supplierName: "Greenway", modelKey: "ZZ1", facts: [], suppliers: [] });
    expect(r.output).toMatchObject({ admitted: false });
  });

  it("Resolver links a DoC to a sibling pack by specs and asks for confirmation", async () => {
    process.env.NEBIUS_API_KEY = "";
    resetEnvCache();
    const intake = (o: object) => ({ docType: "sds" as const, docTypeConfidence: 0.9, languages: ["de"], supplierName: null, manufacturerName: "Dongguan Greenway Battery Co., Ltd", brandName: null, modelCodes: [], articleNumbers: [], scope: "pack" as const, needsReview: false, reasons: [], mode: "heuristic" as const, ...o });
    const fp = { voltage_v: 36, capacity_ah: 16, energy_wh: 576 };
    const r = await resolverAgent.invoke({
      documents: [
        { documentId: "doc", title: "DoC", intake: intake({ docType: "doc", manufacturerName: "Prophete", articleNumbers: ["300715"] }), fingerprint: fp },
        { documentId: "sds", title: "SDS", intake: intake({ modelCodes: ["ZZ3611005-B"] }), fingerprint: fp },
        { documentId: "cell", title: "Cell", intake: intake({ docType: "cell_datasheet", scope: "cell", manufacturerName: "Samsung SDI", modelCodes: ["INR21700-50E"] }), fingerprint: { voltage_v: 3.6 } },
      ],
      knownModels: [],
      supplierHint: null,
    });
    const by = (id: string) => r.output.links.find((l) => l.documentId === id)!;
    expect(by("sds")).toMatchObject({ matchType: "new_model", modelKey: "ZZ3611005B" });
    expect(by("doc")).toMatchObject({ matchType: "spec_fingerprint", modelKey: "ZZ3611005B", needsConfirmation: true });
    expect(by("cell")).toMatchObject({ matchType: "none", modelKey: null });
  });
});

type ClaudeReply = { text?: string; stop_reason?: string; category?: string };
let claudeCalls: Record<string, unknown>[] = [];
function fakeClaude(replies: ClaudeReply[]) {
  claudeCalls = [];
  g.__passreadyAnthropic = {
    beta: {
      messages: {
        create: async (body: Record<string, unknown>) => {
          claudeCalls.push(body);
          const r = replies.shift() ?? { text: "{}" };
          return { content: r.text !== undefined ? [{ type: "text", text: r.text }] : [], stop_reason: r.stop_reason ?? "end_turn", stop_details: r.category ? { type: "refusal", category: r.category } : null, usage: { input_tokens: 120, output_tokens: 40 } };
        },
      },
    },
  };
}

describe("providers", () => {
  it("auto picks nebius → anthropic → openai, and LLM_PROVIDER forces one", () => {
    process.env.NEBIUS_API_KEY = "";
    process.env.ANTHROPIC_API_KEY = "a";
    process.env.OPENAI_API_KEY = "o";
    resetEnvCache();
    expect(activeProvider()).toBe("anthropic");
    process.env.LLM_PROVIDER = "openai";
    resetEnvCache();
    expect(activeProvider()).toBe("openai");
    expect(modelFor("vision")).toBe("gpt-6.2-astra");
  });

  it("Claude: structured output, effort per role, images as base64 blocks", async () => {
    process.env.NEBIUS_API_KEY = "";
    process.env.ANTHROPIC_API_KEY = "a";
    resetEnvCache();
    fakeClaude([{ text: '{"ok":true}' }]);
    const r = await chatJson({ ...req, role: "vision", user: [{ type: "text", text: "page" }, { type: "image", mime: "image/png", base64: "AAAA" }] });
    expect(r).toMatchObject({ data: { ok: true }, model: "claude-opus-5-5" });
    const body = claudeCalls[0] as { output_config: { effort: string; format: { type: string; schema: { additionalProperties: boolean } } }; fallbacks?: string; messages: { content: { type: string }[] }[] };
    expect(body.output_config.effort).toBe("medium");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.output_config.format.schema.additionalProperties).toBe(false);
    expect(body.fallbacks).toBe("default");
    expect(body.messages[0].content.map((c) => c.type)).toEqual(["text", "image"]);
    expect(r.costUsd).toBeGreaterThan(0);
  });

  it("Claude: a refusal moves down the fallback chain", async () => {
    process.env.NEBIUS_API_KEY = "";
    process.env.ANTHROPIC_API_KEY = "a";
    resetEnvCache();
    fakeClaude([{ stop_reason: "refusal", category: "cyber" }, { text: '{"ok":true}' }]);
    const r = await chatJson({ ...req, role: "judge", user: "refuse-then-fallback" });
    expect(r.model).toBe("claude-sonnet-5-5");
  });

  it("GPT: max_completion_tokens + reasoning_effort, no temperature", async () => {
    process.env.NEBIUS_API_KEY = "";
    process.env.OPENAI_API_KEY = "o";
    resetEnvCache();
    calls = [];
    g.__passreadyOpenAI = { chat: { completions: { create: async (body: Record<string, unknown>) => (calls.push(body), { choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) } } };
    const r = await chatJson({ ...req, user: "gpt" });
    expect(r.model).toBe("gpt-6-luna");
    expect(calls[0]).toMatchObject({ reasoning_effort: "low" });
    expect(calls[0].max_completion_tokens).toBeGreaterThanOrEqual(16000);
    expect(calls[0]).not.toHaveProperty("temperature");
    expect(calls[0]).not.toHaveProperty("max_tokens");
  });

  it("withLlm isolates parallel providers and the rules-only contender", async () => {
    process.env.ANTHROPIC_API_KEY = "a";
    process.env.OPENAI_API_KEY = "o";
    resetEnvCache();
    const [a, b, c, d] = await Promise.all([
      withLlm({ provider: "anthropic" }, async () => activeProvider()),
      withLlm({ provider: "openai" }, async () => activeProvider()),
      withLlm({ provider: "nebius" }, async () => activeProvider()),
      withLlm({ disabled: true }, async () => activeProvider()),
    ]);
    expect([a, b, c, d]).toEqual(["anthropic", "openai", "nebius", null]);
    const r = await withLlm({ disabled: true }, () => readerAgent.invoke({ docType: "sds", page: 1, pageCount: 1, text: page0, imagePngBase64: null, docScope: "pack" }));
    expect(r.mode).toBe("heuristic");
  });
});

const page0 = "Product: Li-ion battery pack\nRated: 36V 16Ah 576Wh";
