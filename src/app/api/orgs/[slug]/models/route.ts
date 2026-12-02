import { connection, type NextRequest } from "next/server";
import { z } from "zod";
import * as repo from "@/lib/store/repo";
import { fail, handle, ok } from "@/lib/http";

export const GET = handle(async (_req: NextRequest, ctx: RouteContext<"/api/orgs/[slug]/models">) => {
  await connection();
  const { slug } = await ctx.params;
  const org = await repo.orgBySlug(slug);
  if (!org) return fail(404, "org not found");
  return ok({ org, models: await repo.batteryModelsForOrg(org.id) });
});

export const POST = handle(async (req: NextRequest, ctx: RouteContext<"/api/orgs/[slug]/models">) => {
  const { slug } = await ctx.params;
  const org = await repo.orgBySlug(slug);
  if (!org) return fail(404, "org not found");
  const body = z.object({ name: z.string().min(2).max(120) }).parse(await req.json());
  const model = await repo.createBatteryModel({ orgId: org.id, name: body.name });
  await repo.audit({ org_id: org.id, battery_model_id: model.id, actor: "user", action: "model.created", payload: { name: body.name } });
  return ok({ model }, { status: 201 });
});
