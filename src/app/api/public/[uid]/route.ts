import { connection, type NextRequest } from "next/server";
import { LMT_FIELDS, CATEGORY_LABEL } from "@/domain/fields/lmt-v4";
import * as repo from "@/lib/store/repo";
import { fail, handle, ok } from "@/lib/http";

/** Public passport for one battery: only fields with public access are returned. */
export const GET = handle(async (_req: NextRequest, ctx: RouteContext<"/api/public/[uid]">) => {
  await connection();
  const { uid } = await ctx.params;
  const battery = await repo.batteryByUid(uid);
  if (!battery) return fail(404, "unknown battery");
  const model = (await repo.batteryModel(battery.battery_model_id))!;
  const org = await repo.orgById(model.org_id);
  const passport = await repo.passportFor(model.id);
  const fields = LMT_FIELDS.filter((f) => f.access === "public" && f.status !== "na").map((f) => {
    const row = passport.find((p) => p.field_id === f.id);
    let display = row?.status === "filled" ? row.display : null;
    if (f.id === "unique_identifier") display = battery.uid;
    if (f.id === "batch_or_serial") display = [battery.serial, battery.batch].filter(Boolean).join(" / ");
    if (f.id === "manufacturing_date") display = battery.production_date?.slice(0, 7) ?? null;
    return { id: f.id, name: f.name, category: CATEGORY_LABEL[f.category], display, status: f.status === "deferred" ? "deferred" : display ? "filled" : row?.status === "flagged" ? "under_review" : "pending" };
  });
  return ok({ uid, serial: battery.serial, model: model.name, operator: org?.legal_name ?? org?.name, fields, restricted: LMT_FIELDS.filter((f) => f.access !== "public" && f.status !== "na").length });
});
