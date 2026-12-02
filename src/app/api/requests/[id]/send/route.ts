import type { NextRequest } from "next/server";
import { env, modes } from "@/lib/env";
import * as repo from "@/lib/store/repo";
import { fail, handle, ok } from "@/lib/http";

/** Hand the drafted request to n8n (email edge). Without N8N_WEBHOOK_URL it is marked sent (mock). */
export const POST = handle(async (_req: NextRequest, ctx: RouteContext<"/api/requests/[id]/send">) => {
  const { id } = await ctx.params;
  const r = await repo.gapRequestById(id);
  if (!r) return fail(404, "request not found");
  let delivery = "mock (no N8N_WEBHOOK_URL)";
  if (modes().email === "live") {
    const res = await fetch(env().N8N_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json", "x-passready-secret": env().WEBHOOK_SECRET }, body: JSON.stringify({ requestId: r.id, subject: r.subject, body: r.body, replyWebhook: `${env().NEXT_PUBLIC_APP_URL}/api/webhooks/supplier-reply` }) });
    if (!res.ok) return fail(502, `n8n webhook returned ${res.status}`);
    delivery = "n8n";
  }
  await repo.updateGapRequest(id, { status: "sent" });
  const model = await repo.batteryModel(r.battery_model_id);
  await repo.audit({ org_id: model?.org_id ?? null, battery_model_id: r.battery_model_id, actor: "user", action: "request.sent", payload: { requestId: id, delivery } });
  return ok({ status: "sent", delivery });
});
