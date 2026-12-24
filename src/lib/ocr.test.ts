import { describe, it, expect, vi, afterEach } from "vitest";
import { ocrPDFTyphoon, type PagesDone } from "./ocr";

// A document of three pages; the page image says which page it is.
vi.mock("./pdf", () => ({
  pdfjsLib: { getDocument: () => ({ promise: Promise.resolve({ numPages: 3 }) }) },
  rasterizePage: async (_pdf: unknown, page: number) => `page-${page}`,
}));
afterEach(() => vi.unstubAllGlobals());

/** Typhoon, except that it refuses `badPage`. Collects the pages it was sent. */
function typhoon(badPage = 0) {
  const sent: number[] = [];
  vi.stubGlobal("fetch", async (_: unknown, init: RequestInit) => {
    const page = Number(/page-(\d)/.exec(String(init.body))![1]);
    sent.push(page);
    return page === badPage
      ? Response.json({ detail: "bad page" }, { status: 400 })
      : Response.json({ choices: [{ message: { content: `ข้อ ${page}` } }] });
  });
  return sent;
}

describe("OCR page by page — a failed run is not lost", () => {
  it("goes on with the page that failed, and sends no page twice", async () => {
    const file = new File(["x"], "scan.pdf");
    const done: PagesDone = [];
    expect(await (typhoon(3), ocrPDFTyphoon(file, undefined, undefined, done)).catch((e) => e.message)).toBe("bad page");
    expect(done).toEqual(["ข้อ 1", "ข้อ 2"]);

    const sent = typhoon();
    const text = await ocrPDFTyphoon(file, undefined, undefined, done);
    expect(sent).toEqual([3]);
    expect(text.split(/\s*--- PAGE BREAK ---\s*/)).toEqual(["ข้อ 1", "ข้อ 2", "ข้อ 3"]);
  });
});
