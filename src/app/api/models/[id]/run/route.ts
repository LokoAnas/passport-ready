import { after, type NextRequest } from "next/server";
import * as repo from "@/lib/store/repo";
import { createRun, runModelPipeline } from "@/orchestrator/pipeline";
import { fail, handle, ok } from "@/lib/http";

export const maxDuration = 300;

/** Start the full pipeline in the background; the UI polls the run. */
export const POST = handle(async (_req: NextRequest, ctx: RouteContext<"/api/models/[id]/run">) => {
  const { id } = await ctx.params;
  const model = await repo.batteryModel(id);
  if (!model) return fail(404, "model not found");
  const running = (await repo.runsForModel(id)).find((r) => r.status === "running" && Date.now() - new Date(r.started_at).getTime() < 300_000);
  if (running) return ok({ runId: running.id, alreadyRunning: true });
  const run = await createRun("model", model);
  after(() => runModelPipeline(id, { runId: run.id }).catch((e) => console.error("pipeline failed", e)));
  return ok({ runId: run.id }, { status: 202 });
});
