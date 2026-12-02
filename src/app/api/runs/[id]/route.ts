import { connection, type NextRequest } from "next/server";
import * as repo from "@/lib/store/repo";
import { fail, handle, ok } from "@/lib/http";

export const GET = handle(async (_req: NextRequest, ctx: RouteContext<"/api/runs/[id]">) => {
  await connection();
  const { id } = await ctx.params;
  const run = await repo.runById(id);
  return run ? ok({ run, steps: await repo.stepsFor(id) }) : fail(404, "run not found");
});
