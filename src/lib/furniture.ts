// Page furniture: the lines every page of a Thai government TOR carries that
// are not requirements — the committee signature block and the centred page
// number.
//
// MEASURED, 2026-08-20 (TESTING.md §3c). On a real 2-page AMR TOR these were
// ~7 % of extracted rows, and the share scales with PAGE COUNT rather than
// requirement count: a 100-page TOR carries 100 signature blocks. Every one is
// a row the engineer deletes by hand before the matrix is usable.
//
//   ลงชื่อ(22โช.กรรมการ                              PIE Ta
//   VR Ea ๑๓...-ประธานกรรมการ
//   ta                                                          -๑๕-
//
// DELIBERATELY CONSERVATIVE. Dropping a real requirement is far worse than
// leaving a junk row, so each rule below needs a positive signal; noise that
// merely looks unhelpful ("od (Fran   I") is kept. The count of what was
// removed is always reported to the user, so nothing vanishes silently — the
// project's rule is flag rather than silently coerce, and a removal the user is
// told about is not silent.

import { opensNewItem } from "./clauseref";

/** Thai letters and marks (excludes ๐-๙, which are U+0E50–U+0E59). */
const THAI_LETTER = /[\u0E01-\u0E4F]/g;
const LATIN_LETTER = /[A-Za-z]/g;

const count = (s: string, re: RegExp) => (s.match(re) || []).length;

/**
 * "ลงชื่อ" — signed. A signature line begins with it, or has dots to sign on
 * after it. The word alone is not enough: "ผู้รับจ้างต้องลงชื่อรับรองแบบทุกแผ่น" is
 * a requirement, and it used to be dropped.
 */
const SIGNED = /^[\s(]*ลงชื่อ|ลงชื่อ\s*[.…_]{3,}/;

/**
 * A line ENDING in a committee role: "…ประธานกรรมการ", "…กรรมการ". Requirements
 * mentioning a committee keep going ("ต้องได้รับอนุมัติจากคณะกรรมการก่อน…"), so
 * anchoring to the end is what separates the two. The fuzzy middle absorbs OCR
 * damage — a real scan produced "ปรัสสานกรรมาร" for "ประธานกรรมการ".
 */
const ROLE_TRAILER = /กรรม[\u0E01-\u0E4F]{0,3}ร[\s.·:;'"]*$/;
/** "…เป็นลายลักษณ์อักษรจากคณะกรรมการ" is the end of a sentence, not a signature. */
const COMMITTEE = /คณะ\s*กรรม[\u0E01-\u0E4F]{0,3}ร[\s.]*$/;

/**
 * A role line of a signature block: little text, and either very short or with
 * the marks such a line carries (dots to sign on, a dash, the name in brackets).
 */
function isRoleLine(text: string): boolean {
  if (!ROLE_TRAILER.test(text) || COMMITTEE.test(text)) return false;
  const letters = count(text, THAI_LETTER);
  return letters <= 24 || (letters <= 44 && /[.…_\-()]/.test(text));
}

/** A line that is nothing but a page number, also as "หน้า 3 จาก 24" or "แผ่นที่ 3 ของ 38 แผ่น". */
const PAGE_NO =
  /^[\s\-–—|.]*(?:(?:หน้า|แผ่น)(?:ที่)?|page|p\.?)?\s*[\-–—]*\s*[0-9๐-๙]{1,4}\s*(?:(?:จาก|ของ|of|\/)\s*[0-9๐-๙]{1,4}(?:\s*(?:หน้า|แผ่น))?)?[\s\-–—|.]*$/i;

/**
 * A page number between two dashes with a few wrong letters around it, as OCR
 * reads it ("ta   -๑๕-"). "Few letters and a digit" alone is NOT the sign of a
 * page number: IP65, 24 VDC, RS-485 and Cat 6 are requirements of exactly that
 * shape, and in a table each one stands on a line of its own.
 */
const MIN_LETTERS = 6;
const DASHED_NUMBER = /[-–—]\S{0,2}[0-9๐-๙]\S{0,3}[-–—]\s*$/;

/** Whether a line is page furniture rather than a requirement. */
export function isPageFurniture(line: string): boolean {
  const text = line.trim();
  if (!text) return false;
  // A line opening a clause reference or a bullet is structurally a
  // requirement however short it is, so it is never furniture. This guard
  // comes first deliberately: length is weak evidence, an opener is strong.
  // The cost is that a page number written as "- 1 -" reads as a bullet and
  // survives; keeping a junk row beats deleting a real requirement.
  if (opensNewItem(text)) return false;
  if (SIGNED.test(text) || isRoleLine(text) || PAGE_NO.test(text)) return true;
  const letters = count(text, THAI_LETTER) + count(text, LATIN_LETTER);
  return letters < MIN_LETTERS && DASHED_NUMBER.test(text);
}

/** The marker both extraction paths insert between pages. */
export const PAGE_BREAK_LINE = "--- PAGE BREAK ---";

/** The lines of each page, trimmed, without the empty ones. */
const linesByPage = (rawText: string): string[][] =>
  rawText
    .split(PAGE_BREAK_LINE)
    .map((page) => page.split("\n").map((l) => l.trim()).filter(Boolean));

/** Only the first and last three lines of a page can be a header or a footer. */
const EDGE = 3;
const isAtEdge = (i: number, length: number) => i < EDGE || i >= length - EDGE;

/**
 * A header is the same on every page except for its page number: "… หน้า 3 จาก 24",
 * "TOR จ้างเหมา… 3 - 27", "แผ่นที่ 3 ของ 38 แผ่น", or a number alone on its line. Nothing
 * else may differ: "1.1 งานไฟฟ้า" and "2.1 งานไฟฟ้า" are two requirements.
 */
const edgeKey = (line: string): string =>
  line
    .replace(/^[\s\-–—]*[0-9๐-๙]{1,4}[\s\-–—]*$/, "#")
    .replace(/(หน้า(?:ที่)?|page|p\.)\s*[0-9๐-๙]+(?:\s*(?:จาก|of|\/)\s*[0-9๐-๙]+)?/gi, "$1 #")
    // Page and total at the end. "แผ่น" also without its tone mark, as many PDFs give it.
    .replace(
      /[0-9๐-๙]{1,4}\s*(?:จาก|ของ|of|[/–—-])\s*([0-9๐-๙]{1,4}\s*(?:แผ\S{0,2}น|หน\S{0,2}า)?\s*)$/i,
      "# $1",
    )
    .replace(/\s+/g, " ");

/** Lines at the edge of more than half of the pages, on three pages at least. */
function repeatedLines(pages: string[][]): Set<string> {
  const withText = pages.filter((page) => page.length);
  const seen = new Map<string, number>();
  for (const page of withText) {
    const edge = page.filter((_, i) => isAtEdge(i, page.length)).map(edgeKey);
    for (const key of new Set(edge)) seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return new Set(
    [...seen].filter(([, n]) => n >= 3 && n > withText.length / 2).map(([key]) => key),
  );
}

/**
 * The lines of each page that become rows: without signatures and page numbers,
 * and without the header that stands on every page and became a row on each one.
 */
export function bodyLines(rawText: string): string[][] {
  const pages = linesByPage(rawText);
  const repeated = repeatedLines(pages);
  return pages.map((page) =>
    page.filter(
      (line, i) =>
        !isPageFurniture(line) && !(isAtEdge(i, page.length) && repeated.has(edgeKey(line))),
    ),
  );
}

/** How many lines of a raw extracted text do not become rows. */
export function countPageFurniture(rawText: string): number {
  return linesByPage(rawText).flat().length - bodyLines(rawText).flat().length;
}

/** A page that says something has more letters than this; a stamp can leave a few. */
const MIN_PAGE_LETTERS = 10;

/**
 * Pages (from 1) without text: a scan or a picture inside a digital PDF, often a
 * signed appendix. detectPDFType looks at the whole file, so such a PDF counts
 * as digital and these pages were left out without a word.
 */
export function emptyPages(rawText: string): number[] {
  return bodyLines(rawText).flatMap((lines, i) =>
    count(lines.join(""), /[A-Za-z0-9\u0E00-\u0E7F]/g) < MIN_PAGE_LETTERS ? [i + 1] : [],
  );
}
