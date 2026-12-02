/**
 * Deterministic page analysis from MuPDF's structured text: how much real text a page has,
 * how much of it is images, whether the text layer is garbled, and where every line sits.
 *
 * The page kind decides how the Reader reads it:
 *   text     good text layer, few images        → text first, image as support
 *   mixed    text layer + image regions         → text + a vision transcript of the images
 *   scan     (almost) no text layer, image page  → vision transcript is the text
 *   garbled  text layer present but unreadable   → vision transcript replaces it
 *   blank    nothing to read
 */
export type PageKind = "text" | "mixed" | "scan" | "garbled" | "blank";

/** Normalised box: [x0, y0, x1, y1] in 0..1 of the page (origin top-left). */
export type Box = [number, number, number, number];

export interface PageLine {
  t: string;
  b: Box;
}

export interface PageLayout {
  kind: PageKind;
  textChars: number;
  imageCoverage: number; // 0..1, share of the page covered by images (≥2 % each)
  garbledRatio: number; // 0..1, share of suspicious characters in the text layer
  lines: PageLine[];
  images: Box[];
}

interface StBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface StJson {
  blocks: ({ type: "text"; bbox: StBox; lines: { bbox: StBox; text: string }[] } | { type: "image"; bbox: StBox })[];
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export function normBox(b: StBox, w: number, h: number): Box {
  return [r4(clamp01(b.x / w)), r4(clamp01(b.y / h)), r4(clamp01((b.x + b.w) / w)), r4(clamp01((b.y + b.h) / h))];
}

/** Share of characters that point at a broken font encoding (replacement chars, controls, private use). */
export function garbledRatio(text: string): number {
  // Ignore table-of-contents leaders and rules ("Einleitung ........ 3", "-----").
  const chars = [...text.replace(/[.\-_·…=*]{3,}/g, "").replace(/\s+/g, "")];
  if (!chars.length) return 0;
  const bad = chars.filter((c) => /[�\u0000-\u001F-]/.test(c)).length;
  // Text with almost no letters or digits in any script is also unreadable (e.g. "@#$%&*" soup).
  const wordish = chars.filter((c) => /[\p{L}\p{N}]/u.test(c)).length;
  return Math.max(bad / chars.length, wordish / chars.length < 0.4 ? 1 - wordish / chars.length : 0);
}

export function analyseLayout(st: StJson, pageWidth: number, pageHeight: number): PageLayout {
  const area = pageWidth * pageHeight || 1;
  const lines: PageLine[] = [];
  const images: Box[] = [];
  let imageArea = 0;
  for (const b of st.blocks) {
    if (b.type === "image") {
      const a = (b.bbox.w * b.bbox.h) / area;
      if (a >= 0.02) {
        imageArea += a;
        images.push(normBox(b.bbox, pageWidth, pageHeight));
      }
      continue;
    }
    for (const l of b.lines ?? []) {
      const t = l.text.replace(/\u0000/g, "").trim();
      if (t) lines.push({ t, b: normBox(l.bbox, pageWidth, pageHeight) });
    }
  }
  const text = lines.map((l) => l.t).join("\n");
  const textChars = text.replace(/\s+/g, "").length;
  const imageCoverage = r4(Math.min(1, imageArea));
  const g = r4(garbledRatio(text));
  let kind: PageKind;
  if (textChars < 40) kind = imageCoverage >= 0.1 ? "scan" : "blank";
  else if (g >= 0.3) kind = "garbled";
  else if (imageCoverage >= 0.12) kind = "mixed";
  else kind = "text";
  return { kind, textChars, imageCoverage, garbledRatio: g, lines, images };
}

// ── Locating a quote on the page ─────────────────────────────────────────────
const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/\s+/g, "");

/**
 * Find where a verbatim quote sits, using the text layer's line boxes. Matches across up to
 * three consecutive lines (quotes often wrap). Returns the union box, or null if not found.
 */
export function locateQuote(quote: string, lines: PageLine[]): Box | null {
  const q = norm(quote);
  if (q.length < 3 || !lines.length) return null;
  const n = lines.map((l) => norm(l.t));
  for (let span = 1; span <= 3; span++) {
    for (let i = 0; i + span <= lines.length; i++) {
      const joined = n.slice(i, i + span).join("");
      if (!joined.includes(q)) continue;
      // Shrink: drop leading/trailing lines the quote doesn't need.
      let a = i;
      let z = i + span - 1;
      while (a < z && n.slice(a + 1, z + 1).join("").includes(q)) a++;
      while (z > a && n.slice(a, z).join("").includes(q)) z--;
      const bs = lines.slice(a, z + 1).map((l) => l.b);
      return [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))];
    }
  }
  return null;
}

/** Accept a model-proposed box only if it is a sane, non-degenerate rectangle on the page. */
export function validBox(b: unknown): Box | null {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((x) => typeof x === "number" && Number.isFinite(x))) return null;
  let [x0, y0, x1, y1] = b as number[];
  // Models sometimes answer in 0..1000 or 0..100 instead of 0..1.
  const max = Math.max(x0, y0, x1, y1);
  const scale = max > 100 ? 1000 : max > 1.5 ? 100 : 1;
  [x0, y0, x1, y1] = [x0, y0, x1, y1].map((v) => v / scale);
  if (x1 <= x0 || y1 <= y0 || x0 < 0 || y0 < 0 || x1 > 1.001 || y1 > 1.001) return null;
  if ((x1 - x0) * (y1 - y0) > 0.6) return null; // a "box" covering most of the page locates nothing
  return [r4(x0), r4(y0), r4(clamp01(x1)), r4(clamp01(y1))];
}
