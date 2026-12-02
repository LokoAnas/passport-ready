/**
 * Dev tool: run the Reader on chosen pages and show how each page was read.
 * Usage: npx tsx scripts/read-page.ts <pdf> [pages, e.g. 1,3] [--scan] [--type sds|un38_3|doc|cell_datasheet]
 *   --scan  drop the text layer (simulates a scanned document)
 */
import "./_env";
import { promises as fs } from "node:fs";
import { readerAgent } from "@/agents";
import { modes } from "@/lib/env";
import { renderPdf } from "@/lib/pdf/render";
import { withLlm, type LlmCallInfo } from "@/lib/llm/models";
import type { DocType } from "@/domain/types";

async function main() {
  const [file, pagesArg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const scan = process.argv.includes("--scan");
  const ti = process.argv.indexOf("--type");
  const docType = (ti > 0 ? process.argv[ti + 1] : "sds") as DocType;
  const r = await renderPdf(new Uint8Array(await fs.readFile(file)), { dpi: 110, maxPages: 40, images: true });
  const want = pagesArg ? pagesArg.split(",").map(Number) : r.pages.map((p) => p.page_no);
  console.log(`${file} · ${r.pageCount} pages · llm=${modes().llmProvider ?? "none"}${scan ? " · simulated scan" : ""}\n`);
  let cost = 0;
  const onCall = (c: LlmCallInfo) => void (cost += c.costUsd);
  for (const p of r.pages.filter((x) => want.includes(x.page_no))) {
    const layout = scan ? { kind: "scan" as const, lines: [] } : { kind: p.layout.kind, lines: p.layout.lines };
    const res = await withLlm({ noCache: true, onCall }, () =>
      readerAgent.invoke({ docType, page: p.page_no, pageCount: r.pageCount, text: scan ? "" : p.text, imagePngBase64: p.png ? Buffer.from(p.png).toString("base64") : null, docScope: "pack", layout }),
    );
    const o = res.output;
    console.log(`── page ${p.page_no} · ${o.kind} · ${res.llmCalls} LLM call(s) · ${res.ms} ms`);
    if (o.transcript) console.log(`   transcript: ${o.transcript.replace(/\s+/g, " ").slice(0, 220)}…`);
    for (const v of o.visual) console.log(`   visual: ${v.type} — ${v.description}${v.text ? ` "${v.text}"` : ""}${v.box ? ` @${v.box.join(",")}` : ""}`);
    for (const f of o.facts) console.log(`   ${f.evidence === "image" ? "🖼" : "📝"} ${f.fieldId.padEnd(26)} ${f.display.slice(0, 50).padEnd(50)} ${f.extractor.padEnd(9)} ${Math.round(f.confidence * 100)}% ${f.bboxSource ?? "no box"}`);
    for (const d of o.dropped) console.log(`   ✗ ${d}`);
  }
  console.log(`\nLLM cost: $${cost.toFixed(4)}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
