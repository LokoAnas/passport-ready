/**
 * Dev tool: write each dataset PDF's text layer to <out>/<doc-id>/page-<n>.txt (for labelling).
 * Usage: npx tsx scripts/dump-text.ts <out-dir> [doc-id ...]
 */
import "./_env";
import { promises as fs } from "node:fs";
import path from "node:path";
import { renderPdf } from "@/lib/pdf/render";

async function main() {
  const [out, ...ids] = process.argv.slice(2);
  if (!out) throw new Error("usage: dump-text.ts <out-dir> [doc-id ...]");
  const dir = path.resolve("data/public");
  const list = ids.length ? ids : (await fs.readdir(dir)).filter((f) => f.endsWith(".pdf")).map((f) => f.replace(/\.pdf$/, ""));
  for (const id of list) {
    const r = await renderPdf(new Uint8Array(await fs.readFile(path.join(dir, `${id}.pdf`))), { images: false, maxPages: 40 });
    await fs.mkdir(path.join(out, id), { recursive: true });
    for (const p of r.pages) await fs.writeFile(path.join(out, id, `page-${p.page_no}.txt`), p.text);
    console.log(`${id}: ${r.pageCount} pages`);
  }
}
main();
