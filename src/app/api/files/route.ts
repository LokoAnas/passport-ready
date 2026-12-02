import { connection, type NextRequest } from "next/server";
import { store } from "@/lib/store";
import { handle } from "@/lib/http";

/** Serve stored page images and documents (evidence drawer). Paths are content-addressed. */
export const GET = handle(async (req: NextRequest) => {
  await connection();
  const p = req.nextUrl.searchParams.get("path") ?? "";
  if (!/^(pages\/[0-9a-f-]{36}\/\d+\.png|docs\/[0-9a-f]{64}\.(pdf|txt))$/.test(p)) return new Response("bad path", { status: 400 });
  const bytes = await store().getFile(p);
  if (!bytes) return new Response("not found", { status: 404 });
  const type = p.endsWith(".png") ? "image/png" : p.endsWith(".pdf") ? "application/pdf" : "text/plain; charset=utf-8";
  return new Response(Buffer.from(bytes), { headers: { "content-type": type, "cache-control": "private, max-age=3600" } });
});
