import { connection } from "next/server";
import * as repo from "@/lib/store/repo";
import { handle, ok } from "@/lib/http";

export const GET = handle(async () => {
  await connection();
  const orgs = await repo.listOrgs();
  const withCounts = await Promise.all(orgs.map(async (o) => ({ ...o, models: (await repo.batteryModelsForOrg(o.id)).length })));
  return ok({ orgs: withCounts });
});
