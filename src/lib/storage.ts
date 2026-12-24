import type { Row, LibItem, Status } from "./types";
import { mkRow, VALID_CATS } from "./constants";

// Persistence (F1). Autosaves the working matrix to localStorage (survives a
// refresh) and supports explicit Save/Load as a JSON file. Loaded rows are
// normalized and given fresh UUID ids, so a saved session never collides with
// the current one and a hand-edited/corrupt file can't inject bad state.

export const STORAGE_KEY = "nyarlathotep:matrix:v1";
export const SCHEMA_VERSION = 1;

const VALID_STATUS: Status[] = ["open", "comply", "partial", "notcomply", "na"];

export interface Snapshot {
  version: number;
  savedAt: string;
  project: string;
  verifiedBy: string;
  rows: Row[];
  lib: LibItem[];
  showTr: boolean;
  showCat: boolean;
}

/** Coerce an untrusted row-like object into a valid Row with a fresh id. */
export function normalizeRow(r: any): Row {
  const status: Status = VALID_STATUS.includes(r?.status) ? r.status : "open";
  const category = VALID_CATS.includes(r?.category)
    ? r.category
    : r?.category
      ? "Other"
      : "General";
  return mkRow({
    ref: String(r?.ref ?? ""),
    requirement: String(r?.requirement ?? ""),
    translation: String(r?.translation ?? ""),
    category,
    status,
    remarks: String(r?.remarks ?? ""),
    _warn: !!r?._warn,
    image:
      typeof r?.image === "string" && r.image.startsWith("data:")
        ? r.image
        : undefined,
    // Provenance. Listed explicitly because this function rebuilds a row field
    // by field rather than spreading — anything omitted here is silently lost
    // on the next save/load round trip.
    page:
      typeof r?.page === "number" && Number.isFinite(r.page) && r.page > 0
        ? Math.floor(r.page)
        : undefined,
    source:
      typeof r?.source === "string" && r.source.trim() ? r.source : undefined,
  });
}

export function normalizeRows(arr: any): Row[] {
  return Array.isArray(arr) ? arr.map(normalizeRow) : [];
}

function normalizeLib(arr: any): LibItem[] | null {
  if (!Array.isArray(arr)) return null;
  const out: LibItem[] = arr
    .filter((x) => x && typeof x.text === "string")
    .map((x) => ({
      id: typeof x.id === "string" ? x.id : crypto.randomUUID(),
      label: String(x.label ?? "Untitled"),
      status: VALID_STATUS.includes(x.status) ? x.status : "comply",
      text: String(x.text),
    }));
  return out.length ? out : null;
}

// ----- localStorage autosave -----

export function readLocal(): Partial<Snapshot> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o || typeof o !== "object" || !Array.isArray(o.rows)) return null;
    return {
      project: typeof o.project === "string" ? o.project : "",
      verifiedBy: typeof o.verifiedBy === "string" ? o.verifiedBy : "",
      rows: normalizeRows(o.rows),
      lib: normalizeLib(o.lib) ?? undefined,
      showTr: !!o.showTr,
      showCat: o.showCat !== false, // default on
    };
  } catch {
    return null;
  }
}

/** What the browser has saved: everything, everything but the figures, or nothing. */
export type Saved = "all" | "no-figures" | "nothing";

export function writeLocal(
  s: Omit<Snapshot, "version" | "savedAt" | "verifiedBy"> & { verifiedBy?: string },
): Saved {
  const snap: Snapshot = {
    version: SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    verifiedBy: "",
    ...s,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
    return "all";
  } catch {
    // Most likely the quota — snipped figures (base64) are large. Retry
    // WITHOUT the images so text/edits still persist (figures live on in the
    // session, in Save .json, and in the export). The caller says so: after a
    // refresh they are gone.
  }
  try {
    const lite: Snapshot = {
      ...snap,
      rows: snap.rows.map((r) => (r.image ? { ...r, image: undefined } : r)),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lite));
    return "no-figures";
  } catch {
    return "nothing"; // storage disabled, or full
  }
}

const TAB_KEY = "nyarlathotep:tab";

/**
 * Two tabs share one autosave, and each used to write over the other. The tab
 * that was opened last owns it; `onLost` runs in the others, which then stop
 * saving and say so. Returns the clean-up.
 */
export function claimAutosave(onLost: () => void): () => void {
  const me = crypto.randomUUID();
  const onStorage = (e: StorageEvent) => {
    if (e.key === TAB_KEY && e.newValue && e.newValue !== me) onLost();
  };
  window.addEventListener("storage", onStorage); // fires in the OTHER tabs only
  try {
    localStorage.setItem(TAB_KEY, me);
  } catch {
    /* storage disabled → nothing to share */
  }
  return () => window.removeEventListener("storage", onStorage);
}

export function clearLocal(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

// ----- explicit Save / Load as a JSON file -----

export function matrixToJson(
  project: string,
  rows: Row[],
  lib: LibItem[],
  verifiedBy = "",
): string {
  return JSON.stringify(
    { version: SCHEMA_VERSION, savedAt: new Date().toISOString(), project, verifiedBy, rows, lib },
    null,
    2,
  );
}

export function matrixFromJson(text: string): {
  project: string;
  verifiedBy: string;
  rows: Row[];
  lib: LibItem[] | null;
} {
  let o: any;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (!o || typeof o !== "object" || !Array.isArray(o.rows))
    throw new Error("This doesn't look like a saved matrix (no “rows” array).");
  return {
    project: typeof o.project === "string" ? o.project : "",
    verifiedBy: typeof o.verifiedBy === "string" ? o.verifiedBy : "",
    rows: normalizeRows(o.rows),
    lib: normalizeLib(o.lib),
  };
}

/**
 * The answer library after a file was loaded: yours, plus the answers of the
 * file that you do not have. The file used to replace it, and Undo does not cover
 * the library, so the answers you wrote yourself were gone.
 */
export function mergeLib(mine: LibItem[], fromFile: LibItem[] | null): LibItem[] {
  const key = (x: LibItem) => `${x.label}\n${x.text}`;
  const have = new Set(mine.map(key));
  // A new id: the ids of two libraries can be the same.
  const added = (fromFile ?? [])
    .filter((x) => !have.has(key(x)))
    .map((x) => ({ ...x, id: crypto.randomUUID() }));
  return [...mine, ...added];
}
