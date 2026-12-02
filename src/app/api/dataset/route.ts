import { promises as fs } from "node:fs";
import path from "node:path";
import { connection } from "next/server";
import { handle, ok } from "@/lib/http";

export const GET = handle(async () => {
  await connection();
  const m = JSON.parse(await fs.readFile(path.resolve(process.cwd(), "data", "manifest.json"), "utf8"));
  return ok(m);
});
