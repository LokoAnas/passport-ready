import { after, type NextRequest } from "next/server";
import * as repo from "@/lib/store/repo";
import { createRun, recompose } from "@/orchestrator/pipeline";
import { fail, handle, ok } from "@/lib/http";

export const maxDuration = 120;

export const POST = handle(async (_req: NextRequest, ctx: RouteContext<"/api/models/[id]/recompose">) => {
  const { id } = await ctx.params;
  const model = await repo.batteryModel(id);
  if (!model) return fail(404, "model not found");
  const run = await createRun("model", model);
  after(() => recompose(id, run.id).catch((e) => console.error("recompose failed", e)));
  return ok({ runId: run.id }, { status: 202 });
});
