import type { FieldDef } from "@/domain/fields/lmt-v4";
import type { DocType } from "@/domain/types";
import { DOC_TYPE_LABEL } from "@/domain/types";

export const READER_SYSTEM = `You read ONE page of a battery compliance document and extract passport data points.
You see the rendered page image and its text layer (the text layer may be empty for scans, or garbled for Chinese/English bilingual tables — trust the image for layout, the text for exact characters).

Hard rules:
1. Extract ONLY values printed on this page. If a field is not on the page, omit it. Never infer, compute, or fill from general knowledge.
2. "quote" must be copied verbatim from the page (the shortest span that shows label + value, max ~160 characters). It is checked against the text layer.
3. "value" is the value exactly as written (e.g. "16,0 Ah", "36V", "-20~45℃"); "unit" is the unit as written or null. Do not convert units.
4. "scope": "cell" when the value describes a single cell (e.g. 3.6 V, 5000 mAh, INR21700), "pack" for the battery pack, "unknown" if unclear.
5. Composition tables: one entry per row with name as written, CAS number, and weight % min/max (single value → min = max). Keep names exactly as printed, even if they look wrong.
6. Bilingual pages: prefer the English cell of a pair but keep the quote in whichever language holds the value.
7. Return an empty list when nothing applies. Quality over quantity: a wrong value is worse than a missing one.`;

export function readerUser(args: { docType: DocType; page: number; pageCount: number; text: string; fields: FieldDef[]; auxIds: string[] }): string {
  const fieldLines = args.fields.map((f) => `- ${f.id}: ${f.name}${f.unit ? ` [${f.unit}]` : ""}${f.level === "pack" ? " (pack level)" : ""}. ${f.extractionHint}`).join("\n");
  const aux = args.auxIds.map((id) => `- ${id}`).join("\n");
  return [
    `Document type: ${DOC_TYPE_LABEL[args.docType]}. Page ${args.page} of ${args.pageCount}.`,
    `\nPassport fields to look for:\n${fieldLines}`,
    `\nSupporting evidence ids you may also use:\n${aux}`,
    `\nText layer of this page:\n"""\n${args.text.slice(0, 12000) || "(empty — read from the image)"}\n"""`,
  ].join("\n");
}
