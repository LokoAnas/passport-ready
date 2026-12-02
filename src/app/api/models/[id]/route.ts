import { connection, type NextRequest } from "next/server";
import { modelView } from "@/lib/views";
import { fail, handle, ok } from "@/lib/http";

export const GET = handle(async (_req: NextRequest, ctx: RouteContext<"/api/models/[id]">) => {
  await connection();
  const { id } = await ctx.params;
  const view = await modelView(id);
  return view ? ok(view) : fail(404, "model not found");
});
