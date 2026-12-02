import { after, type NextRequest } from "next/server";
import { z } from "zod";
import * as repo from "@/lib/store/repo";
import { createRun, prefillModel } from "@/orchestrator/pipeline";
import { fail, handle, ok } from "@/lib/http";

export const maxDuration = 120;

const Body = z.object({ orgSlug: z.string(), supplierQuery: z.string().min(2).max(80), invoiceLine: z.string().max(300).default(""), name: z.string().max(120).optional() });

/** Brand B: supplier name + one invoice line → passport pre-filled from the network. */
export const POST = handle(async (req: NextRequest) => {
  const b = Body.parse(await req.json());
  const org = await repo.orgBySlug(b.orgSlug);
  if (!org) return fail(404, "org not found");
  const model = await repo.createBatteryModel({ orgId: org.id, name: b.name || b.invoiceLine || `${b.supplierQuery} battery`, invoiceLine: b.invoiceLine });
  const run = await createRun("prefill", model);
  after(() => prefillModel(model.id, { supplierQuery: b.supplierQuery, invoiceLine: b.invoiceLine, runId: run.id }).catch((e) => console.error("prefill failed", e)));
  return ok({ modelId: model.id, runId: run.id }, { status: 202 });
});
