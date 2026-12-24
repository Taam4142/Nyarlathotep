// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import App from "./App";

// Choosing a PDF and extracting it. Only the PDF itself is replaced, because
// jsdom cannot run pdf.js: each test says what the text layer holds, and
// everything after that is the real app.
const pdf = vi.hoisted(() => ({
  type: "digital",
  text: "",
  /** While set, reading waits for it (and for the signal of a cancel). */
  hold: null as Promise<void> | null,
}));
vi.mock("./lib/pdf", async (original) => ({
  ...(await original<typeof import("./lib/pdf")>()),
  detectPDFType: async () => pdf.type,
  extractDigitalText: async (_file: File, _progress: unknown, signal?: AbortSignal) => {
    await pdf.hold;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return pdf.text;
  },
}));

type User = ReturnType<typeof userEvent.setup>;
const remarks = () => screen.getAllByLabelText<HTMLTextAreaElement>("Remarks");
const extractButton = () => screen.getByRole("button", { name: /Extract Requirements/ });

async function load(user: User, name = "tor.pdf") {
  const file = new File(["x"], name, { type: "application/pdf" });
  await user.upload(screen.getByLabelText("Choose a PDF file"), file);
  await waitFor(() => expect(extractButton()).toBeEnabled());
}
// The progress overlay, with its Cancel button, stays 400 ms after the rows.
const finished = () =>
  waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument(), {
    timeout: 3000,
  });

beforeEach(() => {
  localStorage.clear();
  pdf.type = "digital";
  pdf.hold = null;
  pdf.text = "1.1 ตู้ควบคุมต้องเป็นแบบติดผนัง\n1.2 สายไฟต้องได้มาตรฐาน มอก.";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("choosing a PDF and extracting it", () => {
  it("keeps the rows when a PDF is chosen or removed", async () => {
    const user = userEvent.setup();
    render(<App />);
    await load(user);
    await user.click(extractButton());
    await finished();
    await user.type(remarks()[0], "my work");

    await user.click(screen.getByRole("button", { name: "Remove this file" }));
    expect(remarks()[0]).toHaveValue("my work");
    await load(user, "tor-again.pdf");
    expect(remarks()[0]).toHaveValue("my work");
  });

  it("asks before Extract replaces work, and one Undo brings it back", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    await load(user);
    await user.click(extractButton());
    await finished();
    expect(confirm).not.toHaveBeenCalled(); // an empty matrix: nothing to lose
    await user.type(remarks()[0], "my work");

    await user.click(extractButton());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(remarks()[0]).toHaveValue("my work");

    confirm.mockReturnValue(true);
    await user.click(extractButton());
    await finished();
    expect(remarks()[0]).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(remarks()[0]).toHaveValue("my work");
  });

  it("says which pages of a digital PDF have no text, and offers OCR", async () => {
    pdf.text = "1.1 ตู้ควบคุมไฟฟ้า\n--- PAGE BREAK ---\n\n--- PAGE BREAK ---\n1.2 สายไฟและท่อร้อยสาย";
    const user = userEvent.setup();
    render(<App />);
    await load(user);
    await user.click(extractButton());
    await finished();
    expect(screen.getByText(/Page 2 has no text/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-run with Typhoon OCR" })).toBeInTheDocument();
  });

  it("keeps damaged Thai text with Browser OCR, which would read wrong numbers", async () => {
    pdf.text = "1.1 ตู้ควบคุม จานวน 2 ตู้ ตามข้อกาหนด\n1.2 สายไฟ จานวน 1 ชุด";
    const user = userEvent.setup();
    render(<App />);
    await user.selectOptions(screen.getByLabelText("Extraction engine"), "browser");
    await load(user);
    await user.click(extractButton());
    await finished();
    expect(remarks()).toHaveLength(2);
    expect(screen.getByText(/damaged in it, as in “จานวน”.*use Typhoon/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Re-run/ })).not.toBeInTheDocument();
  });

  it("starts every extracted row as Not checked", async () => {
    const user = userEvent.setup();
    render(<App />);
    await load(user);
    await user.click(extractButton());
    await finished();
    for (const status of screen.getAllByLabelText("Compliance status"))
      expect(status).toHaveValue("open");
  });

  it("a second file stops the reading of the first one", async () => {
    let goOn = () => {};
    pdf.hold = new Promise((r) => (goOn = r));
    const user = userEvent.setup();
    render(<App />);
    await load(user, "first.pdf");
    await user.click(extractButton()); // still reading …
    await user.click(screen.getByRole("button", { name: "Remove this file" }));
    await load(user, "second.pdf"); // … when the next file arrives
    goOn();
    await finished();
    expect(screen.getByText("second.pdf")).toBeInTheDocument();
    expect(screen.queryAllByLabelText("Remarks")).toHaveLength(0);
  });

  it("takes a PDF that is dropped beside the box", async () => {
    render(<App />);
    const files = [new File(["x"], "dropped.pdf", { type: "application/pdf" })];
    // fireEvent returns false when the page has taken the file from the browser.
    expect(fireEvent.drop(screen.getByRole("main"), { dataTransfer: { files, types: ["Files"] } })).toBe(false);
    expect(await screen.findByText("dropped.pdf")).toBeInTheDocument();
  });

  it("adds a second TOR below the first one, without a question", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    await load(user, "first.pdf");
    await user.click(extractButton());
    await finished();
    await user.click(screen.getByRole("button", { name: "Remove this file" }));
    pdf.text = "9.1 เครื่องสูบน้ำต้องเป็นแบบหอยโข่ง";
    await load(user, "second.pdf");
    await user.click(screen.getByRole("button", { name: /Add to the 2 rows/ }));
    await finished();
    expect(remarks()).toHaveLength(3);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole("columnheader", { name: "Source" })).toBeInTheDocument();
  });
});
