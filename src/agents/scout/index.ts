/**
 * Agent 1 — Scout (Tavily + Nemotron Lightning). Finds public compliance PDFs
 * for a supplier so the network can be seeded before any customer uploads.
 * Only https PDFs are kept; the LLM ranks and classifies but cannot add URLs.
 */
import { z } from "zod";
import { promises as fs } from "node:fs";
import path from "node:path";
import { defineAgent } from "../_kit/defineAgent";
import { DocTypeSchema } from "../_kit/schemas";
import { env, modes } from "@/lib/env";

const Input = z.object({ supplierName: z.string().min(2), productHint: z.string().default("e-bike battery"), maxResults: z.number().int().min(1).max(20).default(8) });
const Candidate = z.object({ url: z.string().url(), title: z.string(), docTypeGuess: DocTypeSchema, score: z.number().min(0).max(1), reason: z.string(), source: z.enum(["tavily", "manifest"]) });
const Output = z.object({ candidates: z.array(Candidate) });

const Rank = z.object({ ranked: z.array(z.object({ index: z.number().int().min(0), docType: DocTypeSchema, relevance: z.number().min(0).max(1), reason: z.string() })) });

interface RawHit {
  url: string;
  title: string;
  content: string;
}

async function tavilySearch(query: string, max: number): Promise<RawHit[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env().TAVILY_API_KEY}` },
    body: JSON.stringify({ query, max_results: max, search_depth: "advanced", include_answer: false }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { results?: { url: string; title: string; content: string }[] };
  return (json.results ?? []).map((r) => ({ url: r.url, title: r.title, content: r.content ?? "" }));
}

interface ManifestDoc {
  id: string;
  url: string;
  title: string;
  supplier: string | null;
  docType: string;
}

async function manifestHits(supplier: string): Promise<z.infer<typeof Candidate>[]> {
  try {
    const m = JSON.parse(await fs.readFile(path.resolve(process.cwd(), "data", "manifest.json"), "utf8")) as { documents: ManifestDoc[] };
    return m.documents
      .filter((d) => d.supplier && d.supplier.toLowerCase().includes(supplier.toLowerCase()))
      .map((d) => ({ url: d.url, title: d.title, docTypeGuess: DocTypeSchema.catch("unknown").parse(d.docType), score: 0.9, reason: "curated public dataset", source: "manifest" as const }));
  } catch {
    return [];
  }
}

const guessType = (s: string): z.infer<typeof DocTypeSchema> =>
  /safety data|sicherheitsdatenblatt|msds|sds/i.test(s) ? "sds" : /38\.3|test summary|prüfungszusammenfassung/i.test(s) ? "un38_3" : /conformity|konformit|\bce\b/i.test(s) ? "doc" : /datasheet|specification/i.test(s) ? "cell_datasheet" : "unknown";

export const scoutAgent = defineAgent({
  name: "scout",
  version: "1.0.0",
  description: "Find a supplier's public compliance documents (SDS, UN38.3, DoC, datasheets).",
  input: Input,
  output: Output,
  async run({ supplierName, productHint, maxResults }, ctx) {
    const curated = await manifestHits(supplierName);
    if (modes().search !== "live") {
      ctx.note("Tavily key missing → curated dataset only");
      return { candidates: curated.slice(0, maxResults) };
    }
    const queries = [`"${supplierName}" ${productHint} safety data sheet pdf`, `"${supplierName}" lithium battery UN38.3 test summary pdf`];
    const hits: RawHit[] = [];
    for (const q of queries) {
      try {
        hits.push(...(await tavilySearch(q, maxResults)));
      } catch (e) {
        ctx.note(`search failed: ${(e as Error).message}`);
      }
    }
    const seen = new Set(curated.map((c) => c.url));
    const pdfs = hits.filter((h) => /^https:\/\//.test(h.url) && /\.pdf($|\?)/i.test(h.url) && !seen.has(h.url) && (seen.add(h.url), true));
    // Deterministic relevance (used as-is when no LLM): is the supplier named, and is it about a battery?
    const nameRe = new RegExp(`\\b${supplierName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*")}`, "i");
    const heuristic = (h: RawHit) => {
      const named = nameRe.test(`${h.title} ${h.url}`) ? 1 : nameRe.test(h.content) ? 0.7 : 0;
      const battery = /li(thium)?[- ]?ion|akku|battery|batterie|电池|cell/i.test(`${h.title} ${h.content}`) ? 1 : 0;
      const typed = guessType(`${h.title} ${h.url} ${h.content.slice(0, 300)}`) !== "unknown" ? 1 : 0;
      return Math.round((0.15 + 0.5 * named + 0.2 * battery + 0.15 * typed) * 100) / 100;
    };
    let found = pdfs
      .map((h) => {
        const score = heuristic(h);
        return { url: h.url, title: h.title, docTypeGuess: guessType(`${h.title} ${h.url} ${h.content.slice(0, 300)}`), score, reason: score >= 0.6 ? `names "${supplierName}"` : `does not name "${supplierName}"`, source: "tavily" as const };
      })
      .filter((c) => c.score >= 0.4 || c.reason.startsWith("names"));

    if (pdfs.length) {
      const llm = await ctx.llm({
        role: "fast",
        system: `Rank search results: which are public compliance documents (SDS, UN38.3 test summary, declaration of conformity, cell datasheet) for battery products made or supplied by "${supplierName}"? Relevance 0 if the document is about another company.`,
        user: JSON.stringify(pdfs.map((h, i) => ({ index: i, url: h.url, title: h.title, snippet: h.content.slice(0, 300) }))),
        schema: Rank,
        schemaName: "scout_rank",
        maxTokens: 2048,
      });
      if (llm) {
        found = llm.data.ranked
          .filter((r) => r.index < pdfs.length)
          .map((r) => ({ url: pdfs[r.index].url, title: pdfs[r.index].title, docTypeGuess: r.docType, score: r.relevance, reason: r.reason, source: "tavily" as const }))
          .filter((c) => c.score >= 0.4);
        ctx.note(`merged: ${found.length}/${pdfs.length} search hits kept`);
      }
    }
    return { candidates: [...curated, ...found].sort((a, b) => b.score - a.score).slice(0, maxResults) };
  },
});
