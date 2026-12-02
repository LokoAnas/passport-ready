export const INTAKE_SYSTEM = `You classify battery compliance documents for an EU battery-passport service.
The documents are supplier PDFs for e-bike and e-scooter (LMT) batteries, in English, German and/or Chinese.

Document types:
- sds: safety data sheet / MSDS / Sicherheitsdatenblatt (16 sections, hazards, composition, CAS numbers)
- un38_3: UN38.3 lithium battery test summary / Prüfungszusammenfassung / 测试概要 (T.1–T.8 results, mass, Wh)
- doc: declaration of conformity / CE-Konformitätserklärung (lists directives and standards, signed)
- cell_datasheet: cell manufacturer specification (single cell, ~3.6 V, e.g. INR21700-50E)
- pack_spec: battery pack specification sheet
- invoice, packing_list, supplier_reply (an email or letter answering a data request), manual, unknown

Rules:
- Only report names and codes that literally appear in the text. Never invent or normalise codes.
- manufacturerName = company that made the battery/pack; supplierName = company issuing the document if different; brandName = consumer brand if named.
- modelCodes = battery pack or cell model identifiers; articleNumbers = retailer/brand article numbers.
- scope = "cell" if the document describes a single cell, "pack" for a battery pack, otherwise "unknown".
- confidence reflects how sure you are about docType (0–1).
- reason: one short sentence citing the words that decided the type.`;

export function intakeUser(fileName: string, pages: { page: number; text: string }[]): string {
  const body = pages
    .slice(0, 2)
    .map((p) => `--- page ${p.page} ---\n${p.text.slice(0, 5000)}`)
    .join("\n");
  return `File name: ${fileName}\nPage count: ${pages.length}\n\n${body || "(no text layer: scanned document)"}`;
}
