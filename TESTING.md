# TESTING.md — Nyarlathotep

> How this project is verified: the automated suite, the sample PDFs, the manual walkthrough, and — most
> importantly — **what cannot be verified automatically and therefore needs a human**.
> Risk context: [`RISK_REVIEW.md`](RISK_REVIEW.md) · Plan: [`ROADMAP.md`](ROADMAP.md).
> Last updated 2026-12-24.

---

## 1. Automated checks

```bash
npm run typecheck   # tsc --noEmit
npm run test        # vitest run  — 410 tests
npm run build       # vite build → dist/
```

**Coverage shape — know what these do and don't cover:**

| Layer | Covered by | Notes |
| --- | --- | --- |
| `src/lib/*` — pure logic | 375 unit tests, 26 files | The well-tested core: pdf, tables, clauseref, furniture, extract, ocr, net, textquality, rows, history, review, storage, dates, xlsx and the rest. `clauseref.test.ts` has 63 line starts, many from public TORs: which number is a clause, and which a quantity. `ocr.test.ts` checks that a failed run goes on with the page that failed. |
| `src/App.tsx` — the UI | 35 tests, 3 files | Testing Library + jsdom. `App.test.tsx` (25): rows, library, filters, undo, menus, windows, a second tab. `App.extract.test.tsx` (8): choose a PDF and extract it; only pdf.js is replaced, everything after it is the real app. `App.a11y.test.tsx` (2): axe. It is *not* full coverage — most UI behaviour still needs the manual pass in §3. |
| Everything else | — | Extraction against live APIs, OCR, PDF rendering, Excel output fidelity: **manual**. |

> **`App.tsx` (3,900+ lines) is type-checked with full `strict` since 2026-12-24**, like every other file.
> Before that, a comment that began with `@ts-nocheck` kept the check off while `typecheck` was green
> ([`RISK_REVIEW.md`](RISK_REVIEW.md) R17). To see that it is on, plant an error: with
> `const x: number = "text"` in `App.tsx`, `npm run typecheck` must fail. Types say nothing about what the
> UI *does*, so the 35 UI tests and the manual pass in §3 are still needed for changes there.

### Gotcha: `App.test.tsx` and the auto-focus race
`addRow()` in `App.tsx` schedules a `setTimeout(…, 60)` that focuses the new row's textarea. Under load
that deferred focus can land *after* a subsequent `user.type()` has begun and steal keystrokes, causing
flaky failures. The tests use an `addRow(user)` helper that waits past that window. If you add a test that
clicks "+ Row", **use the helper** rather than clicking the button directly. Vitest also doesn't inject
Jest-style globals here, so RTL's auto-cleanup doesn't fire — `afterEach(cleanup)` is explicit and must
stay.

---

## 2. Sample PDFs

Two generated fixtures live in [`tools/fixtures/`](tools/fixtures/):

| File | What it exercises |
| --- | --- |
| `TOR-Sample-Digital.pdf` (3pp) | Real embedded digital text in **Thai + English**; all seven clause-ref styles (`3.1`, `๓.๒`, `3.3`, `ข้อ 4`, `(5)`, `๖.`, nested `๖.๑๑.๒`); a **3-column equipment table**; a **vector-drawn** single-line diagram; and an **embedded raster photo**. |
| `TOR-Sample-Scanned.pdf` (1p) | An **image-only page with no text layer**, forcing `detectPDFType → "scanned"` and the OCR path. |

**These are synthetic.** They prove the pipeline runs correctly on realistic Thai/English content, but they
are *clean* — no scanner noise, skew, or compression artifacts. **They do not validate real-world OCR
accuracy.** A genuine scanned TOR remains the one test only the engineer can provide.

Both carry an on-page notice that they are test fixtures, not real project documents.

### Regenerating them
Requires Windows with `TH Sarabun New` installed (`C:\Windows\Fonts\THSarabunNew.ttf`) — the same font the
Excel export targets, embedded so the Thai is genuinely extractable rather than drawn as shapes.

```bash
cd tools/fixtures && npm install && npm run build
```

`tools/fixtures/` has **its own `package.json` on purpose** — `pdf-lib`, `@pdf-lib/fontkit`, and
`@napi-rs/canvas` are dev-only fixture tooling and must never enter the app's dependency tree or bundle.
(`@napi-rs/canvas` ships prebuilt binaries, so no native build toolchain is needed.)

---

## 3. Manual walkthrough

Run after any UI change, and in full before a release. ~15–20 min.

**Where:** steps needing **Typhoon / Claude / Google Vision** must run on the **deployed site** — those go
through Cloudflare Pages Functions that don't exist under `npm run dev`. **Browser OCR**, **Text PDF**, and
**Gemini** (own key) work locally.

### A. Digital PDF — `TOR-Sample-Digital.pdf`
1. **Upload** → expect *"Digital PDF detected — ready for extraction."* Rows that are already there stay.
2. **Extract** with Typhoon → expect *"Digital PDF — read its exact text layer instantly, skipping OCR"*
   with the button *"Re-run with Typhoon OCR"*, and **25 rows, all "Not checked"**. If it instead says it
   fell back to OCR, the text-quality guard mis-scored a clean file — that's a bug worth reporting.
   A real TOR also gets *"12 lines were left out (headers, page numbers, signatures)."*, and *"Page 4 has no
   text (a scan or a picture)"* if there is such a page. This sample has neither.
3. Switch to **✎ Text PDF — No AI · exact**, re-extract → expect identical rows, instantly, no network, and
   no question, because nothing was changed. Now write a remark and press **Extract** again → the app
   **asks first**: *"This replaces the matrix (25 rows), with every status and remark. Undo brings it back."*
   Cancel changes nothing. After OK, **one** Undo brings the remark back.
4. **Check refs:** `3.1`, `๓.๒`, `3.3`, `4` (from `ข้อ 4`), `5` (from `(5)`), `๖`, `๖.๑๑.๒`.
   *Expected, not a bug:* title/subtitle lines become their own rows. Note the splitter is **no longer**
   strictly "one line = one row" — since 2026-08-20 it rejoins lines that a requirement wrapped across,
   using line geometry (§3b). A requirement spanning several PDF lines should now appear as ONE row.
5. **Table (p2):** the five equipment rows should join their three columns with ` — `
   (e.g. `1 — ตู้ควบคุม MDB ขนาด 400A — Siemens หรือเทียบเท่า`), not mash together and not split into
   separate rows.
6. **📷 Snip (p3):** crop the **vector diagram**, attach to a row → thumbnail appears, click to enlarge.
   Repeat cropping the **photo**. *(Covers both figure types; see §4 — this is unverifiable in the sandbox.)*
7. **Review tools:** search filters with a match count · tick rows → bulk status-set · duplicate a
   requirement verbatim → both rows get **⧉ Duplicate** · **Ctrl+Z / Ctrl+Y** reverts and redoes.
   **Library:** three rows on *Comply*, a remark in one of them, no row selected, click *Comply — Standard*
   → *"Filled 2 rows … 1 row keeps its own remark."*
8. **Persistence:** reload → session restored incl. figures · **Save .json** → **New** → **Load .json** ·
   open the app in a **second tab** → the first one shows a yellow message and does not save any more.
9. **Export:** three rows on *Comply*, the others "Not checked", project name `ทดสอบ 15/2569`, set
   **Verified by…**, click **↓ Export .xlsx** → the message says how many rows are not checked and not
   signed. In Excel: Thai renders with no font fiddling, status cells colour-coded, figures in a "Figure"
   column, **Verified By + Date only in the three checked rows**, `CL-…` refs grey. Print preview: A4
   landscape, one page wide, headings on every page.
10. **Accessibility:** Tab through the row fields → a visible focus ring on every control **including the
    Compliance Status and Category dropdowns**. With OS "reduce motion" on, the brand dot and progress bar
    should not animate.

### B. Scanned PDF — `TOR-Sample-Scanned.pdf`
11. **New**, then upload → expect *"Scanned PDF detected."*
12. Extract with **🆓 Browser OCR** (offline, no key; first run downloads a Thai language pack) → expect
    legible Thai/English roughly matching the source. OCR is never perfect; gibberish is a bug, minor
    character errors are not.
13. *Optional, deployed:* compare **✦ Typhoon** on the same file — it's Thai-tuned and should generally
    read Thai more accurately.

### Reporting a problem
Give the step number, expected vs. actual, a screenshot if visual, and the exact text of any banner.

---

## 3b. The real-document pass (2026-08-20)

The synthetic fixtures in §2 are written by hand, which means they can only ever
confirm the assumptions used to write them. On 2026-08-20 the extraction path was
run against **three published Thai government TORs** — 45 pages, three agencies,
three sets of house conventions:

| Source | Document | Pages |
| --- | --- | ---: |
| Office of the Auditor General | equipment procurement | 9 |
| Rajamangala Univ. of Technology Srivijaya | CCTV / fingerprint system | 22 |
| Dairy Farming Promotion Organization | facility works | 14 |

**It found two real bugs within the hour, neither visible to the 137 tests then
passing.** Both were on the *default* path — Typhoon on a digital PDF reads the
text layer directly — not in a niche mode:

1. **Clause numbers written with spaced dots** (`๓ . ๑`) matched only their first
   component, so ๓.๑ through ๓.๗ all carried ref "๓".
2. **Token-splitting corrupted the requirement text.** `2,000,000.-` became
   `2,000, — 000. - ` — a verbatim-law violation on a budget figure.

A third finding, wrapped-line over-splitting, was fixed the same day.

### Repeating it

Not automated, because it needs documents this repo does not ship. To redo it:

1. Fetch a few public TOR PDFs (Thai agencies publish procurement TORs openly).
2. Copy them into `public/` temporarily — the dev server must serve them over
   HTTP so the app's own pdf.js can load them. **Remove them afterwards**; they
   are not committed.
3. In the browser console against `npm run dev`, import the real modules
   (`/src/lib/pdf.ts`, `/src/lib/extract.ts`, `/src/lib/tables.ts`) and run
   them directly — not a reimplementation.

### The three checks worth running every time

- **Verbatim integrity.** Concatenate every glyph pdf.js reports, strip
  whitespace, and compare against the extractor's output similarly stripped. They
  must contain the *same characters in the same counts*. Compare multisets rather
  than strings: the extractor deliberately reorders cells into visual reading
  order, while raw pdf.js follows the PDF's content stream, so a pure ordering
  difference is expected and correct.
- **Rows per page.** A TOR page holds perhaps 5–15 requirements. ~30 means the
  splitter is fragmenting; a very low number means it is over-merging.
- **Share of rows carrying a real clause reference.** Low means fragments are
  being emitted as requirements. It rose from 24–49 % to 61–84 % once wrapped
  lines were joined.

  > **Read this one with care on a bulleted document.** Where requirements are
  > dash-bulleted spec lines hanging off a numbered clause, most rows correctly
  > have no ref of their own, and the share stays low however good the split is.
  > On the AMR TOR it reads 28 % while the extraction is sound. Rows-per-page is
  > the reliable signal there.

---

## 3c. The first real *AMR* document (2026-08-20)

§3b used three published government TORs. This pass used a **real AMR equipment
TOR** (2 pages, scanned). It differed from all three in two ways that mattered:

- it is **scanned**, so it runs the **OCR path**, which §3b never exercised;
- its house style is **bulleted**, not paragraphed — most requirements are
  dash-bulleted spec lines hanging off a numbered clause, with no ref of their own.

**It immediately caught a regression shipped the same day.** `joinWrappedRows`
guarded against absorbing a line that opened a *clause reference*, but not one
that opened a *bullet*. Given three consecutive bullets where the first ran to
the margin, it welded all three into a single row — the exact failure the guard
existed to prevent. The three published TORs are paragraph-style and never
exercised it. Fixed by widening the guard to bullet markers (`opensNewItem`).

> A marker only counts as a bullet when whitespace follows it. That is what
> separates a bullet from a minus sign, and real TORs write both on one line:
> `- มีอุณหภูมิในการใช้งาน -๔๐ ถึง ๘๐ องศาเซลเซียส`.

### What the OCR path looks like on this document

Measured with the free local Tesseract engine and `structureWithoutAI`:

| Measure | Value | Healthy |
| --- | ---: | --- |
| Rows per page | **40** | 5–15 |
| Continuation fragments | **28 %** | near 0 |
| Page furniture emitted as requirements | **~7 %** | 0 |
| Rows carrying a real clause ref | **21 %** | 60 %+ |

Three things are **known-open** on the OCR path (none regressions — all
pre-existing, all now measured rather than assumed):

1. **Wrapped lines fragment.** ~~Open~~ **FIXED 2026-08-21**
   (`src/lib/ocrlines.ts`). Tesseract does report per-line bounding boxes — it
   just omits them unless the caller asks for `blocks`, and the code took only
   `data.text`. Asking for them makes the same geometric signal the digital path
   uses available here, so the line boxes are adapted into the `RowCell` shape
   and fed to the existing `joinWrappedRows` rather than growing a second,
   separately-wrong copy of the rule. On the AMR document: 75 → 61 rows,
   80 OCR lines → 65. Falls back to the flat text when no geometry is present —
   losing the rejoining is untidy, losing the text would be a correctness bug.
2. **Signature blocks and page numbers become requirements.** ~~Open~~ **FIXED
   2026-08-21** (`src/lib/furniture.ts`). Every page of a Thai government TOR ends
   with a committee signature block (`ลงชื่อ … ประธานกรรมการ`) and a centred page
   number; these were emitted as requirement rows, ~7 % here, scaling with page
   count rather than requirement count. On the AMR document: 80 → 75 rows, the 5
   removed all genuine furniture.

   **The rules were narrowed on 2026-12-24, because they also took requirements**:
   `IP65`, `RS-485`, a sentence about signing or about the committee. A line is
   left out only if it is one of these:
   - **a signature**: it begins with `ลงชื่อ`, or has dots to sign on after that word;
   - **a committee role**: it *ends* in one (fuzzy in the middle, because one scan
     read `ประธานกรรมการ` as `ปรัสสานกรรมาร`) and has little text: up to 24 Thai
     letters, or up to 44 together with dots, a dash or brackets. A line that ends in
     `คณะกรรมการ` is the end of a sentence and stays;
   - **a page number and nothing else**, also as `หน้า 3 จาก 24` or `แผ่นที่ 3 ของ 38 แผ่น`,
     or a number between dashes with fewer than 6 letters around it (`ta   -๑๕-`).
     "Few letters and a digit" alone is no sign any more;
   - **a page header** (new): the same line among the first or last three lines of more
     than half of the pages, on three pages at least. Only the page number may differ.

   A line opening a clause ref or bullet is never a signature or a page number,
   whatever its length — structure beats length. So a page number written `- 1 -`
   reads as a bullet and survives, unless it stands on more than half of the pages.
   The count is always reported in the message, so nothing disappears silently.
3. **OCR digit errors are silent.** Sampled against the page images, Tesseract
   systematically confuses Thai `๔` and `๕`. Observed: stainless `๓๐๔` read as
   `๓๐๕`; `IP ๖๘` as `IP ๒๕`; `๔๐ นิ้ว` as `๕๐ นิ้ว`; clause `๓.๑๑.๔` as `๓.๑๑.๕`;
   a list item `๔.` as `๕.`, which produced a **duplicate ref**. These are exactly
   the values an engineer checks. Tesseract reports per-word confidence and the
   code discards it; surfacing it would satisfy *flag, never silently fill*
   rather than presenting a confident wrong number.

### Why confidence-flagging was investigated and rejected

The obvious answer to (3) is to surface Tesseract's per-word confidence and flag
the low scores. **Measured on this document, that does not work**, and the
measurement is worth keeping so it is not re-proposed:

| Reading | Should be | Word confidence |
| --- | --- | ---: |
| `IP ๒๕` | `IP ๖๘` | **96, 96** |
| `HOMI` | `HDMI` | 84 |
| `Ethemet` | `Ethernet` | 84 |

Across 1,438 words on one page: median confidence **93**, only **30 below 70**,
and `choices` was **never** populated with an alternative (0 words had more than
one candidate). At symbol level the wrong `m` in `Ethemet` — two glyphs, `rn`,
read as one — scored **99**.

A threshold at 70 would flag ~2 % of words and miss every error in the table. It
would read as reassurance while the ingress rating is still wrong. **A signal
that lies is worse than no signal**, so none is shown.

Raising render scale is not a fix either. At scale 4, `HDMI` came out right but
the resolution figures degraded further (`๓,๘๔๐` → `ows`); page-segmentation mode
6 changed nothing. Correct on 3 of 8 checked spec values, versus 2 of 8 at the
current scale 3.

What IS reliable is the *shape* of the failure: it lands on numerals. So the
browser-OCR warning is keyed to that instead — it counts the rows holding a Thai
numeral and names the failure mode (`src/lib/ocrtrust.ts`). On this document, 54
of 80 rows. The real fix is a Thai-tuned engine; **Typhoon on this file has not
yet been measured** (it needs the deployed proxies and an explicit go-ahead to
spend API calls).

**None of this is visible to the test suite**, which is why it is written down
here. The engineer's own AMR documents remain the highest-value test input the
project has.

---

## 3d. Engine bake-off on a real scanned TOR (2026-08-21)

The same real AMR document (2 pages, scanned), read by **browser Tesseract** and
by **Typhoon** through the deployed site, scored against the source page images.

### Structure — the two now agree

| | rows | per page | furniture rows |
| --- | ---: | ---: | ---: |
| Tesseract (after the §3c fixes) | 61 | 30.5 | 0 |
| Typhoon | 60 | 30.0 | 0 |

Worth stating plainly: **the splitting is no longer the problem.** Before the
§3c fixes Tesseract produced 80 rows against Typhoon's 60; it now lands within
one row of a Thai-tuned VLM. Of Typhoon's 60 rows only 3 open with neither a
clause ref nor a bullet, and all 3 are genuine sub-headings or paragraph bodies
rather than fragments.

### Accuracy — the two do not agree at all

Tesseract got **every** checked specification value wrong. Typhoon got every one
right.

| Value | Source | Tesseract | Typhoon |
| --- | --- | --- | --- |
| screen size | `๔๐ นิ้ว` | `๕๐ นิ้ว` ✗ | ✓ |
| video port | `HDMI` | `HOMI` ✗ | ✓ |
| resolution | `๔,๐๙๖ x ๒,๑๖๐` | `๕,๐๑๒ x ๒,๑๒๐` ✗ | ✓ |
| aspect ratio | `๑๖:๙` | `๑๒:@` ✗ | ✓ |
| ingress rating | `IP ๖๘` | `IP ๒๕` ✗ | ✓ |
| power input | `๒๔ VDC` | `๒๕ VDC` ✗ | ✓ |
| signal output | `๔-๒๐mA` | `๕-๒๐กา#` ✗ | ✓ |
| temperature | `-๔๐ ถึง ๘๐` | `-๕๐ ถึง ๕๐` ✗ | ✓ |
| radar band | `๘๐ GHz` | `๕๐ GHz` ✗ | ✓ |
| beam angle | `๘°` | `๕*”` ✗ | ✓ |
| I/O ports | `AI ๔, DI ๑๔` | `Al ๕, Dl ๑๕` ✗ | ✓ |
| ethernet | `Ethernet` | `Ethemet` ✗ | ✓ |
| protocol | `Protocol Modbus` | `1๐1๐๕๐!` ✗ | ✓ |
| cellular | `๓G/๔G` | `๓6/๕6` ✗ | ✓ |
| GSM bands | `๘๕๐/๙๐๐/๑๘๐๐/๑๙๐๐MHz` | `๕๕๐/๕๐๐/๑๕๐๐/๑๕๐๐|ป12` ✗ | ✓ |
| serial | `RS-๒๓๒/RS-๔๘๕` | `พ5-๒๓๒/@35-๕๕๕` ✗ | ✓ |
| steel grade | `๓๐๔` | `๓๐๕` ✗ | ✓ |
| humidity | `๙๕%` | `๓๕%` ✗ | ✓ |
| clause ref | `๓.๑๑.๔` | `๓.๑๑.๕` ✗ | ✓ |
| list item | `๔.` | `๕.` — a **duplicate ref** ✗ | ✓ |

**Evidence classes**, since not all of these are equally verified. Read directly
off the page images at high magnification: screen size, video port, resolution,
aspect, ingress, power input, signal output, temperature. Corroborated by
sequence or by being a standard value rather than by direct reading: the clause
refs (`๓.๑๑.๓` → `๓.๑๑.๔` → `๓.๑๒`; `๒.๑`–`๒.๔`), stainless `๓๐๔`, `๘๐ GHz` radar,
quad-band GSM, RS-232/485, 3G/4G. Nothing here rests on Typhoon alone.

### The finding that matters

**The two engines fail in different places, and only one of them fails
dangerously.**

Tesseract's errors land on **numbers** — an ingress rating, a steel grade, a
temperature range — and it reports them at 92–99 % confidence (§3c). They are
invisible: nothing in the output says the value is suspect, and a plausible
wrong number reads exactly like a right one.

Typhoon's remaining errors land on **Thai words**: `ดัน` read as `ต้น`, `เสายึด` as
`เสาธียด`, `ควบคุม` as `ความคุม`, `บ่อสูบ` as `บ่อลอบ`, `คอนกรีต` as `คอนกรีท`. Any Thai
reader spots these immediately, and **none of them changes a specification
value.**

For a compliance matrix, where the numbers largely *are* the requirement, that
difference decides the engine. **On scanned Thai documents, prefer Typhoon.**
Browser OCR remains the right choice offline, for a first look, or where no
network is available — and it now carries a warning naming exactly this risk
(`src/lib/ocrtrust.ts`).

### Two things learned about the Typhoon API

- It **rejects JPEG with HTTP 400** and accepts PNG. `rasterizePage` returns PNG,
  so the app is fine — but anything sending it a snipped figure would not be.
- It is **layout-sensitive**. A cropped strip of four lines returned only the
  first; the same crop padded onto a page-shaped white canvas returned just
  `- 1 -`. It needs whole pages, which is what `ocrPDFTyphoon` sends.

---

## 3e. Accessibility audit with axe (release-time)

Run against the **deployed** site, not the dev server, and not jsdom. The CSP already
allows `cdn.jsdelivr.net` in `script-src` (tesseract.js needs it), so `axe-core` loads
with no config change:

1. **Clear `localStorage` first.** Autosave restores the last session, and a restored
   matrix puts controls in states the empty app never shows. One finding on 2026-08-21 was
   raised and withdrawn purely because a disabled button had been measured while rows were
   still restored.
2. Open the deploy, inject `https://cdn.jsdelivr.net/npm/axe-core@4.10.2/axe.min.js`.
3. `await axe.run(document, { resultTypes: ["violations"] })` in each state: empty/upload,
   populated matrix, drawer open, help modal open.
4. **Repeat at BOTH a desktop width and a mobile width — this is not optional.**
   On 2026-08-21 the mobile-only run reported the landmark rule on **one** node; the same
   rule at 1280 px fired on **19**, because the sidebar is collapsed behind the drawer at
   narrow widths and simply is not in the audited DOM. Conversely the scrollable-region
   finding exists *only* at narrow widths. Each width hides about half the findings.

Do not trust a violation without measuring it. Axe reports the rule; confirm the cause from
computed values (`scrollWidth` vs `clientWidth`, `tabIndex`, whether the region contains
focusable children) before changing anything.

Baseline as of 2026-08-21: **37–40 rules pass** in every state; three violations open, recorded
as findings K, L and M in [`A11Y_PLAN.md`](A11Y_PLAN.md) with the plan to fix them (P5).

---

## 3f. Scale profile (2026-08-21)

Everything tested before this was small: the real AMR document was **2 pages**, the published
TORs 9–22. Production TORs may run 50–100+, so the question was whether anything falls over
at size. Measured on a **31-page, 5 MB** published Thai document (a TOR-drafting manual, so
genuinely Thai and genuinely long), plus a 30-page and a 9-page control.

> Method note: a `grep` for `/Type /Page` said 54 pages; pdf.js said **31**. The parser wins —
> do not size a document by regex.

### Digital path — no scale concern

| Doc | Pages | Extract | ms/page | Structure | Rows | Rows/page | Heap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5.03 MB | 31 | **908 ms** | 29 | 6 ms | 480 | 15.5 | 21 → **16** MB |
| 0.36 MB | 30 | 674 ms | 22 | 8 ms | 436 | 14.5 | 16 → **11** MB |
| 0.17 MB | 9 | 627 ms | 70 | 1 ms | 157 | 17.4 | 11 → 12 MB |

Under a second for 31 pages, and **heap goes down, not up** — the garbage collector reclaims
faster than extraction allocates. Extrapolated to 100 pages: **~3 s, ~1,550 rows.** Nothing to
fix.

### OCR path (browser Tesseract) — slow but sound

Run end-to-end through the real `ocrPDFTesseract`, all 31 pages, sampling on its progress
callback:

| Measure | Value |
| --- | --- |
| Total | **137.8 s** (2 min 18 s) |
| Per page | mean **4.5 s**, range 1.1–8.6 s |
| Rows produced | 617 (**19.9/page**) |
| Heap | 15 → 25 MB, peak 28, **23 MB after teardown** |

**No leak.** Heap grew ~10 MB across 31 pages and came back down on `terminate()` — the R12
fix holds under sustained load, which a 2-page document could never have shown.

**Time is the only real constraint.** Extrapolated to 100 pages: **~7.5 minutes**. The progress
UI already reports page *n* of *N*, so this is a "leave it running" cost, not a broken one.
Worth telling a user up front rather than letting them think it has hung.

> **Also quantified: the OCR path produces 28 % more rows than the digital path on the SAME
> document** — 617 against 480. That is the wrapped-line fragmentation from §3c, measured
> directly rather than inferred: the digital path rejoins wrapped lines from cell geometry,
> and OCR has no geometry to rejoin from. Every one of those extra ~137 rows is a fragment
> someone has to read and merge by hand.

### Excel export — no concern

480 rows → **74 ms**, **37 KB** (build 4 ms, serialise 70 ms). Extrapolated to 1,500 rows:
~230 ms, ~115 KB. Opens normally.

### Typhoon at scale — NOT measured, and one thing to check first

Typhoon makes **one API call per page**, so a 100-page document is 100 calls. That was not
measured here, because doing so means sending 100 pages through a paid proxy — the extrapolation
matters more than the stopwatch.

> ⚠️ **A hardening recommendation and long documents can collide.** `_guard.js` enforces
> **60 requests per minute per IP**, and [`DEPLOY.md`](DEPLOY.md) §4 recommends switching it on
> by binding a `RATE_LIMIT` KV namespace. It is **off by default** and appears to be off today
> (`ALLOWED_ORIGINS` is set — localhost is CORS-blocked — but the rate limit is a separate
> binding). If it is switched on, a long document OCR-ing faster than ~1 page/second would
> start receiving 429s partway through. `fetchWithRetry` backs off and retries, so it should
> survive, but it would slow down mysteriously.
>
> **Check before running a 100-page document through Typhoon**, and consider whether 60/min is
> the right ceiling once one legitimate document can consume 100 calls in a sitting.

---

## 3g. Markdown leaking into verbatim text (2026-08-21)

Found by the engineer on a real 24-page scanned AMR TOR, extracted with Typhoon.

**Our own prompt caused it.** `TYPHOON_OCR_PROMPT` ended *"Return clean Markdown"*, and the
reply is treated as verbatim source text. So `####`, `*` and `**bold**` landed in the
`requirement` field, and from there in the Excel export — a contractual document.

**The damage was not cosmetic.** `matchClauseRef` requires a line to START with its number,
so a heading marker hid it. On 503 rows:

| | |
| --- | ---: |
| Rows with a synthetic `CL-` ref | 320 (64 %) |
| Refs destroyed by a leading marker | **43** |
| `####` headings · `*` bullets · `**bold**` | 25 · 62 · 44 |

Including the document’s top-level structure: `## ๓. ข้อกำหนดเฉพาะงาน` and
`### ๓.๑ รายการก่อสร้างบ่อสูบน้ำ` both came through as `CL-` rows.

### Why removing it is not a verbatim violation

Verified, not assumed: the source page was rendered and read. The line begins `๓.๑.` with
**no `#` anywhere in the document**. The markers are the model’s, added because we asked for
them. Removing them *restores* the source.

### The one ambiguous case

A leading `*` cannot be proven either way — it might be a real footnote or emphasis marker,
and rewriting a real one would corrupt a requirement. So it is rewritten **only when the same
document contains `####` or `**bold**`**, which proves the model was in Markdown mode and
explains every asterisk in that response. A document with no other Markdown keeps its
asterisks. A leading `-` is never touched — real TORs use dash bullets, and 145 rows here did.

### The bullet rule was wrong at first, and the engineer caught it

It originally rewrote `* ` to `- `, reasoning that a dash is how these documents write
bullets natively. **That was wrong.** Rendering the source page shows a numbered list as

    ๑. ปริมาณงาน
        ๑.๑ ก่อสร้างบ่อสูบน้ำ …

with **no marker of any kind** — just indentation. So rewriting swapped one invented
character for another, and left `- ๑.๑ …`, where the marker still hid the clause reference
exactly as `####` had. The rule now **removes** the marker, which restores the source and
recovers the reference in one step.

### What settled which marker belongs to whom

Five rows arrived as `*   - text` — the model’s bullet in front of the source’s own dash.
Stripping the asterisk **uncovers** the dash rather than destroying it. That is direct
evidence for the whole design: `*` is the model’s formatting, `-` is transcription. It is
also why the dash count rises from 145 to 150 after cleaning rather than staying flat —
five real dashes had been masked.

### Evidence pooling — the bullet fix did not survive contact with the real page loop

Found by the engineer on a re-extraction of the same document. Rows still read `* ส่วนประกอบ…`
with a placeholder ref, even after the `*` fix shipped.

The bug: `cleanModelMarkdown` was called **once per Typhoon API response**, and Typhoon is
called **once per page**. So "the document proves Markdown mode" was actually only ever "this
one page does." A page carrying nothing but a bulleted list, with no `####` heading of its
own, never tripped the gate — even though an adjacent page, from the same OCR run, had.

`cleanModelMarkdown` now takes an optional `allowBulletRewrite` override; every multi-page
caller (Typhoon, Gemini Vision, Claude Vision) collects every page’s raw text first, decides
`poolMarkdownEvidence` once across the whole document, then cleans each page with that shared
verdict. Google Vision is unaffected — it was never wrapped, being an OCR API rather than a
model.

**Measured the gap this closes**, comparing the real 503-row extraction at its worst case
(every row cleaned in total isolation) against pooled evidence: **63 refs recovered unpooled,
70 pooled**. Production sits between the two — most pages happen to carry a heading somewhere,
so most got the benefit anyway, which is exactly why this shipped once before it was caught.

---

### A third marker: backslash escapes

15 rows arrived as `\- text` — a Markdown **escaped hyphen**. The model transcribed the
source’s own dash bullet and then escaped it so Markdown would not re-read it as a list
marker. So the dash is the document’s and the backslash is the model’s: only the backslash
goes.

Unescaping is **not** gated on document evidence, unlike the bullet rule, because Thai prose
contains no backslashes at all — there is no reading under which one before punctuation is
content. The uniformity supports it: all 15 were the same escape, in the same position. Had
backslashes been content, they would vary.

> Worth knowing for the future: Markdown also escapes an ordered-list dot, so `๓\.๑`
> would **destroy** a clause ref outright rather than truncate it — `matchClauseRef` needs
> whitespace or end-of-line after the number, and a backslash is neither. None appeared in
> this document, but the unescape now covers it.

### Result on the real document

**70** refs recovered · 108 rows changed · **0** headings, asterisk bullets or bold spans
left · **0** backslashes · **0** lines beginning `- <number>` · **165** dash bullets, which is
exactly 145 originally visible + 5 masked by a `*` + 15 masked by a `\` — every increase
accounted for by a real dash that had been hidden.

---

## 3h. The 39 fixes on real public TORs (2026-12-24)

Four of the fixes decide which text you get and which lines become rows: quantities (5), lines that
are left out (6), damaged Thai letters (9) and page headers (22). Their unit tests hold single lines,
so this pass used whole public TORs. The old version (`67c566e`) and the new one ran side by side in
the browser on the same files, the way §3b describes. The PDFs were in `public/` only for this test.

| Document | Pages | Rows, old → new | With a real ref | Lines left out | The text is judged |
| --- | ---: | ---: | ---: | --- | --- |
| SWU `T_4956` | 12 | 184 → 181 | 135 → 133 | 12: all "Page N" | good |
| PWA `20130912110143` | 18 | 377 → 342 | 170 → 170 | 35: 17 × the header, 18 × the page number | damaged (`ก าหนด`); old: good |
| STOU `3884` | 39 | 1368 → 1458 | 481 → 474 | 29: 28 × "แผนที่ N ของ 31 แผน", 1 × junk | damaged; old: good |
| `TOR-Sample-Digital.pdf` | 3 | 25 → 25 | 17 → 17 | 0 | good |

- **No requirement was left out.** All 76 lines were read.
- **The old version did lose requirements**, and they are back. In the STOU document: on page 23 a
  sentence about changing the staff, which ends in "คณะกรรมการ"; on page 24 `พ.ศ.2556`; on page 28 `No.4)`.
- **Quantities are no refs any more:** `24 ชั่วโมงต่อวัน` and `1 เมตร จากห้องเครื่อง)` (SWU), `2 ชุด` (STOU).
- **No heading stands inside the row above it.** Every number inside a row that looks like a clause is
  a cross-reference ("ตามข้อ ๓.๑") or a measurement.
- **Verbatim integrity holds in all four.** The characters are the same, in the same counts, as in raw
  pdf.js; only the " — " between table cells is added. Rows and left-out lines together are the whole text.

**What is left:**

- PWA page 8: one row has the ref `๔`, which is none. The line above ends in "…เครื่องสูบน้ำแรงสูงหมายเลข", and
  the number of the pump begins the next line. The old version did the same.
- STOU pages 32 to 39 are scanned drawings with junk as hidden text: 740 of the 1458 rows. Tick them and
  press Delete.
- STOU pages 1, 4 and 31: the page number stands on the line of the title, so it stays in that row.
- A second TOR that is added to the matrix starts at `CL-001` again. The column Source tells them apart.

**Not tested:** the fourth document, https://nia.or.th/download/3316. Its server answered every try with
error 500. So page numbers like "3 - 27", and lists like "1 คอมพิวเตอร์" without a dot, are covered by unit
tests only.

### By hand, the same day

In the built-in browser of the desktop app with `TOR-Sample-Digital.pdf`, and in the real Excel 16.

| Step | Seen |
| --- | --- |
| Extract, then Extract again | 25 rows "Not checked". Without a change there is no question; after a remark or a status the app asks. One Undo brings the remark back |
| Refresh, choose the same PDF | Rows, statuses, remarks and the figure stay |
| Library: three rows *Comply*, a remark in one | "Filled 2 rows … 1 row keeps its own remark." |
| Export as `ทดสอบ 15/2569` | The sheet is called `ทดสอบ 15-2569`. Only the three checked rows have a name and a date. A4 landscape, one page wide. A matrix of 206 rows from two TORs takes 10 pages, with the headings on each |
| Second tab | The first one shows the yellow message and does not save. "Work here" loads the newest rows |
| 375 × 812, the size of a phone | The panel closes when Extract is pressed, and the rows are cards |
| A matrix saved by the old version | All 25 rows are the same: refs, texts, statuses, remarks, the figure and an own library answer |

The main steps also passed on the Cloudflare preview of the branch (`fixes.nyarlathotep-a6o.pages.dev`),
with the same security headers as the live page and without one call to `/api/*`.

**Scanned sample with Typhoon** (2026-12-25, on the same preview, with the engineer's permission):
`TOR-Sample-Scanned.pdf`, one page, one request, 9 rows in about 3 seconds, all refs right. Compared with the
text that `make-scanned.mjs` draws, every letter and number is the same. Only the long dash in the two title
lines came back as a short one (`—` → `-`). It is a clean picture, not a real scan, so this shows that the way
works, not how well Typhoon reads a bad scan (§3d does).

**The engineer's own check** (2026-12-30, on the same preview): they went through the eight changes that alter
how the app works, all but the one for Gemini, and reported no problem. Google refused their Gemini key.

They also looked at the page on a phone and found it fine.

Still open: Gemini Flash 3.8 and Gemini Pro with a real key.

---

## 4. What cannot be verified in the sandbox

Full table with reasons: [`RISK_REVIEW.md`](RISK_REVIEW.md) → *Verification limits*. In short, these need a
real browser or a deployed environment, and **must never be reported as verified without one**:

- **Snip's page render + drag-crop**, and **all OCR page rasterization** — `pdf.js` `render()` depends on
  `requestAnimationFrame`, which is paused in a hidden pane. (Not a code bug.) Since 2026-12-24 there is a
  way around it, see the same table: §3h tested Snip with it.
- **Typhoon / Claude / Google Vision** — the `/api/*` proxies only exist on the deploy.
- **Gemini** — needs a real user-supplied key.
- **Screen-reader behaviour** — semantics verifiable by DOM inspection only.
- **`prefers-reduced-motion`** — the OS toggle can't be emulated.

---

## 5. Definition of done for a change

1. `typecheck` clean · all tests pass · `build` green.
2. The relevant part of §3 re-run — **no behaviour differs** unless the change intended it.
3. Keyboard-only pass over any changed UI.
4. An honest statement of what was verified **and what could not be** (§4).
5. Docs updated in the same commit: [`CHANGELOG.md`](CHANGELOG.md) (user-visible) ·
   [`ROADMAP.md`](ROADMAP.md) (plans/status) · [`RISK_REVIEW.md`](RISK_REVIEW.md) (risks) · this file
   (procedure/fixtures) · [`A11Y_PLAN.md`](A11Y_PLAN.md) (accessibility). One topic, one file.
