import { after, type NextRequest } from "next/server";
import * as repo from "@/lib/store/repo";
import { createRun, runSupplierReply } from "@/orchestrator/pipeline";
import { fail, handle, ok } from "@/lib/http";

export const maxDuration = 300;

/** Loop 1 from the UI: paste a supplier's reply (text) or upload their PDF. */
export const POST = handle(async (req: NextRequest, ctx: RouteContext<"/api/requests/[id]/reply">) => {
  const { id } = await ctx.params;
  const r = await repo.gapRequestById(id);
  if (!r) return fail(404, "request not found");
  let bytes: Uint8Array;
  let fileName: string;
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const file = (await req.formData()).get("file");
    if (!(file instanceof File)) return fail(400, "file missing");
    bytes = new Uint8Array(await file.arrayBuffer());
    fileName = file.name;
  } else {
    const text = (await req.text()).trim();
    if (text.length < 10) return fail(400, "reply text too short");
    bytes = new TextEncoder().encode(text);
    fileName = `reply-${Date.now()}.txt`;
  }
  const model = (await repo.batteryModel(r.battery_model_id))!;
  const run = await createRun("reply", model);
  after(() => runSupplierReply({ gapRequestId: id, bytes, fileName, runId: run.id }).catch((e) => console.error("reply failed", e)));
  return ok({ runId: run.id, modelId: model.id }, { status: 202 });
});
