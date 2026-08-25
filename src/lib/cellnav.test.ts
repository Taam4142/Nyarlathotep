// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { columnClassOf, nextCellTarget, isRowNavEvent } from "./cellnav";

/** A stand-in for the matrix table: three rows, the columns that hold controls. */
function buildTable(): HTMLTableElement {
  document.body.innerHTML = `
    <table><tbody>
      <tr>
        <td class="c-no"><span>1</span></td>
        <td class="c-ref"><input class="ref-in" value="๓.๑" /></td>
        <td class="c-page"><div>1</div></td>
        <td class="c-sts"><select><option>a</option></select></td>
        <td class="c-rem"><textarea></textarea></td>
      </tr>
      <tr>
        <td class="c-no"><span>2</span></td>
        <td class="c-ref"><input class="ref-in" value="๓.๒" /></td>
        <td class="c-page"><div>2</div></td>
        <td class="c-sts"><select><option>b</option></select></td>
        <td class="c-rem"><textarea></textarea></td>
      </tr>
      <tr>
        <td class="c-no"><span>3</span></td>
        <td class="c-ref"><input class="ref-in" value="๓.๓" /></td>
        <td class="c-page"><div>3</div></td>
        <td class="c-sts"><select><option>c</option></select></td>
        <td class="c-rem"><textarea></textarea></td>
      </tr>
    </tbody></table>`;
  return document.querySelector("table")!;
}

const rowN = (n: number) => document.querySelectorAll("tbody tr")[n];
const cellIn = (n: number, col: string) =>
  rowN(n).querySelector(`td.${col} input, td.${col} select, td.${col} textarea`)!;

beforeEach(buildTable);

describe("columnClassOf", () => {
  it("picks the c-* class off a cell", () => {
    expect(columnClassOf(rowN(0).querySelector("td.c-sts"))).toBe("c-sts");
  });

  it("ignores classes that are not column names", () => {
    const td = rowN(0).querySelector("td.c-ref")!;
    td.classList.add("sel-row", "bulk-row");
    expect(columnClassOf(td)).toBe("c-ref");
  });

  it("returns null for nothing", () => {
    expect(columnClassOf(null)).toBeNull();
  });
});

describe("nextCellTarget", () => {
  it("moves down to the SAME column, not the next cell along", () => {
    // The point of the feature: status → status, so the reviewer keeps their
    // place in the loop instead of landing in remarks.
    const from = cellIn(0, "c-sts");
    expect(nextCellTarget(from, 1)).toBe(cellIn(1, "c-sts"));
  });

  it("moves up as well", () => {
    expect(nextCellTarget(cellIn(2, "c-rem"), -1)).toBe(cellIn(1, "c-rem"));
  });

  it("stays put at the ends rather than wrapping around", () => {
    // Wrapping would silently throw the reviewer to the other end of a
    // 500-row matrix and lose their place.
    expect(nextCellTarget(cellIn(0, "c-sts"), -1)).toBeNull();
    expect(nextCellTarget(cellIn(2, "c-sts"), 1)).toBeNull();
  });

  it("works from a text input and a textarea, not just a select", () => {
    expect(nextCellTarget(cellIn(0, "c-ref"), 1)).toBe(cellIn(1, "c-ref"));
    expect(nextCellTarget(cellIn(0, "c-rem"), 1)).toBe(cellIn(1, "c-rem"));
  });

  it("returns null when the column holds nothing focusable", () => {
    // c-page is a read-only record, so there is nowhere to land.
    const pageDiv = rowN(0).querySelector("td.c-page div")!;
    expect(nextCellTarget(pageDiv, 1)).toBeNull();
  });

  it("returns null outside the table", () => {
    expect(nextCellTarget(document.body, 1)).toBeNull();
    expect(nextCellTarget(null, 1)).toBeNull();
  });

  it("skips a non-row sibling instead of stopping dead", () => {
    const spacer = document.createElement("div");
    rowN(0).after(spacer);
    expect(nextCellTarget(cellIn(0, "c-sts"), 1)).toBe(cellIn(1, "c-sts"));
  });
});

describe("isRowNavEvent", () => {
  const ev = (o: Partial<Record<string, unknown>> = {}) => ({
    key: "ArrowDown", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...o,
  }) as any;

  it("recognises Alt with an arrow", () => {
    expect(isRowNavEvent(ev())).toBe(1);
    expect(isRowNavEvent(ev({ key: "ArrowUp" }))).toBe(-1);
  });

  it("ignores a bare arrow, so the caret and select still work", () => {
    // This is why the binding is Alt: the fields are real inputs and selects.
    expect(isRowNavEvent(ev({ altKey: false }))).toBeNull();
  });

  it("leaves other modifier combinations alone", () => {
    // Ctrl/Meta is undo/redo; Ctrl+Alt+Arrow is a workspace switch on some
    // desktops and should not be swallowed here.
    expect(isRowNavEvent(ev({ ctrlKey: true }))).toBeNull();
    expect(isRowNavEvent(ev({ metaKey: true }))).toBeNull();
    expect(isRowNavEvent(ev({ shiftKey: true }))).toBeNull();
  });

  it("ignores non-arrow keys", () => {
    expect(isRowNavEvent(ev({ key: "a" }))).toBeNull();
    expect(isRowNavEvent(ev({ key: "ArrowLeft" }))).toBeNull();
  });
});
