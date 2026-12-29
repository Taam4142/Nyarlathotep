import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error — plain JS, runs on Cloudflare and has no types
import { guard } from "../../functions/api/_guard.js";

const OWN = "https://fixes.nyarlathotep-a6o.pages.dev";
const ask = (origin = OWN, ip = "1.2.3.4") =>
  new Request("https://x.test/api/typhoon", {
    method: "POST",
    headers: { Origin: origin, "CF-Connecting-IP": ip },
    body: "{}",
  });

/** A stand-in for the KV namespace that is bound as RATE_LIMIT. */
function fakeKv() {
  const kept = new Map<string, string>();
  return {
    get: async (k: string) => kept.get(k) ?? null,
    put: async (k: string, v: string) => void kept.set(k, v),
  };
}

describe("the guard in front of the paid services", () => {
  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it("refuses other websites, and lets every address of a wildcard in", async () => {
    const env = { ALLOWED_ORIGINS: "*.nyarlathotep-a6o.pages.dev" };
    expect((await guard(ask("https://example.com"), env)).error.status).toBe(403);
    expect((await guard(ask("https://evilnyarlathotep-a6o.pages.dev"), env)).error.status).toBe(403);
    expect((await guard(ask(), env)).error).toBeUndefined();
  });

  it("answers 429 with the seconds to wait after 60 requests in a minute", async () => {
    const env = { RATE_LIMIT: fakeKv() };
    for (let i = 0; i < 60; i++) expect((await guard(ask(OWN, "2.2.2.2"), env)).error).toBeUndefined();
    const { error } = await guard(ask(OWN, "2.2.2.2"), env);
    expect(error.status).toBe(429);
    expect(Number(error.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await guard(ask(OWN, "2.2.2.3"), env)).error).toBeUndefined();
  });

  it.each([
    ["the storage is too slow to count", { RATE_LIMIT: { get: async () => null, put: async () => {} } }, "3.3.3.3"],
    ["no storage is bound", {}, "3.3.3.4"],
  ])("stops a fast burst although %s", async (_, env, ip) => {
    const all: { error?: Response }[] = await Promise.all(
      Array.from({ length: 90 }, () => guard(ask(OWN, ip), env)),
    );
    expect(all.filter((g) => !g.error)).toHaveLength(60);
    expect(all.filter((g) => g.error?.status === 429)).toHaveLength(30);
  });

  it("lets the same computer in again after a minute", async () => {
    vi.useFakeTimers();
    try {
      for (let i = 0; i < 61; i++) await guard(ask(OWN, "4.4.4.4"), {});
      expect((await guard(ask(OWN, "4.4.4.4"), {})).error.status).toBe(429);
      vi.advanceTimersByTime(61_000);
      expect((await guard(ask(OWN, "4.4.4.4"), {})).error).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes on without the limit when the storage fails (free plan: 1,000 writes a day)", async () => {
    const full = async () => {
      throw new Error("KV put() limit exceeded for the day.");
    };
    expect((await guard(ask(), { RATE_LIMIT: { ...fakeKv(), put: full } })).error).toBeUndefined();
    expect((await guard(ask(), { RATE_LIMIT: { ...fakeKv(), get: full } })).error).toBeUndefined();
    expect(console.warn).toHaveBeenCalledTimes(2);
  });
});
