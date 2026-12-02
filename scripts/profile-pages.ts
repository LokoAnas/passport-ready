/**
 * Dev tool: how each page of a PDF will be read (text / mixed / scan / garbled / blank).
 * Usage: npx tsx scripts/profile-pages.ts <file-or-dir> [...]
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { renderPdf } from "@/lib/pdf/render";

async function main() {
  const args = process.argv.slice(2);
  const files: string[] = [];
  for (const a of args) {
    const st = await fs.stat(a);
    if (st.isDirectory()) files.push(...(await fs.readdir(a)).filter((f) => f.toLowerCase().endsWith(".pdf")).map((f) => path.join(a, f)));
    else files.push(a);
  }
  for (const f of files) {
    const r = await renderPdf(new Uint8Array(await fs.readFile(f)), { images: false, maxPages: 40 });
    const kinds = r.pages.map((p) => p.layout.kind[0]).join("");
    const counts = Object.entries(r.pages.reduce<Record<string, number>>((a, p) => ((a[p.layout.kind] = (a[p.layout.kind] ?? 0) + 1), a), {})).map(([k, v]) => `${k}:${v}`).join(" ");
    console.log(`${path.basename(f).slice(0, 48).padEnd(48)} ${String(r.pageCount).padStart(3)}p  ${counts.padEnd(28)} ${kinds}`);
    for (const p of r.pages.filter((x) => x.layout.kind !== "text")) console.log(`    p${p.page_no} ${p.layout.kind} chars=${p.layout.textChars} img=${Math.round(p.layout.imageCoverage * 100)}% garbled=${Math.round(p.layout.garbledRatio * 100)}%`);
  }
}
main();
