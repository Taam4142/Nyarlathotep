import { describe, it, expect, vi, afterEach } from "vitest";
import { extractOpenThaiText } from "./ocr";
// The proxy is a plain-JS Cloudflare Pages Function with no type declarations.
// It is exercised here at runtime with a mocked upstream, because the real
// iApp API is billed per page and needs a key that only exists on the deploy.
// The directive is deliberately scoped to this one import: the alternatives
// were loosening tsconfig for the whole project, or putting a .d.ts inside
// functions/, where Cloudflare Pages may try to treat it as a route.
// @ts-expect-error -- untyped JS Pages Function; exercised at runtime only.
import * as proxy from "../../functions/api/openthai.js";

describe("extractOpenThaiText", () => {
  it("reads the plain-text endpoint's array-of-pages shape", () => {
    // Shape quoted from iApp's docs: { text: ["..."], time, iapp: { page, char } }
    expect(extractOpenThaiText({ text: ["ด่วนที่สุด ที่ มท ๐๔๐๒.๖"], time: 0.6 })).toBe(
      "ด่วนที่สุด ที่ มท ๐๔๐๒.๖",
    );
  });

  it("joins several entries rather than keeping only the first", () => {
    // One page is sent per call, but if a response ever splits it, dropping
    // the rest would silently lose requirement text.
    expect(extractOpenThaiText({ text: ["๓.๑ หนึ่ง", "๓.๒ สอง"] })).toBe("๓.๑ หนึ่ง\n๓.๒ สอง");
  });

  it("tolerates a bare string and ignores non-strings", () => {
    expect(extractOpenThaiText({ text: "เดียว" })).toBe("เดียว");
    expect(extractOpenThaiText({ text: ["ก", null, 3, "ข"] })).toBe("ก\nข");
  });

  it("returns empty rather than throwing on an unexpected body", () => {
    expect(extractOpenThaiText({})).toBe("");
    expect(extractOpenThaiText(null)).toBe("");
  });
});

describe("functions/api/openthai.js (proxy)", () => {
  const ORIGIN = "https://nyarlathotep-a6o.pages.dev";
  const env = { IAPP_API_KEY: "test-key" };
  const req = (body: unknown) =>
    new Request(`${ORIGIN}/api/openthai`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify(body),
    });

  afterEach(() => vi.unstubAllGlobals());

  it("turns the base64 page back into a multipart file and sends the key as `apikey`", async () => {
    let seen: { url?: string; headers?: Headers; file?: File | null } = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const form = init.body as FormData;
        seen = { url, headers: new Headers(init.headers), file: form.get("file") as File | null };
        return new Response(JSON.stringify({ text: ["หน้า"] }), {
          status: 200,
          headers: { "iapp-input-pages": "1" },
        });
      }),
    );
    // "PNG" bytes: 0x89 0x50 0x4E 0x47 — checks binary survives the round trip.
    const b64 = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47));
    const res = await proxy.onRequestPost({ request: req({ image: b64 }), env });

    expect(res.status).toBe(200);
    expect(seen.url).toBe("https://api.iapp.co.th/v3/store/ocr/document/ocr");
    expect(seen.headers?.get("apikey")).toBe("test-key");
    expect(seen.file).not.toBeNull();
    const bytes = new Uint8Array(await seen.file!.arrayBuffer());
    expect([...bytes]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    // Billing visibility is passed through.
    expect(res.headers.get("iapp-input-pages")).toBe("1");
    expect(await res.json()).toEqual({ text: ["หน้า"] });
  });

  it("uses the plain-TEXT endpoint, never /markdown", async () => {
    // Markdown output is what leaked ####, * and \- into verbatim requirement
    // text and hid 70 clause references (TESTING.md §3g).
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    await proxy.onRequestPost({ request: req({ image: btoa("x") }), env });
    expect(String((f.mock.calls[0] as unknown[])[0])).not.toContain("markdown");
  });

  it("a probe sends NO file, so iApp answers without billing", async () => {
    let fileSent: unknown = "unset";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        fileSent = (init.body as FormData).get("file");
        return new Response(JSON.stringify({ message: "file is required" }), { status: 400 });
      }),
    );
    const res = await proxy.onRequestPost({ request: req({ probe: true }), env });
    expect(fileSent).toBeNull();
    expect(res.status).toBe(400); // passed through; the UI reads 400 as "reachable"
  });

  it("says plainly when the key is missing, without calling iApp at all", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const res = await proxy.onRequestPost({ request: req({ image: btoa("x") }), env: {} });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("IAPP_API_KEY");
    expect(f).not.toHaveBeenCalled();
  });

  it("rejects a request with no image and no probe before spending anything", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const res = await proxy.onRequestPost({ request: req({}), env });
    expect(res.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it("rejects bad base64 instead of uploading garbage", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const res = await proxy.onRequestPost({ request: req({ image: "%%%not-base64%%%" }), env });
    expect(res.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it("passes an upstream key rejection straight through", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "invalid api key" }), { status: 401 })),
    );
    const res = await proxy.onRequestPost({ request: req({ image: btoa("x") }), env });
    expect(res.status).toBe(401);
  });
});
