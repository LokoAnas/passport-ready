/**
 * The agent spine. Every PassReady agent is defined with `defineAgent` and gets:
 *  - zod-validated input and output (never leaks unvalidated model text)
 *  - `ctx.llm()` that returns null instead of throwing when the model is
 *    unavailable or misbehaves, so each agent always has a deterministic path
 *  - timing, notes and mode ("llm" | "heuristic" | "merged") on every result
 */
import type { z } from "zod";
import { chatJson, LlmUnavailableError, type ChatJsonRequest, type ChatJsonResult } from "@/lib/llm/client";

export type AgentMode = "llm" | "heuristic" | "merged";

export interface AgentContext {
  runId: string | null;
  /** Typed LLM call; null when unavailable or failed (reason recorded in notes). */
  llm<T>(req: Omit<ChatJsonRequest<T>, "agent" | "agentVersion" | "runId">): Promise<ChatJsonResult<T> | null>;
  note(msg: string): void;
}

export interface AgentResult<O> {
  agent: string;
  version: string;
  output: O;
  mode: AgentMode;
  ms: number;
  llmCalls: number;
  llmFailures: number;
  notes: string[];
}

export class AgentError extends Error {
  constructor(
    readonly agent: string,
    message: string,
    readonly cause?: unknown,
  ) {
    super(`[${agent}] ${message}`);
    this.name = "AgentError";
  }
}

export interface AgentDef<I, O> {
  name: string;
  version: string;
  description: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  run(input: I, ctx: AgentContext): Promise<O>;
}

export interface Agent<I, O> extends AgentDef<I, O> {
  invoke(input: I, opts?: { runId?: string | null }): Promise<AgentResult<O>>;
}

export function defineAgent<I, O>(def: AgentDef<I, O>): Agent<I, O> {
  return {
    ...def,
    async invoke(rawInput, opts = {}) {
      const started = Date.now();
      const inParsed = def.input.safeParse(rawInput);
      if (!inParsed.success) throw new AgentError(def.name, `invalid input: ${inParsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);

      const notes: string[] = [];
      let llmCalls = 0;
      let llmFailures = 0;
      const ctx: AgentContext = {
        runId: opts.runId ?? null,
        note: (m) => notes.push(m),
        async llm(req) {
          try {
            const r = await chatJson({ ...req, agent: def.name, agentVersion: def.version, runId: opts.runId ?? null });
            llmCalls += 1;
            return r;
          } catch (err) {
            if (!(err instanceof LlmUnavailableError)) {
              llmFailures += 1;
              notes.push(`LLM call failed (${(err as Error).name}): ${(err as Error).message.slice(0, 200)} → deterministic path used`);
            }
            return null;
          }
        },
      };

      let output: O;
      try {
        output = await def.run(inParsed.data, ctx);
      } catch (err) {
        throw err instanceof AgentError ? err : new AgentError(def.name, (err as Error).message, err);
      }
      const outParsed = def.output.safeParse(output);
      if (!outParsed.success) throw new AgentError(def.name, `produced invalid output: ${outParsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);

      const mode: AgentMode = llmCalls === 0 ? "heuristic" : llmFailures === 0 && !notes.some((n) => n.startsWith("merged")) ? "llm" : "merged";
      return { agent: def.name, version: def.version, output: outParsed.data, mode, ms: Date.now() - started, llmCalls, llmFailures, notes };
    },
  };
}
