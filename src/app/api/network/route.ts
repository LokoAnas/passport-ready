import { connection } from "next/server";
import { networkView } from "@/lib/views";
import { handle, ok } from "@/lib/http";

export const GET = handle(async () => {
  await connection();
  return ok(await networkView());
});
