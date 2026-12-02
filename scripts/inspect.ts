/**
 * Dev tool: render a dataset PDF and show what Intake + the deterministic extractors see.
 * Usage: npx tsx scripts/inspect.ts [doc-id ...] [--text]
 */
import "./_env";
import { promises as fs } from "node:fs";
import path from "node:path";
import { renderPdf } from "@/lib/pdf/render";
import { heuristicIntake } from "@/agents/intake";
import { extractAll } from "@/domain/extract";

async function main() {
  const args = process.argv.slice(2);
  const showText = args.includes("--text");
  const ids = args.filter((a) => !a.startsWith("--"));
  const dir = path.resolve("data/public");
  const files = ids.length ? ids.map((i) => `${i}.pdf`) : (await fs.readdir(dir)).filter((f) => f.endsWith(".pdf"));
  for (const f of files) {
    const bytes = new Uint8Array(await fs.readFile(path.join(dir, f)));
    const r = await renderPdf(bytes, { images: false });
    const pages = r.pages.map((p) => ({ page: p.page_no, text: p.text }));
    const intake = heuristicIntake(f, pages);
    console.log(`\n━━ ${f}: ${r.pageCount} pages, chars/page ${r.pages.map((p) => p.text.length).join(",")}`);
    console.log(`   intake: ${intake.docType} ${intake.docTypeConfidence} ${intake.languages.join("/")} mfr=${intake.manufacturerName} codes=${intake.modelCodes.join(",")} art=${intake.articleNumbers.join(",")} scope=${intake.scope}`);
    for (const p of r.pages) {
      const facts = extractAll(p.text);
      if (facts.length) console.log(`   p${p.page_no}: ${facts.map((x) => `${x.fieldId}=${x.display.slice(0, 50)}${x.scope === "cell" ? "[cell]" : ""}`).join(" | ")}`);
      if (showText) console.log(p.text.slice(0, 3000));
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
