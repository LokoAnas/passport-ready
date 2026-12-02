import { connection } from "next/server";
import { modes } from "@/lib/env";
import { catalogCounts } from "@/domain/fields/lmt-v4";
import { AGENTS } from "@/agents";
import { modelFor } from "@/lib/llm/models";
import { ok } from "@/lib/http";

export async function GET() {
  await connection();
  return ok({
    modes: modes(),
    catalog: catalogCounts(),
    models: { fast: modelFor("fast"), vision: modelFor("vision"), judge: modelFor("judge"), fallback: modelFor("fallback") },
    agents: AGENTS.map((a) => ({ n: a.n, name: a.agent.name, label: a.label, model: a.model, version: a.agent.version, description: a.agent.description, loop: a.loop })),
  });
}
