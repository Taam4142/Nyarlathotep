import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  normalizeRow,
  normalizeRows,
  matrixToJson,
  matrixFromJson,
  readLocal,
  writeLocal,
  clearLocal,
  STORAGE_KEY,
  mergeLib,
} from "./storage";
import { mkRow } from "./constants";

describe("normalizeRow", () => {
  it("keeps valid fields and assigns a fresh string id", () => {
    const r = normalizeRow({
      ref: "3.2",
      requirement: "must comply",
      category: "Control/PLC",
      status: "partial",
      remarks: "note",
    });
    expect(r).toMatchObject({
      ref: "3.2",
      requirement: "must comply",
      category: "Control/PLC",
      status: "partial",
      remarks: "note",
    });
    expect(typeof r.id).toBe("string");
    expect(r.id.length).toBeGreaterThan(0);
  });

  it("coerces an invalid status/category and stringifies fields", () => {
    const r = normalizeRow({ ref: 5, requirement: null, category: "Nonsense", status: "bogus" });
    expect(r.status).toBe("open"); // never a claim that nobody made
    expect(r.category).toBe("Other");
    expect(r.ref).toBe("5");
    expect(r.requirement).toBe("");
  });

  it("gives fresh, unique ids to each imported row", () => {
    const rows = normalizeRows([{ requirement: "a" }, { requirement: "b" }]);
    expect(rows).toHaveLength(2);
    expect(rows[0].id).not.toBe(rows[1].id);
  });

  it("normalizeRows returns [] for non-arrays", () => {
    expect(normalizeRows(null)).toEqual([]);
    expect(normalizeRows("nope")).toEqual([]);
  });
});

describe("matrixToJson / matrixFromJson", () => {
  it("round-trips project and row content (ids are regenerated)", () => {
    const rows = [mkRow({ ref: "1", requirement: "x", status: "notcomply" })];
    const parsed = matrixFromJson(matrixToJson("Site A", rows, []));
    expect(parsed.project).toBe("Site A");
    expect(parsed.rows[0]).toMatchObject({ ref: "1", requirement: "x", status: "notcomply" });
  });

  it("throws on non-JSON and on a file without rows", () => {
    expect(() => matrixFromJson("not json")).toThrow();
    expect(() => matrixFromJson('{"project":"x"}')).toThrow();
  });
});

describe("localStorage autosave", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  it("writes and reads back the working state", () => {
    const rows = [mkRow({ ref: "1", requirement: "hi" })];
    writeLocal({ project: "P", rows, lib: [], showTr: true, showCat: false });
    const back = readLocal();
    expect(back?.project).toBe("P");
    expect(back?.rows?.[0]).toMatchObject({ ref: "1", requirement: "hi" });
    expect(back?.showTr).toBe(true);
    expect(back?.showCat).toBe(false);
  });

  it("says what it could save when the storage is full", () => {
    const save = () =>
      writeLocal({
        project: "P",
        rows: [mkRow({ requirement: "hi", image: "data:" + "x".repeat(5000) })],
        lib: [],
        showTr: false,
        showCat: true,
      });
    const setItem = localStorage.setItem;
    const limit = (max: number) =>
      (localStorage.setItem = (k, v) => {
        if (v.length > max) throw new DOMException("full", "QuotaExceededError");
        setItem(k, v);
      });
    expect(save()).toBe("all");
    limit(3000);
    expect(save()).toBe("no-figures");
    expect(readLocal()?.rows?.[0]).toMatchObject({ requirement: "hi", image: undefined });
    limit(0);
    expect(save()).toBe("nothing");
  });

  it("returns null when nothing is stored, and clearLocal wipes it", () => {
    expect(readLocal()).toBeNull();
    writeLocal({ project: "P", rows: [mkRow({})], lib: [], showTr: false, showCat: true });
    expect(readLocal()).not.toBeNull();
    clearLocal();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("normalizeRow — provenance survives a save/load round trip", () => {
  it("keeps page and source", () => {
    // normalizeRow rebuilds a row field by field rather than spreading, so
    // anything not listed there is silently lost on reload.
    const r = normalizeRow({ requirement: "x", page: 12, source: "tor.pdf" });
    expect(r.page).toBe(12);
    expect(r.source).toBe("tor.pdf");
  });

  it("rejects a nonsense page rather than storing it", () => {
    expect(normalizeRow({ page: 0 }).page).toBeUndefined();
    expect(normalizeRow({ page: -3 }).page).toBeUndefined();
    expect(normalizeRow({ page: "twelve" }).page).toBeUndefined();
    expect(normalizeRow({ page: 4.7 }).page).toBe(4);
  });

  it("treats a blank source as absent", () => {
    expect(normalizeRow({ source: "   " }).source).toBeUndefined();
    expect(normalizeRow({}).source).toBeUndefined();
  });
});

describe("mergeLib", () => {
  const item = (id: string, label: string) => ({ id, label, status: "comply" as const, text: `text of ${label}` });

  it("keeps your answers and adds the ones you do not have", () => {
    const out = mergeLib([item("1", "mine"), item("2", "both")], [item("1", "new"), item("9", "both")]);
    expect(out.map((x) => x.label)).toEqual(["mine", "both", "new"]);
    expect(new Set(out.map((x) => x.id)).size).toBe(3);
  });

  it("changes nothing for a file without a library", () => {
    expect(mergeLib([item("1", "mine")], null)).toHaveLength(1);
  });
});
