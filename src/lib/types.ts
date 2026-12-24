/** "open": nobody has checked this row yet. Every new row starts there. */
export type Status = "open" | "comply" | "partial" | "notcomply" | "na";

export type PdfType = "digital" | "scanned";

export interface Row {
  id: string;
  ref: string;
  requirement: string;
  translation: string;
  category: string;
  status: Status;
  remarks: string;
  _warn: boolean;
  /** Optional cropped figure (JPEG data URL) snipped from the source PDF. */
  image?: string;
  /**
   * 1-based page of the source PDF this requirement came from.
   *
   * Undefined when it cannot be known rather than guessed: the AI-structuring
   * paths return rows from the model, which is not told page positions. Kept
   * separate from `ref` because they answer different questions — `ref` is the
   * document's own clause number, the thing you cite in correspondence, while
   * this is where to look it up.
   */
  page?: number;
  /**
   * Source PDF filename. Per-row rather than document-level so several TORs can
   * be reviewed in one matrix and each requirement still says where it came from.
   */
  source?: string;
}

export interface LibItem {
  id: string;
  label: string;
  status: Status;
  text: string;
}

/** Raw shape returned by an AI engine before validation/mapping. */
export interface ExtractedItem {
  ref?: string;
  requirement?: string;
  translation?: string;
  category?: string;
}

/** What an AI engine found. `cut`: it stopped too early, so requirements are missing. */
export interface Extraction {
  items: ExtractedItem[];
  cut: boolean;
}

/**
 * Progress of an engine that sends one request for each page. `waitMs` is set
 * when nothing happens because the service asked to wait.
 */
export type PageProgress = (page: number, total: number, waitMs?: number) => void;

/** OCR progress callback: (currentPage, totalPages, percentWithinPage?). */
export type OcrProgress = (
  page: number | null,
  total: number | null,
  pct?: number,
) => void;
