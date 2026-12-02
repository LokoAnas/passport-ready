import type { FieldDef } from "@/domain/fields/lmt-v4";
import type { DocType } from "@/domain/types";
import { DOC_TYPE_LABEL } from "@/domain/types";

export type PageKind = "text" | "mixed" | "scan" | "garbled" | "blank";

// ── Pass 1 (non-text pages only): transcribe what the image shows ─────────────────
export const TRANSCRIBE_SYSTEM = `You transcribe ONE page image of a battery compliance document (safety data sheet, UN 38.3 test summary, declaration of conformity, datasheet, label photo).
Your transcript replaces or completes a missing or broken PDF text layer, so it must be faithful.

Rules:
1. Copy text exactly as printed: same language, spelling, numbers, units, decimal commas, symbols (℃, ±, ≤). Do not translate, correct or summarise.
2. Keep reading order. Tables: one row per line, cells separated by " | ", header row first.
3. Include text inside stamps, labels, photos of labels, signatures blocks, logos and footers.
4. Unreadable characters: write "[?]". Never guess a digit.
5. List visual items separately: symbols and marks (CE mark, crossed-out wheeled bin, recycling/Mobius loop, hazard pictograms, Pb/Cd/Hg marks), stamps, signatures, photos, tables. For each, a short factual description, any text in it, and its box on the page as [x0, y0, x1, y1] in 0..1 (origin top-left).`;

export function transcribeUser(a: { docType: DocType; page: number; pageCount: number; kind: PageKind; textLayer: string }): string {
  const why =
    a.kind === "scan"
      ? "This page has no usable text layer (scanned image)."
      : a.kind === "garbled"
        ? "The PDF text layer of this page is garbled (broken font encoding); ignore it."
        : "This page mixes text with image regions (stamps, labels, tables or photos as images). The text layer below covers only part of the page.";
  return [
    `Document type: ${DOC_TYPE_LABEL[a.docType]}. Page ${a.page} of ${a.pageCount}. ${why}`,
    a.kind === "mixed" ? `\nText layer (for reference; transcribe the whole page anyway):\n"""\n${a.textLayer.slice(0, 6000)}\n"""` : "",
  ].join("\n");
}

// ── Pass 2: extract passport data points ──────────────────────────────────────────
export const READER_SYSTEM = `You read ONE page of a battery compliance document and extract passport data points.
You see the rendered page image plus the readable text of the page: the PDF text layer and/or a transcript of the image (labelled).

Hard rules:
1. Extract ONLY values printed on this page. If a field is not on the page, omit it. Never infer, compute, or fill from general knowledge.
2. "quote" must be copied verbatim from the readable text (the shortest span that shows label + value, max ~160 characters). It is checked against the text; unverifiable quotes are discarded.
   For a symbol or mark with no text (e.g. the crossed-out wheeled bin), quote it as [name of the symbol] in square brackets.
3. "value" is the value exactly as written (e.g. "16,0 Ah", "36V", "-20~45℃"); "unit" is the unit as written or null. Do not convert units.
4. "scope": "cell" when the value describes a single cell (e.g. 3.6 V, 5000 mAh, INR21700), "pack" for the battery pack, "unknown" if unclear.
5. "box": where the quote is on the page image, [x0, y0, x1, y1] in 0..1 (origin top-left), or null if unsure.
6. Composition tables: one entry per row with name as written, CAS number, and weight % min/max (single value → min = max). Keep names exactly as printed, even if they look wrong.
7. Bilingual pages: prefer the English cell of a pair but keep the quote in whichever language holds the value.
8. Return an empty list when nothing applies. Quality over quantity: a wrong value is worse than a missing one.`;

export function readerUser(args: { docType: DocType; page: number; pageCount: number; kind: PageKind; textLayer: string; transcript: string | null; fields: FieldDef[]; auxIds: string[] }): string {
  const fieldLines = args.fields.map((f) => `- ${f.id}: ${f.name}${f.unit ? ` [${f.unit}]` : ""}${f.level === "pack" ? " (pack level)" : ""}. ${f.extractionHint}`).join("\n");
  const aux = args.auxIds.map((id) => `- ${id}`).join("\n");
  const useLayer = args.kind === "text" || args.kind === "mixed";
  return [
    `Document type: ${DOC_TYPE_LABEL[args.docType]}. Page ${args.page} of ${args.pageCount}. Page kind: ${args.kind}.`,
    `\nPassport fields to look for:\n${fieldLines}`,
    `\nSupporting evidence ids you may also use:\n${aux}`,
    useLayer ? `\nPDF text layer:\n"""\n${args.textLayer.slice(0, 12000)}\n"""` : "",
    args.transcript ? `\nTranscript of the page image:\n"""\n${args.transcript.slice(0, 12000)}\n"""` : "",
    !useLayer && !args.transcript ? `\n(No readable text: read from the image; quotes cannot be verified, so only extract what is unambiguous.)` : "",
  ].join("\n");
}
