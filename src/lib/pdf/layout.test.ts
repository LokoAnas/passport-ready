import { describe, expect, it } from "vitest";
import { analyseLayout, garbledRatio, locateQuote, validBox } from "./layout";

const line = (text: string, x: number, y: number, w = 200, h = 12) => ({ bbox: { x, y, w, h }, text });
const st = (blocks: unknown[]) => ({ blocks }) as Parameters<typeof analyseLayout>[0];

describe("page layout", () => {
  it("classifies text, mixed, scan, garbled and blank pages", () => {
    const body = Array.from({ length: 8 }, (_, i) => line(`Nominal voltage 36 V line ${i} with enough text`, 50, 50 + i * 14));
    expect(analyseLayout(st([{ type: "text", bbox: { x: 0, y: 0, w: 1, h: 1 }, lines: body }]), 600, 800).kind).toBe("text");
    expect(analyseLayout(st([{ type: "text", bbox: { x: 0, y: 0, w: 1, h: 1 }, lines: body }, { type: "image", bbox: { x: 0, y: 400, w: 600, h: 300 } }]), 600, 800).kind).toBe("mixed");
    expect(analyseLayout(st([{ type: "image", bbox: { x: 0, y: 0, w: 600, h: 800 } }]), 600, 800).kind).toBe("scan");
    const junk = "\uFFFD\uE001\uE002 ".repeat(20) + "ab";
    expect(analyseLayout(st([{ type: "text", bbox: { x: 0, y: 0, w: 1, h: 1 }, lines: [line(junk, 0, 0)] }]), 600, 800).kind).toBe("garbled");
    expect(analyseLayout(st([]), 600, 800).kind).toBe("blank");
  });
  it("ignores table-of-contents leader dots", () => {
    expect(garbledRatio("Einleitung ........................................ 3\nInhalt ............ 4")).toBeLessThan(0.3);
  });
  it("locates a quote, also across a line break", () => {
    const lines = [
      { t: "Rated capacity:", b: [0.1, 0.2, 0.3, 0.22] as [number, number, number, number] },
      { t: "16,0 Ah", b: [0.1, 0.23, 0.2, 0.25] as [number, number, number, number] },
      { t: "Weight 3,2 kg", b: [0.1, 0.3, 0.3, 0.32] as [number, number, number, number] },
    ];
    expect(locateQuote("Weight 3,2 kg", lines)).toEqual([0.1, 0.3, 0.3, 0.32]);
    expect(locateQuote("Rated capacity: 16,0 Ah", lines)).toEqual([0.1, 0.2, 0.3, 0.25]);
    expect(locateQuote("48 V", lines)).toBeNull();
  });
  it("accepts sane model boxes in 0..1, 0..100 or 0..1000 and rejects the rest", () => {
    expect(validBox([0.1, 0.2, 0.3, 0.25])).toEqual([0.1, 0.2, 0.3, 0.25]);
    expect(validBox([100, 200, 300, 250])).toEqual([0.1, 0.2, 0.3, 0.25]);
    expect(validBox([0.3, 0.2, 0.1, 0.25])).toBeNull();
    expect(validBox([0, 0, 1, 1])).toBeNull(); // whole page locates nothing
    expect(validBox("x")).toBeNull();
  });
});
