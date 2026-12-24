import ExcelJS from "exceljs";
import type { Row } from "./types";
import { STATUS_LABELS, STAT_COLORS } from "./constants";
import { isAutoRef } from "./rows";
import { localDate } from "./dates";

// F2: export the compliance matrix with ExcelJS so we can set a Thai-capable
// font per cell. The free SheetJS build can't write cell styles, which is why
// Thai showed as boxes until the user manually changed the column font. Here we
// set "TH Sarabun New" on every cell up front, so Thai renders on open.
// (A font can't be *embedded* in .xlsx — Excel substitutes if it isn't
// installed — but this removes the manual step for the common case.)

const THAI_FONT = "TH Sarabun New";

function argb(hex: string): string {
  return "FF" + hex.replace("#", "").toUpperCase();
}

/** About how many lines a text needs in a column of `width` characters. */
const lineCount = (text: string, width: number): number =>
  text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil([...line].length / width)), 0);

const THIN = { style: "thin" as const, color: { argb: "FFD5D9E0" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

export interface ExportOpts {
  rows: Row[];
  project: string;
  showTr: boolean;
  showCat: boolean;
  /** Reviewer name pre-filled into the "Verified By" column (editable in Excel). */
  verifiedBy?: string;
  /** Date pre-filled into the "Date" column; defaults to today (YYYY-MM-DD). */
  date?: string;
}

export function matrixFilename(project: string): string {
  const name = (project || "TOR").replace(/[^\w.\-ก-๙]+/g, "_");
  return `${name}_Compliance_Matrix_${localDate()}.xlsx`;
}

/**
 * A sheet name that Excel accepts: at most 31 characters, none of : \\ / ? * [ ],
 * no ' at either end, and not "History". ExcelJS throws on the others, so a
 * project called "จ้างเหมา 15/2569" gave no file at all.
 */
export function sheetName(project: string): string {
  const name = (project || "TOR")
    .replace(/[:\\/?*[\]]/g, "-")
    .slice(0, 30)
    .replace(/^'+|'+$/g, "")
    .trim();
  return !name || /^history$/i.test(name) ? "TOR" : name;
}

/** Build the compliance-matrix workbook (Thai-capable fonts set per cell). */
export function matrixToWorkbook(opts: ExportOpts): ExcelJS.Workbook {
  const { rows, project } = opts;
  const showTr = opts.showTr && rows.some((r) => r.translation);
  const showCat = opts.showCat;
  const showFig = rows.some((r) => !!r.image);
  // Provenance columns, conditional like Figure: present only when there is
  // something to put in them. Page is absent on AI-structured extractions,
  // where the model is never told page positions.
  const showPage = rows.some((r) => typeof r.page === "number");
  const showSource = rows.some((r) => !!r.source);
  const verifiedBy = opts.verifiedBy?.trim() || "";
  const date = opts.date || localDate();

  const wb = new ExcelJS.Workbook();
  wb.creator = "Nyarlathotep";
  wb.created = new Date();
  const ws = wb.addWorksheet(sheetName(project), {
    // A4 across, as wide as the page. Printed as it was, 25 rows took 8 pages, with
    // the status of a requirement on another sheet than its text.
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    headerFooter: { oddFooter: "&C&P / &N" },
  });

  // Column widths, in order. Page and Source sit next to Reference: all three
  // answer "which requirement is this and where do I find it".
  const widths = [8, 12];
  if (showPage) widths.push(7);
  if (showSource) widths.push(26);
  widths.push(65);
  if (showTr) widths.push(55);
  if (showCat) widths.push(14);
  widths.push(18, 55, 16, 12);
  if (showFig) widths.push(24);
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const ncol = widths.length;
  // Page sits third when present, straight after Item No. and Reference.
  // Derived here beside the other column maths rather than written as a literal
  // at the point of use, so the two stay in step if the order ever changes.
  const pageCol = showPage ? 3 : -1;
  // Item No. + Reference + [Page] + [Source] + Requirement + [Translation] +
  // [Category], then Status.
  const statusCol =
    3 +
    (showPage ? 1 : 0) +
    (showSource ? 1 : 0) +
    (showTr ? 1 : 0) +
    (showCat ? 1 : 0) +
    1;

  // Title block.
  const title = ws.addRow([project || "TOR Compliance Matrix"]);
  title.getCell(1).font = { name: THAI_FONT, size: 16, bold: true };
  ws.mergeCells(title.number, 1, title.number, ncol);
  const sub = ws.addRow([`Compliance Matrix — generated ${localDate()}`]);
  sub.getCell(1).font = { name: THAI_FONT, size: 11, color: { argb: "FF8A8A8A" } };
  ws.mergeCells(sub.number, 1, sub.number, ncol);
  ws.addRow([]); // spacer

  // Header row.
  const headerLabels = ["Item No.", "Reference"];
  if (showPage) headerLabels.push("Page");
  if (showSource) headerLabels.push("Source Document");
  headerLabels.push("Requirement / Specification");
  if (showTr) headerLabels.push("English Translation");
  if (showCat) headerLabels.push("Category");
  headerLabels.push("Compliance Status", "Remarks", "Verified By", "Date");
  if (showFig) headerLabels.push("Figure");
  const header = ws.addRow(headerLabels);
  header.height = 22;
  header.eachCell((c) => {
    c.font = { name: THAI_FONT, size: 13, bold: true };
    c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF1F6" } };
    c.border = BORDER;
  });
  ws.views = [{ state: "frozen", ySplit: header.number }];
  ws.pageSetup.printTitlesRow = `${header.number}:${header.number}`; // on every printed page

  // Data rows.
  rows.forEach((row, i) => {
    const arr: (string | number)[] = [i + 1, row.ref];
    // Kept as a real number so Excel can sort and filter by it.
    if (showPage) arr.push(typeof row.page === "number" ? row.page : "");
    if (showSource) arr.push(row.source ?? "");
    arr.push(row.requirement);
    if (showTr) arr.push(row.translation);
    if (showCat) arr.push(row.category);
    // The name and the date say that someone checked this row.
    const checked = row.status !== "open";
    arr.push(
      STATUS_LABELS[row.status] || row.status,
      row.remarks,
      checked ? verifiedBy : "",
      checked ? date : "",
    );
    const r = ws.addRow(arr);
    r.font = { name: THAI_FONT, size: 14 };
    r.alignment = { vertical: "top", wrapText: true };
    r.eachCell({ includeEmpty: true }, (c) => (c.border = BORDER));
    // Colour-code the status cell text (comply green / partial amber / …).
    const sc = r.getCell(statusCol);
    sc.font = {
      name: THAI_FONT,
      size: 14,
      bold: true,
      color: { argb: argb(STAT_COLORS[row.status] || "#5c6480") },
    };
    sc.alignment = { vertical: "top", horizontal: "center" };
    r.getCell(1).alignment = { vertical: "top", horizontal: "center" };
    // Grey: this number is not in the document.
    if (isAutoRef(row.ref))
      r.getCell(2).font = { name: THAI_FONT, size: 14, italic: true, color: { argb: "FF8A8A8A" } };
    // Page is written as a real number so Excel can sort by it, and Excel's
    // general alignment right-aligns numbers — which left a ragged column
    // against the centred "Page" header. Centre it explicitly to match.
    if (pageCol > 0)
      r.getCell(pageCol).alignment = { vertical: "top", horizontal: "center" };
    // Taller row so the anchored figure (added later) has space to show — and
    // never lower than its text, which a fixed height would cut off.
    if (row.image)
      r.height = Math.max(
        86,
        21 * Math.max(lineCount(row.requirement, 62), lineCount(row.remarks, 52)),
      );
  });

  return wb;
}

// ── Figure embedding (async: needs to decode each image for its aspect ratio) ──

function imageDims(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => resolve({ w: 150, h: 100 });
    im.src = dataUrl;
  });
}

/** Fit (w,h) into a maxW×maxH box, preserving aspect ratio. */
function fitBox(
  dims: { w: number; h: number },
  maxW: number,
  maxH: number,
): { w: number; h: number } {
  const scale = Math.min(maxW / dims.w, maxH / dims.h, 1);
  return { w: Math.round(dims.w * scale), h: Math.round(dims.h * scale) };
}

/** Anchor each row's snipped figure into the "Figure" column. */
async function embedFigures(
  wb: ExcelJS.Workbook,
  rows: Row[],
): Promise<void> {
  if (!rows.some((r) => r.image)) return;
  const ws = wb.worksheets[0];

  let headerNum = 0;
  let figCol = 0;
  ws.eachRow((row, n) => {
    if (row.getCell(1).value === "Item No.") {
      headerNum = n;
      row.eachCell((c, col) => {
        if (c.value === "Figure") figCol = col;
      });
    }
  });
  if (!headerNum || !figCol) return;

  for (let i = 0; i < rows.length; i++) {
    const src = rows[i].image;
    if (!src) continue;
    const excelRow = headerNum + 1 + i; // 1-based
    const box = fitBox(await imageDims(src), 150, 100);
    const extension = src.startsWith("data:image/png") ? "png" : "jpeg";
    const imgId = wb.addImage({ base64: src.split(",")[1] || src, extension });
    ws.addImage(imgId, {
      tl: { col: figCol - 1 + 0.08, row: excelRow - 1 + 0.08 },
      ext: { width: box.w, height: box.h },
      editAs: "oneCell",
    });
  }
}

/** Build the workbook and trigger a browser download. */
export async function downloadMatrix(opts: ExportOpts): Promise<void> {
  const wb = matrixToWorkbook(opts);
  await embedFigures(wb, opts.rows);
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = matrixFilename(opts.project);
  a.click();
  URL.revokeObjectURL(url);
}
