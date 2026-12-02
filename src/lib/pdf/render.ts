/**
 * PDF → per-page text layer + PNG (MuPDF WASM). Nemotron Super VL takes images,
 * not PDFs, so every page is rendered once and stored next to its text.
 */
export interface RenderedPage {
  page_no: number;
  text: string;
  png: Uint8Array | null;
}

export interface RenderOptions {
  dpi?: number;
  maxPages?: number;
  images?: boolean;
}

export async function renderPdf(bytes: Uint8Array, opts: RenderOptions = {}): Promise<{ pageCount: number; pages: RenderedPage[] }> {
  const { dpi = 110, maxPages = 14, images = true } = opts;
  const mupdf = await import("mupdf");
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  try {
    const pageCount = doc.countPages();
    const pages: RenderedPage[] = [];
    for (let i = 0; i < Math.min(pageCount, maxPages); i++) {
      const page = doc.loadPage(i);
      let text = "";
      try {
        const st = page.toStructuredText("preserve-whitespace");
        text = st.asText();
        st.destroy();
      } catch {
        text = "";
      }
      let png: Uint8Array | null = null;
      if (images) {
        const scale = dpi / 72;
        const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
        png = pix.asPNG();
        pix.destroy();
      }
      page.destroy();
      pages.push({ page_no: i + 1, text: text.replace(/\u0000/g, "").trim(), png });
    }
    return { pageCount, pages };
  } finally {
    doc.destroy();
  }
}
