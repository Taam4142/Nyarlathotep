// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, within, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import App from "./App";
import { MEDIA_COMPACT, MEDIA_COARSE_POINTER } from "./lib/breakpoints";
import { STORAGE_KEY } from "./lib/storage";

// Minimal smoke coverage for App.tsx — the one large, untested UI surface
// (everything in src/lib/* has its own pure-function unit tests already).
// Not exhaustive: the goal is to catch "the app doesn't render" / "a core
// action silently breaks" regressions automatically, so future changes
// (accessibility or otherwise) don't rely solely on manual browser
// verification. Several assertions query by the aria-label/accessible-name
// added in the accessibility P1 pass, so this doubles as a regression check
// for those labels too.

beforeEach(() => {
  localStorage.clear();
});

// Vitest doesn't inject Jest-style globals (`test.globals` is off, on
// purpose, so the existing src/lib/* tests keep their explicit imports) —
// RTL's auto-cleanup relies on detecting a global `afterEach`, which isn't
// present here, so without this each test's render() would accumulate in
// jsdom's shared document instead of unmounting between tests.
afterEach(cleanup);

// addRow() in App.tsx has its own setTimeout(..., 60) that auto-focuses the
// new row's textarea (a real, harmless UX nicety — not test-relevant). Under
// system load that deferred focus can land *after* a subsequent user.type()
// has already started, occasionally stealing keystrokes mid-sequence and
// producing flaky failures. Clicking "+ Row" through this helper waits past
// that window before the test does anything else, so every test's typing
// always lands in the field it explicitly targeted.
async function addRow(user: ReturnType<typeof userEvent.setup>) {
  // Uses the always-visible "+ Add Row" beneath the table rather than the
  // top-bar "+ Row", which moved into the overflow menu (RESPONSIVE_PLAN R1).
  // Both call the same addRow() handler; this one keeps these tests focused on
  // what they are actually about (editing, bulk-set, undo, search) instead of
  // coupling every one of them to the menu's open/close behaviour. The menu
  // itself is covered by its own test below.
  await user.click(screen.getByRole("button", { name: "+ Add Row" }));
  await new Promise((r) => setTimeout(r, 150)); // >2x the app's own 60ms, for headroom under load
}

describe("App smoke tests", () => {
  it("renders the empty state with the top-bar controls labeled", () => {
    render(<App />);
    expect(screen.getByText(/No requirements loaded/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Project name")).toBeInTheDocument();
    expect(screen.getByLabelText("Verified by")).toBeInTheDocument();
    expect(screen.getByLabelText("Extraction engine")).toBeInTheDocument();
  });

  it("adds a row via + Row, with its fields labeled", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    expect(await screen.findByLabelText("Reference")).toBeInTheDocument();
    expect(screen.getByLabelText("Requirement text, verbatim")).toBeInTheDocument();
    expect(screen.getByLabelText("Compliance status")).toBeInTheDocument();
  });

  it("editing the requirement textarea updates the row", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    const reqBox = await screen.findByLabelText("Requirement text, verbatim");
    await user.type(reqBox, "PLC shall be Siemens");
    expect(reqBox).toHaveValue("PLC shall be Siemens");
  });

  it("bulk status-set changes the selected row's status", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    await user.click(await screen.findByLabelText("Select row for bulk actions"));
    await user.click(await screen.findByRole("button", { name: "✗ Not Comply" }));
    expect(screen.getByLabelText("Compliance status")).toHaveValue("notcomply");
  });

  it("undo reverts the last change", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    const remarksBox = await screen.findByLabelText("Remarks");
    await user.type(remarksBox, "x");
    expect(remarksBox).toHaveValue("x");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(remarksBox).toHaveValue("");
  });

  it("search filters rows by text", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    const reqBox = await screen.findByLabelText("Requirement text, verbatim");
    await user.type(reqBox, "IP54 enclosure");
    // Add a second, non-matching row before searching.
    await addRow(user);
    await user.type(await screen.findByLabelText("Search rows"), "IP54");
    expect(await screen.findByText(/1 match/)).toBeInTheDocument();
  });

  it("the top-bar overflow menu opens, acts, and closes", async () => {
    // R1 moved the secondary actions here because the inline row needed 1505px
    // and was being clipped inside an overflow:hidden container — at 1280px
    // "Load .json" and "New" were unreachable entirely.
    const user = userEvent.setup();
    render(<App />);

    const trigger = screen.getByRole("button", { name: "More actions" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu", { name: "More actions" });

    // The actions that were previously clipped away must all be reachable.
    for (const name of [/\+ Row/, /Snip a figure/, /Save \.json/, /Load \.json/, /New \/ clear matrix/]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }

    // An item actually performs its action, and the menu closes afterwards.
    await user.click(within(menu).getByRole("menuitem", { name: /\+ Row/ }));
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getAllByLabelText("Requirement text, verbatim").length).toBe(1);
  });

  it("the overflow menu closes on Escape", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("the sidebar drawer opens, traps focus, and closes on Escape (compact widths)", async () => {
    // jsdom has no matchMedia, so useMediaQuery falls back to "desktop" and the
    // drawer semantics never engage. Stub it to report compact so this path is
    // covered at all — without this the drawer would be verified only in a real
    // browser, and nothing would catch a regression in CI.
    const original = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === MEDIA_COMPACT,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    });

    try {
      const user = userEvent.setup();
      render(<App />);

      const toggle = screen.getByRole("button", { name: "Open setup panel" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      // Closed: the sidebar exists but is not a dialog the user is inside.
      expect(screen.queryByRole("dialog", { name: "Setup panel" })).toBeInTheDocument();

      await user.click(toggle);
      expect(screen.getByRole("button", { name: "Close setup panel" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );

      // Focus must land on a VISIBLE control inside the drawer. The first
      // focusable descendant is a display:none file input; focusing that
      // silently does nothing and strands focus outside the dialog.
      const drawer = screen.getByRole("dialog", { name: "Setup panel" });
      expect(drawer.contains(document.activeElement)).toBe(true);

      await user.keyboard("{Escape}");
      expect(screen.getByRole("button", { name: "Open setup panel" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    } finally {
      window.matchMedia = original;
    }
  });

  it("relocated controls are MOVED between top bar and drawer, never duplicated", async () => {
    // RESPONSIVE_PLAN risk V2: the failure mode for responsive work is two
    // renderings of the same control drifting apart — a fix applied to one and
    // not the other. R2.5 moves the session fields, engine picker and column
    // toggles into the drawer at phone width instead of duplicating them, and
    // this pins that property so a later refactor cannot quietly reintroduce a
    // second copy.
    const original = window.matchMedia;
    const stub = (phone: boolean) => (query: string): MediaQueryList => ({
      matches: phone ? true : query === MEDIA_COMPACT,
      media: query,
      addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {},
      onchange: null, dispatchEvent: () => false,
    });

    try {
      // Desktop: exactly one of each, and they live in the top bar.
      window.matchMedia = (query) => ({
        matches: false, media: query,
        addEventListener() {}, removeEventListener() {},
        addListener() {}, removeListener() {},
        onchange: null, dispatchEvent: () => false,
      });
      const desktop = render(<App />);
      expect(screen.getAllByLabelText("Project name")).toHaveLength(1);
      expect(screen.getAllByLabelText("Verified by")).toHaveLength(1);
      expect(screen.getAllByLabelText("Extraction engine")).toHaveLength(1);
      desktop.unmount();

      // Phone: still exactly one of each — moved, not copied.
      window.matchMedia = stub(true);
      render(<App />);
      expect(screen.getAllByLabelText("Project name")).toHaveLength(1);
      expect(screen.getAllByLabelText("Verified by")).toHaveLength(1);
      expect(screen.getAllByLabelText("Extraction engine")).toHaveLength(1);

      // And on a phone they must be inside the drawer, not the top bar.
      const drawer = screen.getByRole("dialog", { name: "Setup panel" });
      expect(drawer).toContainElement(screen.getByLabelText("Project name"));
      expect(drawer).toContainElement(screen.getByLabelText("Extraction engine"));
    } finally {
      window.matchMedia = original;
    }
  });

  it("table semantics survive the phone card layout", async () => {
    // R3 turns the table into cards with CSS (display:block), which strips a
    // table's IMPLICIT ARIA roles in the accessibility tree. They are restored
    // explicitly in the markup — this pins that, because the roles are
    // invisible in normal use and a later cleanup could easily remove them as
    // "redundant". They are only redundant while display is table-*.
    const user = userEvent.setup();
    render(<App />);
    // The table only exists once there is a row — the empty state renders a
    // placeholder instead, so asserting before this found nothing.
    await user.click(screen.getByRole("button", { name: "+ Add Row" }));
    const table = document.querySelector(".table-area table");
    expect(table).toHaveAttribute("role", "table");
    expect(document.querySelector(".table-area thead")).toHaveAttribute("role", "rowgroup");
    expect(document.querySelector(".table-area tbody")).toHaveAttribute("role", "rowgroup");
  });

  it("every row cell carries the data-label the card layout renders", async () => {
    // In card mode the column header row is hidden, and each cell shows its own
    // label from data-label via a ::before. A cell missing the attribute would
    // render an unlabelled value on a phone — invisible on desktop, so tested.
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "+ Add Row" }));

    const cells = [...document.querySelectorAll("tbody tr td")];
    expect(cells.length).toBeGreaterThan(4);
    const missing = cells.filter((td) => !td.getAttribute("data-label"));
    expect(missing.map((td) => td.className)).toEqual([]);
  });

  it("Snip is disabled with a stated reason on a coarse pointer, enabled otherwise", async () => {
    // RESPONSIVE_PLAN R5 / scope (a): Snip is a mouse drag-crop that cannot work
    // on touch. It is shown unavailable WITH A REASON rather than silently
    // broken or silently missing. Keyed on pointer, not width — the question is
    // whether the device can drag precisely, which a narrow desktop window can
    // and a wide tablet cannot.
    const original = window.matchMedia;
    const stub = (coarse: boolean) => (query: string): MediaQueryList => ({
      matches: query === MEDIA_COARSE_POINTER ? coarse : false,
      media: query,
      addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {},
      onchange: null, dispatchEvent: () => false,
    });

    try {
      // Coarse pointer: disabled, and the reason is visible, not just a title.
      window.matchMedia = stub(true);
      const user = userEvent.setup();
      const touch = render(<App />);
      await user.click(screen.getByRole("button", { name: "More actions" }));
      const snipTouch = screen.getByRole("menuitem", { name: /Snip a figure/ });
      expect(snipTouch).toBeDisabled();
      expect(snipTouch).toHaveTextContent(/needs a mouse/i);
      expect(snipTouch.title).toMatch(/needs a mouse/i);
      touch.unmount();

      // Fine pointer: no mouse note, and the title reverts to the real reason
      // it may still be unavailable (no PDF loaded yet).
      window.matchMedia = stub(false);
      render(<App />);
      await user.click(screen.getByRole("button", { name: "More actions" }));
      const snipMouse = screen.getByRole("menuitem", { name: /Snip a figure/ });
      expect(snipMouse).not.toHaveTextContent(/needs a mouse/i);
      expect(snipMouse.title).toMatch(/Load a PDF first/i);
    } finally {
      window.matchMedia = original;
    }
  });

  it("a library item fills empty remarks and never overwrites one", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    await addRow(user);
    for (const status of screen.getAllByLabelText("Compliance status"))
      await user.selectOptions(status, "comply");
    const [first, second] = screen.getAllByLabelText("Remarks");
    await user.type(first, "my own words");
    await user.click(document.querySelectorAll("td.c-no")[0]); // no row selected
    await user.click(screen.getByText("Comply — Standard"));
    expect(first).toHaveValue("my own words");
    expect(second).toHaveValue(
      "Comply. Refer to system design documentation and technical proposal.",
    );
    expect(screen.getByText(/1 row keeps its own remark/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(second).toHaveValue("");
  });

  it("clicking into any field selects its row for the library", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    await addRow(user);
    const [first, second] = screen.getAllByLabelText("Remarks");
    await user.click(second);
    expect(screen.getByText(/Row 2 is selected/)).toBeInTheDocument();
    await user.click(screen.getByText("Comply — Standard"));
    expect(first).toHaveValue("");
    expect(second).not.toHaveValue("");
    // A filter that hides the row takes the selection away too.
    await user.click(screen.getByRole("button", { name: "Partial" }));
    expect(screen.queryByText(/Row 2 is selected/)).not.toBeInTheDocument();
  });

  it("a new row is visible and has the cursor, also while a filter is on", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    await user.type(screen.getByLabelText("Requirement text, verbatim"), "TOR text");
    await user.selectOptions(screen.getByLabelText("Compliance status"), "notcomply");
    await user.click(screen.getByRole("button", { name: "Not Comply" }));

    await addRow(user);
    await user.keyboard("NEW");
    const texts = screen.getAllByLabelText<HTMLTextAreaElement>("Requirement text, verbatim");
    expect(texts.map((t) => t.value)).toEqual(["TOR text", "NEW"]);

    // "+" on a row keeps the filter and still shows the new row.
    await user.click(screen.getByRole("button", { name: "Not Comply" }));
    await user.click(screen.getByRole("button", { name: "Insert row below" }));
    expect(screen.getAllByLabelText("Requirement text, verbatim")).toHaveLength(2);
  });

  it("stops saving, and says so, when another tab opens the app", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: "nyarlathotep:tab", newValue: "the other tab" }),
      );
    });
    expect(screen.getByText(/open in another tab/)).toBeInTheDocument();
    localStorage.setItem(STORAGE_KEY, "saved by the other tab");
    await user.type(screen.getByLabelText("Remarks"), "x");
    await new Promise((r) => setTimeout(r, 600)); // longer than the autosave delay
    expect(localStorage.getItem(STORAGE_KEY)).toBe("saved by the other tab");
  });

  it("under a filter, rows keep their number and a changed row stays", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    await addRow(user);
    await user.selectOptions(screen.getAllByLabelText("Compliance status")[1], "partial");
    await user.click(screen.getByRole("button", { name: "Partial" }));
    const numbers = () => [...document.querySelectorAll(".no-num")].map((n) => n.textContent);
    expect(numbers()).toEqual(["2"]);

    await user.selectOptions(screen.getByLabelText("Compliance status"), "comply");
    expect(numbers()).toEqual(["2"]); // still here, although it is no longer "Partial"
    await user.click(screen.getByRole("button", { name: "Not Comply" }));
    expect(numbers()).toEqual([]);
  });

  it("joins and deletes ticked rows", async () => {
    const user = userEvent.setup();
    render(<App />);
    for (const text of ["not less than", "90 days", "third"]) {
      await addRow(user);
      await user.keyboard(text);
    }
    const tick = async (...rows: number[]) => {
      for (const n of rows)
        await user.click(screen.getAllByLabelText("Select row for bulk actions")[n]);
    };
    const texts = () =>
      screen.getAllByLabelText<HTMLTextAreaElement>("Requirement text, verbatim").map((t) => t.value);
    await tick(0, 1);
    await user.click(screen.getByRole("button", { name: "Join" }));
    expect(texts()).toEqual(["not less than 90 days", "third"]);
    await tick(1);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(texts()).toEqual(["not less than 90 days"]);
  });

  it("saves the last words when the tab is closed at once", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    await user.type(screen.getByLabelText("Remarks"), "last words");
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(STORAGE_KEY)).toContain("last words");
  });

  it("a window takes the focus, keeps it, and gives it back", async () => {
    const user = userEvent.setup();
    render(<App />);
    const opener = screen.getByRole("button", { name: /How to use/ });
    await user.click(opener);
    const dialog = screen.getByRole("dialog", { name: "How to use Nyarlathotep" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    const gotIt = within(dialog).getByRole("button", { name: "Got it" });
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(gotIt).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(opener).toHaveFocus();
  });

  it("the PDF box and the library work with the keyboard", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByLabelText<HTMLInputElement>("Choose a PDF file");
    let opened = 0;
    input.click = () => void opened++;
    screen.getByRole("button", { name: /Click or drag PDF/ }).focus();
    await user.keyboard("{Enter} ");
    expect(opened).toBe(2);
    expect(screen.getByRole("button", { name: /^Comply — Standard/ })).toBeInTheDocument();
  });

  it("says that nothing was found, and shows all rows again", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addRow(user);
    await user.type(screen.getByLabelText("Search rows"), "zzz");
    expect(screen.getByText("No row contains “zzz”")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all 1 row" }));
    expect(screen.getByLabelText("Remarks")).toBeInTheDocument();
  });

  it.each([
    ["a refused key", "API key not valid. Please pass a valid API key.", /create a new one at aistudio/],
    // Not the key's fault, so the key must not get the blame.
    ["another mistake", "Request contains an invalid argument.", /^Request contains an invalid argument\.$/],
  ])("the Gemini test names the real reason: %s", async (_, message, says) => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message } }), { status: 400 }));
    try {
      const user = userEvent.setup();
      render(<App />);
      await user.selectOptions(screen.getByLabelText("Extraction engine"), "gemini");
      await user.type(screen.getByLabelText("Gemini API key"), "made-up");
      await user.click(screen.getByRole("button", { name: /Test Connection/ }));
      expect(await screen.findByText(says)).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
