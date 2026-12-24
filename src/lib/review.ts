import type { Row } from "./types";

// Pure helpers for the review-speed tools (F5): text search across a row, and
// near-duplicate detection by normalized requirement text. Kept UI-free and
// unit-tested, per the "pure, testable core" rule.

/**
 * "ำ" is stored as one character or as two ("ํ" + "า"), with a tone mark between
 * them. They look the same, so for a search they are the same.
 */
export const sameThai = (s: string): string =>
  s.toLowerCase().replace(/\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, "$1\u0E33");

/** Case-insensitive substring match over a row's ref / requirement / translation / remarks. */
export function matchesQuery(row: Row, query: string): boolean {
  const q = sameThai(query.trim());
  if (!q) return true;
  return [row.ref, row.requirement, row.translation, row.remarks].some((t) =>
    sameThai(t || "").includes(q),
  );
}

/** Normalize requirement text for duplicate grouping (collapse whitespace, lowercase). */
export function normalizeReq(s: string): string {
  return (s || "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Ids of rows whose requirement text is identical (after normalization) to at
 * least one other row's. Blank requirements are ignored (a batch of empty rows
 * isn't a "duplicate" worth flagging).
 */
export function findDuplicateIds(rows: Row[]): Set<string> {
  const groups = new Map<string, string[]>();
  for (const r of rows) {
    const key = normalizeReq(r.requirement);
    if (!key) continue;
    const arr = groups.get(key);
    if (arr) arr.push(r.id);
    else groups.set(key, [r.id]);
  }
  const dup = new Set<string>();
  for (const ids of groups.values()) {
    if (ids.length > 1) ids.forEach((id) => dup.add(id));
  }
  return dup;
}
