import { createWorker } from "tesseract.js";
import { pdfjsLib, rasterizePage } from "./pdf";
import { fetchWithRetry, apiErrorMessage } from "./net";
import { extractTyphoonText } from "./typhoon";
import { cleanModelMarkdown, poolMarkdownEvidence } from "./markdown";
import { pageTextFromOcr } from "./ocrlines";
import type { OcrProgress, PageProgress } from "./types";
import { TYPHOON_MODEL } from "./models";

// Re-exported so existing `import { TYPHOON_MODEL } from "./ocr"` sites keep working.
export { TYPHOON_MODEL };
// Verbatim OCR prompt. Can be swapped for the typhoon-ocr package's exact prompt.
export const TYPHOON_OCR_PROMPT =
  "Below is an image of one page from a Thai/English document (a Terms of Reference). Read it and return the text exactly as it appears — verbatim, preserving Thai text, numbers, units, and the clause numbering/structure. Return PLAIN TEXT only, with the original line breaks. Do NOT add Markdown or any formatting: no #, no *, no ** — a clause number must start its line so nothing precedes it. Do NOT translate, summarize, or add commentary.";

const PAGE_BREAK = "\n\n--- PAGE BREAK ---\n\n";

/**
 * Pages that an earlier run already read, by index. A run fills this list as it
 * goes. One that fails on page 20, or is cancelled, then goes on from there: the
 * 19 pages before it are not read again, and not paid for twice.
 */
export type PagesDone = (string | undefined)[];

/**
 * One request per page meets a limit like "20 per minute" on every long scan.
 * That is normal, so wait for it (5 x 15 s, or what the service says) instead of
 * giving up after a few seconds.
 */
export const OCR_RETRY = { retries: 5, minWait429Ms: 15_000 };

// Tesseract.js — fully client-side OCR, no API key, Thai+English.
let _tessWorker: Awaited<ReturnType<typeof createWorker>> | null = null;
async function getTessWorker(onLog?: (m: any) => void) {
  if (_tessWorker) return _tessWorker;
  _tessWorker = await createWorker(["tha", "eng"], 1, {
    logger: (m: any) => {
      onLog && onLog(m);
    },
  });
  return _tessWorker;
}

// Frees the worker's WASM memory after a run (RISK_REVIEW R12 — it used to be
// created once and never terminated, lingering for the rest of the session).
// The Thai/English language-pack files stay cached separately by tesseract.js
// (IndexedDB, its own cacheMethod — confirmed in the library's README), so
// the next run re-initializes quickly rather than re-downloading ~15 MB.
// Swallows its own failure so a bad termination can never mask the real
// outcome (success or error) propagating through the caller's try/finally.
async function terminateTessWorker(): Promise<void> {
  if (!_tessWorker) return;
  const w = _tessWorker;
  _tessWorker = null;
  try {
    await w.terminate();
  } catch {
    /* best-effort cleanup only */
  }
}

export async function ocrPDFTesseract(
  file: File,
  onProgress?: OcrProgress,
  signal?: AbortSignal,
  done: PagesDone = [],
): Promise<string> {
  const ab = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: ab }).promise;
  const total = pdf.numPages;
  let current = 1;
  const worker = await getTessWorker((m) => {
    if (m.status === "recognizing text" && onProgress)
      onProgress(current, total, Math.max(1, Math.round(m.progress * 100)));
  });
  // The worker cannot stop in the middle of a page, and a page takes seconds. So
  // a cancel does not wait for it: the `finally` below ends the worker at once.
  const cancelled = new Promise<never>((_, reject) => {
    signal?.addEventListener(
      "abort",
      () => reject(new DOMException("Aborted", "AbortError")),
      { once: true },
    );
  });
  cancelled.catch(() => {}); // it may fire when nobody is waiting for it
  try {
    const texts: string[] = [];
    for (let p = 1; p <= total; p++) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const known = done[p - 1];
      if (known !== undefined) {
        texts.push(known);
        continue;
      }
      current = p;
      onProgress && onProgress(p, total, 0);
      const b64 = await rasterizePage(pdf, p, 3); // higher scale = better Thai accuracy
      // `blocks` carries the per-line bounding boxes, and tesseract.js omits
      // it unless asked. They are what lets a requirement wrapped across
      // several lines be rejoined into one row instead of several fragments.
      const { data } = await Promise.race([
        worker.recognize("data:image/png;base64," + b64, {}, {
          blocks: true,
          text: true,
        }),
        cancelled,
      ]);
      texts.push((done[p - 1] = pageTextFromOcr(data)));
    }
    return texts.join(PAGE_BREAK);
  } finally {
    // Runs on success, thrown error, and AbortError alike.
    await terminateTessWorker();
  }
}

// Typhoon OCR — Thai-specialized VLM via the /api/typhoon proxy (free tier).
export async function ocrPDFTyphoon(
  file: File,
  onProgress?: PageProgress,
  signal?: AbortSignal,
  done: PagesDone = [],
): Promise<string> {
  const ab = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: ab }).promise;
  const numPages = pdf.numPages;
  // Raw per-page text, cleaned only after every page is in — see
  // cleanModelMarkdown's doc comment for why this cannot be cleaned as it
  // arrives: the Markdown-evidence gate has to see the whole document, not
  // one page in isolation.
  const rawTexts: string[] = [];
  for (let p = 1; p <= numPages; p++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const known = done[p - 1];
    if (known !== undefined) {
      rawTexts.push(known);
      continue;
    }
    onProgress && onProgress(p, numPages);
    const b64 = await rasterizePage(pdf, p);
    const res = await fetchWithRetry("/api/typhoon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: TYPHOON_MODEL,
        max_tokens: 16000,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: { url: "data:image/png;base64," + b64 },
              },
              { type: "text", text: TYPHOON_OCR_PROMPT },
            ],
          },
        ],
      }),
    }, { ...OCR_RETRY, onWait: (ms) => onProgress?.(p, numPages, ms) });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      // Typhoon reports the reason in `detail`, not `error.message` — reading
      // only the latter reduced every upstream failure to a bare status code.
      throw new Error(
        apiErrorMessage(e, `Typhoon OCR API ${res.status}`),
      );
    }
    const data = await res.json();
    const txt = data.choices?.[0]?.message?.content || "";
    // typhoon-ocr wraps its result in {"natural_text": "...\n..."} — unwrap it
    // so the structurer sees real newlines and splits into rows (bug: one giant
    // row of literal \n symbols otherwise).
    rawTexts.push((done[p - 1] = extractTyphoonText(txt)));
  }
  // Strip any Markdown the model added anyway, now that every page is in. The
  // prompt asks for plain text, but a prompt is a request: heading markers
  // used to hide the clause number underneath them, and the evidence gate
  // must see the whole document — a page with nothing but bullets and no
  // heading of its own would otherwise never trip it.
  const allowBulletRewrite = poolMarkdownEvidence(rawTexts);
  return rawTexts
    .map((t) => cleanModelMarkdown(t, allowBulletRewrite))
    .join(PAGE_BREAK);
}

/**
 * Page text out of an iApp document-OCR response.
 *
 * The plain-text endpoint returns `text` as an ARRAY of strings — one per page
 * for a multi-page upload. We send one page at a time, so normally there is one
 * entry, but joining them all means a response that splits a page into several
 * strings loses nothing. Tolerates a bare string too, in case the shape moves.
 */
export function extractOpenThaiText(data: unknown): string {
  const t = (data as { text?: unknown } | null)?.text;
  if (Array.isArray(t)) return t.filter((s) => typeof s === "string").join("\n");
  if (typeof t === "string") return t;
  return "";
}

// OpenThai 2.1 (iApp) — Thai document OCR via the /api/openthai proxy, billed
// per page to the deployment's IAPP_API_KEY (≈0.049 IC/page on the text
// endpoint).
//
// Sent ONE PAGE PER CALL even though iApp accepts a whole PDF: that is what
// gives every row an exact page number (the PAGE_BREAK markers), lets the
// progress bar, wait-time estimate and Cancel button work, and keeps each
// request under the proxy's 8 MB body cap — a real 24-page scanned TOR is
// 11 MB, which would be refused whole.
//
// Scale 2 renders an A4 page at 1190 × 1683 px: above iApp's 1,000 px
// minimum long side and below the 3,000 px point where it downscales anyway.
//
// NOT passed through cleanModelMarkdown: this is an OCR engine on the plain
// text endpoint, not a language model asked for Markdown, so there is no
// Markdown to remove — and R14 says not to edit verbatim text without cause.
export async function ocrPDFOpenThai(
  file: File,
  onProgress?: PageProgress,
  signal?: AbortSignal,
  done: PagesDone = [],
): Promise<string> {
  const ab = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: ab }).promise;
  const numPages = pdf.numPages;
  const texts: string[] = [];
  for (let p = 1; p <= numPages; p++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const known = done[p - 1];
    if (known !== undefined) {
      texts.push(known);
      continue;
    }
    onProgress && onProgress(p, numPages);
    const b64 = await rasterizePage(pdf, p);
    const res = await fetchWithRetry("/api/openthai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ image: b64 }),
    }, { ...OCR_RETRY, onWait: (ms) => onProgress?.(p, numPages, ms) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(apiErrorMessage(data, `OpenThai OCR API ${res.status}`));
    }
    texts.push((done[p - 1] = extractOpenThaiText(data)));
  }
  return texts.join(PAGE_BREAK);
}

// Google Cloud Vision — free-tier OCR (1,000 pages/mo) with good Thai, via the
// /api/vision proxy (GOOGLE_VISION_API_KEY stays server-side). DOCUMENT_TEXT_DETECTION.
export async function ocrPDFVision(
  file: File,
  onProgress?: PageProgress,
  signal?: AbortSignal,
  done: PagesDone = [],
): Promise<string> {
  const ab = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: ab }).promise;
  const numPages = pdf.numPages;
  const texts: string[] = [];
  for (let p = 1; p <= numPages; p++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const known = done[p - 1];
    if (known !== undefined) {
      texts.push(known);
      continue;
    }
    onProgress && onProgress(p, numPages);
    const b64 = await rasterizePage(pdf, p);
    const res = await fetchWithRetry("/api/vision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        requests: [
          {
            image: { content: b64 },
            features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
            imageContext: { languageHints: ["th", "en"] },
          },
        ],
      }),
    }, { ...OCR_RETRY, onWait: (ms) => onProgress?.(p, numPages, ms) });
    const data = await res.json().catch(() => ({}));
    const perr = data.responses?.[0]?.error;
    if (!res.ok || data.error || perr) {
      const msg =
        data.error?.message || perr?.message || `Vision API ${res.status}`;
      throw new Error(msg);
    }
    const txt = data.responses?.[0]?.fullTextAnnotation?.text || "";
    texts.push((done[p - 1] = txt));
  }
  return texts.join(PAGE_BREAK);
}

export async function ocrPageWithGemini(
  pageB64: string,
  pageNum: number,
  geminiKey: string,
  geminiModel: string,
  signal?: AbortSignal,
): Promise<string> {
  // Key goes in the x-goog-api-key header, not the URL (RISK_REVIEW R7) — see
  // the matching comment in extract.ts for why/how this was verified.
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`;
  const res = await fetchWithRetry(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": geminiKey,
    },
    signal,
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { inline_data: { mime_type: "image/png", data: pageB64 } },
            {
              text: `This is page ${pageNum} of a scanned Thai TOR document. Extract ALL text exactly as written — verbatim Thai and English. Preserve numbering and paragraph structure. Return only the extracted text.`,
            },
          ],
        },
      ],
      generationConfig: { temperature: 0, maxOutputTokens: 16384 },
    }),
  }, OCR_RETRY);
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e?.error?.message || `Gemini Vision API ${res.status}`);
  }
  const data = await res.json();
  // Returns RAW text — deliberately not cleaned here. This is a language
  // model, and its output does need the same Markdown guard as Typhoon
  // (Google Vision / ocrPDFVision is the one genuinely NOT wrapped, since it
  // is an OCR API rather than a model). But cleaning has to happen after the
  // caller's page loop, with evidence pooled across every page — see
  // cleanModelMarkdown's doc comment. Cleaning one page in isolation here is
  // exactly the bug that shipped and was then found on a real document.
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
}
