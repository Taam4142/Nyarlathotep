import { describe, it, expect } from "vitest";
import {
  insertAfterId,
  reorderByIds,
  moveByOffset,
  indexOfId,
  fillEmptyRemarks,
  isAutoRef,
  nextAutoRef,
  joinRows,
} from "./rows";
import type { Row } from "./types";

const mk = (id: string): Row => ({
  id,
  ref: "",
  requirement: "",
  translation: "",
  category: "General",
  status: "comply",
  remarks: "",
  _warn: false,
});

describe("row ops", () => {
  const rows = [mk("a"), mk("b"), mk("c")];
  const ids = (rs: Row[]) => rs.map((r) => r.id);

  it("indexOfId finds by id", () => {
    expect(indexOfId(rows, "b")).toBe(1);
    expect(indexOfId(rows, "z")).toBe(-1);
  });

  it("insertAfterId inserts after the matching id", () => {
    expect(ids(insertAfterId(rows, "b", mk("x")))).toEqual(["a", "b", "x", "c"]);
    expect(ids(insertAfterId(rows, "a", mk("x")))).toEqual(["a", "x", "b", "c"]);
  });

  it("insertAfterId appends when the id is not found", () => {
    expect(ids(insertAfterId(rows, "z", mk("x")))).toEqual(["a", "b", "c", "x"]);
  });

  it("reorderByIds moves a row to another's position", () => {
    expect(ids(reorderByIds(rows, "a", "c"))).toEqual(["b", "c", "a"]);
    expect(ids(reorderByIds(rows, "c", "a"))).toEqual(["c", "a", "b"]);
  });

  it("reorderByIds is a no-op for equal or missing ids (same reference)", () => {
    expect(reorderByIds(rows, "a", "a")).toBe(rows);
    expect(reorderByIds(rows, "a", "z")).toBe(rows);
  });

  it("moveByOffset moves up/down and clamps at the edges", () => {
    expect(ids(moveByOffset(rows, "b", -1))).toEqual(["b", "a", "c"]);
    expect(ids(moveByOffset(rows, "b", 1))).toEqual(["a", "c", "b"]);
    expect(moveByOffset(rows, "a", -1)).toBe(rows); // already top
    expect(moveByOffset(rows, "c", 1)).toBe(rows); // already bottom
  });

  it("never mutates the input array", () => {
    const before = ids(rows);
    insertAfterId(rows, "b", mk("x"));
    reorderByIds(rows, "a", "c");
    moveByOffset(rows, "b", 1);
    expect(ids(rows)).toEqual(before);
  });
});

describe("fillEmptyRemarks", () => {
  it("fills only empty remarks of that status", () => {
    const rows: Row[] = [
      mk("a"),
      { ...mk("b"), remarks: "own words" },
      { ...mk("c"), status: "partial" },
    ];
    const out = fillEmptyRemarks(rows, "comply", "Comply.");
    expect(out.rows.map((r) => r.remarks)).toEqual(["Comply.", "own words", ""]);
    expect([out.filled, out.kept]).toEqual([1, 1]);
  });

  it("returns the same array when there is nothing to fill", () => {
    const rows: Row[] = [{ ...mk("a"), remarks: "x" }];
    expect(fillEmptyRemarks(rows, "comply", "y").rows).toBe(rows);
  });
});

describe("nextAutoRef", () => {
  const withRefs = (...refs: string[]): Row[] => refs.map((ref, i) => ({ ...mk(String(i)), ref }));

  it("never gives a number that is in use", () => {
    expect(nextAutoRef([])).toBe("CL-001");
    expect(nextAutoRef(withRefs("CL-002", "CL-003"))).toBe("CL-004"); // CL-001 was deleted
    expect(nextAutoRef(withRefs("3.1", "3.2", "3.3"))).toBe("CL-004");
    expect(nextAutoRef(withRefs("3.1", "FIG-3"), "FIG")).toBe("FIG-4");
  });

  it("knows its own numbers from those of the document", () => {
    expect(["CL-001", "FIG-4", "3.1", "๓.๑", "ข้อ 4", "CL-A"].map(isAutoRef)).toEqual([
      true, true, false, false, false, false,
    ]);
  });
});

describe("joinRows", () => {
  const rows: Row[] = [
    { ...mk("a"), ref: "1.6", requirement: "เก็บข้อมูลได้ไม่น้อยกว่า", remarks: "x" },
    { ...mk("b"), ref: "CL-002", requirement: "90 วัน", remarks: "y" },
    mk("c"),
  ];

  it("puts the texts together under the first reference", () => {
    const out = joinRows(rows, new Set(["a", "b"]));
    expect(out.map((r) => r.id)).toEqual(["a", "c"]);
    expect(out[0]).toMatchObject({ ref: "1.6", requirement: "เก็บข้อมูลได้ไม่น้อยกว่า 90 วัน", remarks: "x\ny" });
  });

  it("does nothing with fewer than two rows", () => {
    expect(joinRows(rows, new Set(["a"]))).toBe(rows);
  });
});
