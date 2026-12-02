import { after, connection, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { benchmarkContenders, contenderLabel, contenderModels, runBenchmark } from "@/benchmark/run";
import { env } from "@/lib/env";
import { priceOf } from "@/lib/llm/models";
import * as repo from "@/lib/store/repo";
import { fail, handle, ok } from "@/lib/http";

export const maxDuration = 300;
const COOLDOWN_MS = 10 * 60_000;

/** Latest runs + what is configured (models and prices per contender). */
export const GET = handle(async () => {
  await connection();
  const runs = await repo.benchmarkRuns(6);
  const contenders = benchmarkContenders().map((c) => ({
    ...c,
    label: contenderLabel(c.id),
    models: c.id === "rules" ? null : Object.fromEntries(Object.entries(contenderModels(c.id) ?? {}).map(([role, m]) => [role, { id: m, price: priceOf(m!) }])),
  }));
  // Demo site: the token is shown on the page so anyone at the event can start a run.
  // Spend stays bounded by the one-run-at-a-time rule and the 10-minute cooldown below.
  return ok({ runs, contenders, canRun: !!env().BENCHMARK_TOKEN, demoToken: env().BENCHMARK_TOKEN ?? null });
});

const Body = z.object({ token: z.string().min(1), suite: z.enum(["quick", "full"]).default("quick") });

/**
 * Start a run. The site is public and runs cost money, so: shared token, one run at a time,
 * and a cooldown. The UI only offers the quick suite (fits the 300 s function limit).
 */
export const POST = handle(async (req: NextRequest) => {
  const secret = env().BENCHMARK_TOKEN;
  if (!secret) return fail(403, "benchmarks are read-only here (BENCHMARK_TOKEN not set)");
  const b = Body.parse(await req.json());
  if (b.token.length !== secret.length || !timingSafeEqual(Buffer.from(b.token), Buffer.from(secret))) return fail(401, "wrong benchmark token");
  const recent = (await repo.benchmarkRuns(3))[0];
  const age = recent ? Date.now() - new Date(recent.started_at).getTime() : Infinity;
  if (recent?.status === "running" && age < 600_000) return fail(409, "a benchmark is already running", { runId: recent.id });
  if (age < COOLDOWN_MS) return fail(429, `cooldown: next run possible in ${Math.ceil((COOLDOWN_MS - age) / 60_000)} min`);
  const run = await repo.startBenchmarkRun(b.suite, benchmarkContenders().filter((c) => c.available).map((c) => c.id));
  after(async () => {
    try {
      const results = await runBenchmark(b.suite, (p) => void repo.updateBenchmarkRun(run.id, { progress: p }).catch(() => undefined));
      await repo.updateBenchmarkRun(run.id, { status: "done", results, finished_at: new Date().toISOString() });
    } catch (e) {
      await repo.updateBenchmarkRun(run.id, { status: "error", error: (e as Error).message.slice(0, 500), finished_at: new Date().toISOString() });
    }
  });
  return ok({ runId: run.id }, { status: 202 });
});
