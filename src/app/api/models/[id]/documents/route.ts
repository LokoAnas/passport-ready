import { promises as fs } from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";
import { z } from "zod";
import * as repo from "@/lib/store/repo";
import { attachDocument } from "@/orchestrator/pipeline";
import { fail, fetchPublicPdf, handle, ok } from "@/lib/http";

export const maxDuration = 60;

const JsonBody = z.union([
  z.object({ datasetId: z.string().regex(/^[a-z0-9-]+$/) }),
  z.object({ url: z.string().url(), title: z.string().max(200).optional(), isPublic: z.boolean().default(true) }),
]);

async function datasetPdf(id: string): Promise<{ bytes: Uint8Array; title: string; url: string }> {
  const manifest = JSON.parse(await fs.readFile(path.resolve(process.cwd(), "data", "manifest.json"), "utf8")) as { documents: { id: string; url: string; title: string }[] };
  const d = manifest.documents.find((x) => x.id === id);
  if (!d) throw new Error(`unknown dataset document ${id}`);
  const local = path.resolve(process.cwd(), "data", "public", `${id}.pdf`);
  const bytes = await fs.readFile(local).then((b) => new Uint8Array(b), () => fetchPublicPdf(d.url));
  return { bytes, title: d.title, url: d.url };
}

/** Attach a document: multipart upload (private), public URL import, or a dataset entry. */
export const POST = handle(async (req: NextRequest, ctx: RouteContext<"/api/models/[id]/documents">) => {
  const { id } = await ctx.params;
  if (!(await repo.batteryModel(id))) return fail(404, "model not found");
  const type = req.headers.get("content-type") ?? "";
  if (type.startsWith("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return fail(400, "file missing");
    if (file.size > 25 * 1024 * 1024) return fail(413, "file larger than 25 MB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sourceUrl = (form.get("sourceUrl") as string | null) || null;
    const isPublic = form.get("isPublic") === "true" && !!sourceUrl;
    const r = await attachDocument({ modelId: id, bytes, fileName: file.name, title: (form.get("title") as string) || file.name, sourceUrl, isPublic });
    return ok({ document: r.doc, reused: r.reused }, { status: 201 });
  }
  const body = JsonBody.parse(await req.json());
  if ("datasetId" in body) {
    const d = await datasetPdf(body.datasetId);
    const r = await attachDocument({ modelId: id, bytes: d.bytes, fileName: `${body.datasetId}.pdf`, title: d.title, sourceUrl: d.url, isPublic: true });
    return ok({ document: r.doc, reused: r.reused }, { status: 201 });
  }
  const bytes = await fetchPublicPdf(body.url);
  const name = decodeURIComponent(new URL(body.url).pathname.split("/").pop() || "document.pdf");
  const r = await attachDocument({ modelId: id, bytes, fileName: name, title: body.title ?? name, sourceUrl: body.url, isPublic: body.isPublic });
  return ok({ document: r.doc, reused: r.reused }, { status: 201 });
});
