/**
 * PDF → per-page text layer + layout analysis + PNG (MuPDF WASM). Nemotron Super VL takes
 * images, not PDFs, so every page is rendered once and stored next to its text and layout.
 */
import { analyseLayout, type PageLayout } from "./layout";

export interface RenderedPage {
  page_no: number;
  text: string;
  png: Uint8Array | null;
  layout: PageLayout;
}

export interface RenderOptions {
  dpi?: number;
  /** Resolution for pages the Reader must read from the image (mixed / scan / garbled). */
  dpiImagePages?: number;
  maxPages?: number;
  images?: boolean;
}

export async function renderPdf(bytes: Uint8Array, opts: RenderOptions = {}): Promise<{ pageCount: number; pages: RenderedPage[] }> {
  const { dpi = 110, dpiImagePages = 160, maxPages = 14, images = true } = opts;
  const mupdf = await import("mupdf");
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  try {
    const pageCount = doc.countPages();
    const pages: RenderedPage[] = [];
    for (let i = 0; i < Math.min(pageCount, maxPages); i++) {
      const page = doc.loadPage(i);
      let text = "";
      let layout: PageLayout = { kind: "blank", textChars: 0, imageCoverage: 0, garbledRatio: 0, lines: [], images: [] };
      try {
        const st = page.toStructuredText("preserve-whitespace,preserve-images");
        text = st.asText();
        const [x0, y0, x1, y1] = page.getBounds();
        layout = analyseLayout(JSON.parse(st.asJSON()), x1 - x0, y1 - y0);
        st.destroy();
      } catch {
        text = "";
      }
      let png: Uint8Array | null = null;
      if (images) {
        // Small print on labels, stamps and scans needs more pixels than a clean text page.
        const scale = (layout.kind === "text" || layout.kind === "blank" ? dpi : dpiImagePages) / 72;
        const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
        png = pix.asPNG();
        pix.destroy();
      }
      page.destroy();
      pages.push({ page_no: i + 1, text: text.replace(/\u0000/g, "").trim(), png, layout });
    }
    return { pageCount, pages };
  } finally {
    doc.destroy();
  }
}
