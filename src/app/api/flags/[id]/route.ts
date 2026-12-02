import type { NextRequest } from "next/server";
import { z } from "zod";
import * as repo from "@/lib/store/repo";
import { handle, ok } from "@/lib/http";

const Body = z.object({ resolution: z.enum(["accepted", "overridden"]), reason: z.string().max(1000).nullable().default(null), actor: z.string().min(2).max(80) });

/** Accept a flag, or override it with a written reason (liability trail, audited). */
export const POST = handle(async (req: NextRequest, ctx: RouteContext<"/api/flags/[id]">) => {
  const { id } = await ctx.params;
  const b = Body.parse(await req.json());
  const flag = await repo.resolveFlag(id, b.resolution, b.actor, b.reason);
  const model = flag?.battery_model_id ? await repo.batteryModel(flag.battery_model_id) : null;
  await repo.audit({ org_id: model?.org_id ?? null, battery_model_id: flag?.battery_model_id ?? null, actor: b.actor, action: `flag.${b.resolution}`, payload: { flagId: id, rule: flag?.rule_id, reason: b.reason } });
  return ok({ flag });
});
