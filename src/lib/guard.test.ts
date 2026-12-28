import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error — plain JS, runs on Cloudflare and has no types
import { guard } from "../../functions/api/_guard.js";

const OWN = "https://fixes.nyarlathotep-a6o.pages.dev";
const ask = (origin = OWN) =>
  new Request("https://x.test/api/typhoon", {
    method: "POST",
    headers: { Origin: origin, "CF-Connecting-IP": "1.2.3.4" },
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
    for (let i = 0; i < 60; i++) expect((await guard(ask(), env)).error).toBeUndefined();
    const { error } = await guard(ask(), env);
    expect(error.status).toBe(429);
    expect(Number(error.headers.get("Retry-After"))).toBeGreaterThan(0);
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
