import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import * as repo from "@/lib/store/repo";
import { fail, handle, ok } from "@/lib/http";

/**
 * MOCK EU registry submission. The real registry needs the operator's own verified
 * EU identity; PassReady prepares the payload and the operator stays the legal signer.
 */
export const POST = handle(async (req: NextRequest) => {
  const { modelId } = z.object({ modelId: z.string() }).parse(await req.json());
  const model = await repo.batteryModel(modelId);
  if (!model) return fail(404, "model not found");
  const [fields, flags, batteries] = await Promise.all([repo.passportFor(modelId), repo.flagsFor(modelId), repo.batteriesFor(modelId)]);
  const blocking = flags.filter((f) => f.resolution === "open" && (f.severity === "critical" || f.severity === "error"));
  const payloadHash = createHash("sha256").update(JSON.stringify({ fields, batteries: batteries.map((b) => b.uid) })).digest("hex");
  const receipt = { mock: true, receiptId: `MOCK-${payloadHash.slice(0, 12).toUpperCase()}`, accepted: blocking.length === 0, blockingFlags: blocking.map((f) => `${f.rule_id}: ${f.title}`), batteries: batteries.length, payloadSha256: payloadHash, note: "MOCK registry — no data left this system" };
  await repo.audit({ org_id: model.org_id, battery_model_id: modelId, actor: "user", action: "registry.submit.mock", payload: receipt });
  return ok(receipt);
});
