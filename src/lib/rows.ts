import type { Row, Status } from "./types";

// Pure array operations for the matrix rows. The UI calls these by row `id`
// (never by on-screen index) so they stay correct even when the table shows a
// filtered subset. All return a new array and never mutate the input.

export function indexOfId(rows: Row[], id: Row["id"]): number {
  return rows.findIndex((r) => r.id === id);
}

/** Insert `newRow` immediately after the row with `afterId` (append if not found). */
export function insertAfterId(rows: Row[], afterId: Row["id"], newRow: Row): Row[] {
  const i = indexOfId(rows, afterId);
  if (i < 0) return [...rows, newRow];
  return [...rows.slice(0, i + 1), newRow, ...rows.slice(i + 1)];
}

/** Move row `fromId` to occupy the position of `toId`. No-op if either is missing or equal. */
export function reorderByIds(
  rows: Row[],
  fromId: Row["id"],
  toId: Row["id"],
): Row[] {
  const from = indexOfId(rows, fromId);
  const to = indexOfId(rows, toId);
  if (from < 0 || to < 0 || from === to) return rows;
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Move a row one step up (-1) or down (+1). No-op at the edges. */
export function moveByOffset(rows: Row[], id: Row["id"], dir: -1 | 1): Row[] {
  const i = indexOfId(rows, id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return rows;
  const next = [...rows];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/**
 * Put a standard answer into the EMPTY remarks of every row with this status.
 * A remark that someone wrote is work, and it stays: `kept` counts those.
 */
export function fillEmptyRemarks(
  rows: Row[],
  status: Status,
  text: string,
): { rows: Row[]; filled: number; kept: number } {
  let filled = 0;
  let kept = 0;
  const next = rows.map((r) => {
    if (r.status !== status) return r;
    if (r.remarks.trim()) {
      kept++;
      return r;
    }
    filled++;
    return { ...r, remarks: text };
  });
  return { rows: filled ? next : rows, filled, kept };
}

/** "CL-012" and "FIG-4": numbers that the app made, for a line without one and for a figure. */
const AUTO_REF = /^(?:CL|FIG)-(\d+)$/;
export const isAutoRef = (ref: string): boolean => AUTO_REF.test(ref);

/** The next free number. The row count is not enough: after a delete, one came twice. */
export function nextAutoRef(rows: Row[], kind: "CL" | "FIG" = "CL"): string {
  const used = rows.map((r) => Number(AUTO_REF.exec(r.ref)?.[1] ?? 0));
  const n = Math.max(rows.length, ...used) + 1;
  return kind === "CL" ? `CL-${String(n).padStart(3, "0")}` : `FIG-${n}`;
}

/**
 * Make one row out of several: a sentence that went over two pages, or a table
 * cell with several lines. The texts stay as they are, one after the other with a
 * space between them, as the extraction joins wrapped lines too (tables.ts).
 */
export function joinRows(rows: Row[], ids: Set<Row["id"]>): Row[] {
  const parts = rows.filter((r) => ids.has(r.id));
  if (parts.length < 2) return rows;
  const text = (f: "requirement" | "translation" | "remarks", between: string) =>
    parts.map((r) => r[f].trim()).filter(Boolean).join(between);
  const joined: Row = {
    ...parts[0],
    requirement: text("requirement", " "),
    translation: text("translation", " "),
    remarks: text("remarks", "\n"),
    image: parts.find((r) => r.image)?.image,
    _warn: parts.some((r) => r._warn),
  };
  return rows.flatMap((r) => (r.id === joined.id ? [joined] : ids.has(r.id) ? [] : [r]));
}
