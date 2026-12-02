import { createHash } from "node:crypto";
import { connection, type NextRequest } from "next/server";
import Papa from "papaparse";
import * as repo from "@/lib/store/repo";
import { fail, handle, ok } from "@/lib/http";

export const GET = handle(async (_req: NextRequest, ctx: RouteContext<"/api/models/[id]/batteries">) => {
  await connection();
  const { id } = await ctx.params;
  return ok({ batteries: await repo.batteriesFor(id) });
});

/** Packing-list CSV (serial, production_date, batch) → one passport identity per battery. */
export const POST = handle(async (req: NextRequest, ctx: RouteContext<"/api/models/[id]/batteries">) => {
  const { id } = await ctx.params;
  const model = await repo.batteryModel(id);
  if (!model) return fail(404, "model not found");
  const csv = await req.text();
  const parsed = Papa.parse<Record<string, string>>(csv.trim(), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase().replace(/[^a-z_]/g, "_") });
  const rows = parsed.data
    .map((r) => ({ serial: (r.serial ?? r.serial_number ?? r.sn ?? "").trim(), production_date: (r.production_date ?? r.date ?? "").trim() || null, batch: (r.batch ?? r.lot ?? "").trim() || null }))
    .filter((r) => r.serial);
  if (!rows.length) return fail(400, "no rows with a serial column found", { parseErrors: parsed.errors.slice(0, 3) });
  if (rows.length > 5000) return fail(413, "max 5000 batteries per upload");
  const bad = rows.filter((r) => r.production_date && !/^\d{4}-\d{2}(-\d{2})?$/.test(r.production_date));
  if (bad.length) return fail(400, `production_date must be YYYY-MM or YYYY-MM-DD (first bad serial: ${bad[0].serial})`);
  const uid = (serial: string) => `PR-${createHash("sha256").update(`${model.id}:${serial}`).digest("base64url").slice(0, 10).toUpperCase()}`;
  const saved = await repo.addBatteries(rows.map((r) => ({ battery_model_id: id, serial: r.serial, production_date: r.production_date?.length === 7 ? `${r.production_date}-01` : r.production_date, batch: r.batch, uid: uid(r.serial) })));
  await repo.audit({ org_id: model.org_id, battery_model_id: id, actor: "user", action: "batteries.imported", payload: { count: saved.length } });
  return ok({ count: saved.length }, { status: 201 });
});
