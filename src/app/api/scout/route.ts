import type { NextRequest } from "next/server";
import { z } from "zod";
import { scoutAgent } from "@/agents";
import { handle, ok } from "@/lib/http";

export const maxDuration = 60;

export const POST = handle(async (req: NextRequest) => {
  const b = z.object({ supplierName: z.string().min(2).max(80) }).parse(await req.json());
  const r = await scoutAgent.invoke({ supplierName: b.supplierName, productHint: "e-bike battery", maxResults: 8 });
  return ok({ ...r.output, mode: r.mode, notes: r.notes });
});
