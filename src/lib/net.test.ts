import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchWithRetry, apiErrorMessage, plainError } from "./net";

afterEach(() => {
  vi.restoreAllMocks();
});

// A Response-like stub good enough for fetchWithRetry (reads .status/.headers).
function resp(status: number, headers: Record<string, string> = {}): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
  } as unknown as Response;
}

describe("fetchWithRetry (R9)", () => {
  it("returns immediately on a 200 without retrying", async () => {
    const fetchMock = vi.fn().mockResolvedValue(resp(200));
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithRetry("/x");
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a non-retryable 400", async () => {
    const fetchMock = vi.fn().mockResolvedValue(resp(400));
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithRetry("/x", undefined, { retries: 3 });
    expect(res.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries 429 then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(resp(429))
      .mockResolvedValueOnce(resp(200));
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithRetry("/x", undefined, { baseDelayMs: 1 });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after `retries` and returns the last retryable response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(resp(529));
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithRetry("/x", undefined, {
      retries: 2,
      baseDelayMs: 1,
    });
    expect(res.status).toBe(529);
    expect(fetchMock).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it("retries a transient network error, then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce(resp(200));
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithRetry("/x", undefined, { baseDelayMs: 1 });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("propagates an AbortError without retrying", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new DOMException("Aborted", "AbortError"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      fetchWithRetry("/x", undefined, { retries: 3, baseDelayMs: 1 }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits as long as a rate limit needs, and says so", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(resp(429, { "retry-after": "40" }))
        .mockResolvedValueOnce(resp(429))
        .mockResolvedValueOnce(resp(200));
      vi.stubGlobal("fetch", fetchMock);
      const waits: number[] = [];
      const done = fetchWithRetry("/x", undefined, {
        minWait429Ms: 15_000,
        onWait: (ms) => waits.push(ms),
      });
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await done).status).toBe(200);
      expect(waits).toEqual([40_000, 15_000]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("apiErrorMessage", () => {
  it("reads the Anthropic/Google shape", () => {
    expect(
      apiErrorMessage({ error: { message: "rate limited" } }, "fallback"),
    ).toBe("rate limited");
  });

  it("reads Typhoon's FastAPI `detail` string", () => {
    // The shape that was being dropped: a real Typhoon 400 body.
    expect(
      apiErrorMessage(
        { detail: "An error occurred during model processing" },
        "Typhoon OCR API 400",
      ),
    ).toBe("An error occurred during model processing");
  });

  it("joins FastAPI validation arrays", () => {
    expect(
      apiErrorMessage({ detail: [{ msg: "bad image" }, { msg: "too large" }] }, "f"),
    ).toBe("bad image; too large");
  });

  it("falls back when the body carries nothing usable", () => {
    expect(apiErrorMessage({}, "HTTP 500")).toBe("HTTP 500");
    expect(apiErrorMessage(null, "HTTP 500")).toBe("HTTP 500");
    expect(apiErrorMessage({ detail: "   " }, "HTTP 500")).toBe("HTTP 500");
  });

  it("prefers the more specific field when both are present", () => {
    expect(
      apiErrorMessage({ error: { message: "specific" }, detail: "generic" }, "f"),
    ).toBe("specific");
  });
});

describe("plainError", () => {
  it.each([
    ["Failed to fetch", /No connection/],
    ["Claude API 413", /too big/],
    ["Request too large", /too big/],
    ["Origin not allowed", /ALLOWED_ORIGINS/],
    ["API key not valid. Please pass a valid API key.", /create a new one at aistudio/],
    ["Rate limit exceeded: 20 per 1 minute", /Wait a minute/],
    ["Typhoon OCR API 503", /service has a problem/],
    ["An error occurred during model processing", /service has a problem/],
  ])("%s", (message, says) => expect(plainError(new Error(message))).toMatch(says));

  it("passes on a message that it does not know", () => {
    const m = "IAPP_API_KEY is not set in Cloudflare Pages env vars.";
    expect(plainError(new Error(m))).toBe(m);
    expect(plainError(null)).toBe("Extraction failed.");
  });
});
