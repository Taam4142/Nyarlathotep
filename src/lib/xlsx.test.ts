import { describe, it, expect } from "vitest";
import { matrixToWorkbook, matrixFilename } from "./xlsx";
import { mkRow } from "./constants";

function headerRowNumber(ws: any): number {
  let n = 0;
  ws.eachRow((row: any, num: number) => {
    if (row.getCell(1).value === "Item No.") n = num;
  });
  return n;
}

describe("matrixToWorkbook", () => {
  const rows = [
    mkRow({ ref: "3.2", requirement: "ระบบต้องใช้ PLC", status: "comply", category: "Control/PLC" }),
    mkRow({ ref: "3.3", requirement: "HMI panel", status: "notcomply", category: "Electrical" }),
  ];

  it("writes a header row and data rows with the correct values", () => {
    const ws = matrixToWorkbook({ rows, project: "Site A", showTr: false, showCat: true }).worksheets[0];
    const h = headerRowNumber(ws);
    expect(h).toBeGreaterThan(0);
    const first = ws.getRow(h + 1);
    expect(first.getCell(1).value).toBe(1); // item no
    expect(first.getCell(2).value).toBe("3.2"); // ref
    expect(first.getCell(3).value).toBe("ระบบต้องใช้ PLC"); // verbatim requirement
    expect(first.getCell(4).value).toBe("Control/PLC"); // category (showCat)
    expect(first.getCell(5).value).toBe("Comply"); // status label
  });

  it("sets a Thai-capable font on data cells and colours the status cell", () => {
    const ws = matrixToWorkbook({ rows, project: "", showTr: false, showCat: false }).worksheets[0];
    const h = headerRowNumber(ws);
    const dataCell = ws.getRow(h + 1).getCell(3); // requirement
    expect(dataCell.font?.name).toBe("TH Sarabun New");
    // No category → status is column 4; it gets a coloured, bold font.
    const statusCell = ws.getRow(h + 2).getCell(4); // row 2 = notcomply
    expect(statusCell.value).toBe("Not Comply");
    expect(statusCell.font?.bold).toBe(true);
    expect(statusCell.font?.color?.argb).toMatch(/^FF[0-9A-F]{6}$/);
  });

  it("adds the translation column only when requested and present", () => {
    const withTr = [mkRow({ requirement: "x", translation: "y" })];
    const ws = matrixToWorkbook({ rows: withTr, project: "", showTr: true, showCat: false }).worksheets[0];
    const h = headerRowNumber(ws);
    expect(ws.getRow(h).getCell(4).value).toBe("English Translation");
    expect(ws.getRow(h + 1).getCell(4).value).toBe("y");
  });

  it("pre-fills the Verified By and Date columns", () => {
    const ws = matrixToWorkbook({
      rows,
      project: "",
      showTr: false,
      showCat: false,
      verifiedBy: "  J. Reviewer  ",
      date: "2026-08-03",
    }).worksheets[0];
    const h = headerRowNumber(ws);
    // With no translation/category: status=4, remarks=5, verified=6, date=7.
    expect(ws.getRow(h).getCell(6).value).toBe("Verified By");
    expect(ws.getRow(h).getCell(7).value).toBe("Date");
    const first = ws.getRow(h + 1);
    expect(first.getCell(6).value).toBe("J. Reviewer"); // trimmed
    expect(first.getCell(7).value).toBe("2026-08-03");
  });

  it("leaves Verified By blank when not provided, and Date defaults to today", () => {
    const ws = matrixToWorkbook({ rows, project: "", showTr: false, showCat: false }).worksheets[0];
    const h = headerRowNumber(ws);
    const first = ws.getRow(h + 1);
    expect(first.getCell(6).value === "" || first.getCell(6).value == null).toBe(true);
    expect(String(first.getCell(7).value)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("filename sanitizes the project and appends the date", () => {
    expect(matrixFilename("Pump / Station")).toMatch(/^Pump_Station_Compliance_Matrix_\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(matrixFilename("")).toMatch(/^TOR_Compliance_Matrix_/);
  });
});

describe("matrixToWorkbook — provenance columns", () => {
  const headerOf = (ws: any) => {
    for (let n = 1; n <= 10; n++) {
      const row = ws.getRow(n);
      if (row.getCell(1).value === "Item No.") {
        const out: string[] = [];
        row.eachCell((c: any) => out.push(String(c.value)));
        return out;
      }
    }
    return [];
  };

  it("adds Page and Source next to Reference when rows carry them", () => {
    const rows = [mkRow({ ref: "๓.๑", requirement: "x", page: 4, source: "tor.pdf" })];
    const ws = matrixToWorkbook({ rows, project: "P", showTr: false, showCat: false }).worksheets[0];
    expect(headerOf(ws).slice(0, 5)).toEqual([
      "Item No.",
      "Reference",
      "Page",
      "Source Document",
      "Requirement / Specification",
    ]);
  });

  it("omits both when no row has them, so nothing changes for existing matrices", () => {
    const rows = [mkRow({ ref: "๓.๑", requirement: "x" })];
    const ws = matrixToWorkbook({ rows, project: "P", showTr: false, showCat: false }).worksheets[0];
    const h = headerOf(ws);
    expect(h).not.toContain("Page");
    expect(h).not.toContain("Source Document");
    expect(h.slice(0, 3)).toEqual(["Item No.", "Reference", "Requirement / Specification"]);
  });

  it("writes the page as a number, so Excel can sort and filter by it", () => {
    const rows = [mkRow({ requirement: "x", page: 12 })];
    const ws = matrixToWorkbook({ rows, project: "P", showTr: false, showCat: false }).worksheets[0];
    let found: unknown = null;
    ws.eachRow((row: any) => {
      if (row.getCell(1).value === 1) found = row.getCell(3).value;
    });
    expect(found).toBe(12);
    expect(typeof found).toBe("number");
  });

  it("still colour-codes the status cell after the columns shift", () => {
    // statusCol is computed from which optional columns are present; adding two
    // more in front of Requirement is exactly the kind of change that breaks it.
    const rows = [mkRow({ requirement: "x", status: "notcomply", page: 2, source: "a.pdf" })];
    const ws = matrixToWorkbook({ rows, project: "P", showTr: false, showCat: false }).worksheets[0];
    const header = headerOf(ws);
    const statusIdx = header.indexOf("Compliance Status") + 1;
    let cell: any = null;
    ws.eachRow((row: any) => {
      if (row.getCell(1).value === 1) cell = row.getCell(statusIdx);
    });
    expect(String(cell.value)).toContain("Not Comply");
    expect(cell.font?.bold).toBe(true);
  });
});
