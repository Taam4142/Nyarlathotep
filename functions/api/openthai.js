// Cloudflare Pages Function — proxy to iApp's OpenThai 2.1 document OCR.
// Route: /api/openthai  (keeps IAPP_API_KEY server-side; the key is billed per page)
// Hardened via ./_guard.js (RISK_REVIEW R6): origin allow-list, body cap,
// per-IP rate limit, optional shared secret. (No model field to allow-list.)
//
// Contract with the browser: POST JSON
//   { "image": "<base64 PNG of ONE page>" }   → OCR that page
//   { "probe": true }                           → free connectivity/key check
//
// WHY JSON + BASE64 RATHER THAN FORWARDING MULTIPART: _guard.js reads the body
// as text to enforce the size cap, which would corrupt raw binary. The page is
// sent base64 (as the Vision proxy already does) and turned back into a file
// here, where iApp's multipart contract can be met properly.
//
// WHY THE PLAIN-TEXT ENDPOINT (/ocr, "OpenThai 2.1 OCR Text") AND NOT /markdown:
// the matrix treats OCR output as verbatim source text. Markdown output is what
// put `####`, `*` and `\-` into requirement text and hid 70 clause references on
// a real 503-row extraction (TESTING.md §3g). Plain text cannot do that. It is
// also about a third of the price (0.049 vs 0.15 IC per page, per iApp's docs).
// If table structure is ever wanted, /markdown is a one-line change here — but
// its output would then need cleanModelMarkdown like the other model engines.

import { guard, corsHeaders, json } from "./_guard.js";

const IAPP_OCR_URL = "https://api.iapp.co.th/v3/store/ocr/document/ocr";

export async function onRequestOptions({ request, env }) {
  return new Response(null, { status: 204, headers: corsHeaders(request, env) });
}

export async function onRequestPost({ request, env }) {
  const g = await guard(request, env);
  if (g.error) return g.error;

  // The single most likely setup mistake, and one the browser can't diagnose:
  // say so plainly instead of forwarding a request iApp will reject as 401.
  if (!env.IAPP_API_KEY) {
    return json(
      500,
      { error: "IAPP_API_KEY is not set in Cloudflare Pages env vars." },
      g.cors,
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(g.body);
  } catch {
    return json(400, { error: "Invalid JSON body" }, g.cors);
  }

  const form = new FormData();
  if (!parsed.probe) {
    if (typeof parsed.image !== "string" || parsed.image.length === 0) {
      return json(400, { error: "Missing page image" }, g.cors);
    }
    let bytes;
    try {
      const bin = atob(parsed.image);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } catch {
      return json(400, { error: "Page image is not valid base64" }, g.cors);
    }
    form.append("file", new Blob([bytes], { type: "image/png" }), "page.png");
  }
  // A probe deliberately sends NO file. Per iApp's docs both "missing file"
  // (400) and "invalid key" (401) are returned unbilled, so this checks the
  // route end to end without spending a page.

  try {
    const resp = await fetch(IAPP_OCR_URL, {
      method: "POST",
      headers: { apikey: env.IAPP_API_KEY },
      body: form,
    });
    const text = await resp.text();
    const headers = { "Content-Type": "application/json", ...g.cors };
    // Pass billing visibility through to the browser.
    const billed = resp.headers.get("iapp-input-pages");
    if (billed) headers["iapp-input-pages"] = billed;
    return new Response(text, { status: resp.status, headers });
  } catch (e) {
    return json(502, { error: e.message }, g.cors);
  }
}
