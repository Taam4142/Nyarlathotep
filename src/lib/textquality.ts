// Heuristic guard for the digital-PDF fast path (auto-use the embedded text
// layer instead of OCR). Thai PDFs with broken font / ToUnicode maps often
// extract as gibberish or replacement characters even though the page looks
// fine, so before trusting a text layer we sanity-check it. We reject GROSS
// failures — empty, replacement-char-heavy, or almost no real letters — and Thai
// with damaged letters, which shows in a few frequent words. Other wrong text
// can't be caught heuristically and is left to the manual "re-run with OCR"
// fallback.

export interface TextQuality {
  usable: boolean;
  /** Short, human-readable reason when not usable. */
  reason?: string;
  /** Only Thai letters are damaged, so the text is still better than a weak OCR. */
  thaiOnly?: boolean;
}

const LETTER = /[A-Za-z0-9฀-๿]/; // Latin, digits, or Thai

/**
 * A Thai vowel or tone mark that the PDF stores as a control or private
 * character. The page looks right, but the text has lost the mark:
 * "ไม่ต่ำกว่า" arrives without it. PDFs printed from Chrome, exported from
 * LibreOffice, or set in some Thai fonts do this.
 *
 * Only directly after a Thai letter. A private character on its own is a
 * Symbol or Wingdings bullet, which half of all Word documents contain.
 */
const DAMAGED_MARK =
  /[\u0E01-\u0E4F][\u0000-\u0008\u000B\u000C\u000E-\u001F\uE000-\uF8FF]/g;

/**
 * Frequent words of a TOR, as a PDF gives them that stores another letter for a
 * mark, or none. Such a text looks like Thai, so only the words show it:
 *
 *   "กาหนด", "จ านวน", "ด้าเนิน"   the ring of "ำ" is lost, a space, or a "้"
 *   "งำน", "บำท"                  "า" became "ำ"
 *   "ผูรับจาง", "ไฟฟา"            "้" is lost
 *
 * None of these is a Thai word, so each one is a proof. Seen in 11 of 17 public
 * TORs (2026-12, in the text that a search engine reads from them).
 */
const BROKEN_WORD =
  /ก[^\u0E4D]?าหนด|จ[^\u0E4D]?านวน|ด[^\u0E4D]?าเนิน|ส[^\u0E4D]?าหรับ|งำน|กำร|บำท|ผู[รวเ]|ไฟฟา/g;

export function assessTextQuality(text: string): TextQuality {
  const compact = (text || "").replace(/\s+/g, " ").trim();
  if (compact.length < 8) return { usable: false, reason: "almost no text" };

  const nonSpace = [...compact].filter((c) => c !== " ");
  const total = nonSpace.length;
  if (total === 0) return { usable: false, reason: "almost no text" };

  let replacement = 0;
  let letters = 0;
  for (const c of nonSpace) {
    if (c === "�") replacement++;
    if (LETTER.test(c)) letters++;
  }

  if (replacement / total > 0.02)
    return { usable: false, reason: "many unreadable characters" };
  if (letters / total < 0.5)
    return { usable: false, reason: "text looks garbled" };

  // One in a thousand is enough: each one is a wrong word in a contract text.
  const words = compact.match(BROKEN_WORD) ?? [];
  const marks = compact.match(DAMAGED_MARK) ?? [];
  if (words.length + marks.length > total / 1000)
    return {
      usable: false,
      thaiOnly: true,
      reason:
        "Thai vowels and tone marks are damaged in it" + (words.length ? `, as in “${words[0]}”` : ""),
    };
  return { usable: true };
}
