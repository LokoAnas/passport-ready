import { after, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/env";
import * as repo from "@/lib/store/repo";
import { createRun, runSupplierReply } from "@/orchestrator/pipeline";
import { fail, handle, ok } from "@/lib/http";

export const maxDuration = 300;

const Body = z.object({ requestId: z.string(), text: z.string().min(10).max(100_000) });

/** Loop 1 from n8n: the supplier's email reply comes back here. Requires the shared secret. */
export const POST = handle(async (req: NextRequest) => {
  const secret = env().WEBHOOK_SECRET;
  const got = req.headers.get("x-passready-secret") ?? "";
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) return fail(401, "bad or missing x-passready-secret");
  const b = Body.parse(await req.json());
  const r = await repo.gapRequestById(b.requestId);
  if (!r) return fail(404, "request not found");
  const model = (await repo.batteryModel(r.battery_model_id))!;
  const run = await createRun("reply", model);
  after(() => runSupplierReply({ gapRequestId: r.id, bytes: new TextEncoder().encode(b.text), fileName: `email-reply-${Date.now()}.txt`, runId: run.id }).catch((e) => console.error("reply failed", e)));
  return ok({ runId: run.id }, { status: 202 });
});
