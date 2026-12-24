import { describe, it, expect, vi, afterEach } from "vitest";
import { localDate } from "./dates";

afterEach(() => vi.unstubAllEnvs());

describe("localDate", () => {
  it("is the date on the user's clock, not the one in London", () => {
    vi.stubEnv("TZ", "Asia/Bangkok");
    expect(localDate(new Date("2026-12-23T23:30:00Z"))).toBe("2026-12-24"); // 06:30 in Bangkok
    expect(localDate(new Date("2026-01-05T10:00:00Z"))).toBe("2026-01-05");
  });
});
