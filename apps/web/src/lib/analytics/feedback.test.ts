import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/client", () => ({ db: {} }));

describe("feedback helpers", () => {
  it("reads the filter from the URL, defaulting to all", async () => {
    const { feedbackFilter } = await import("./feedback");
    expect(feedbackFilter("not_helpful")).toBe("not_helpful");
    expect(feedbackFilter("helpful")).toBe("helpful");
    expect(feedbackFilter(undefined)).toBe("all");
    expect(feedbackFilter(["helpful"])).toBe("all");
    expect(feedbackFilter("drop table")).toBe("all");
  });

  it("shortens long answers on a word boundary", async () => {
    const { excerpt } = await import("./feedback");
    expect(excerpt("short   answer\nhere")).toBe("short answer here");
    const long = "word ".repeat(80);
    const cut = excerpt(long, 50);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(51);
    expect(cut).not.toMatch(/wor…$/);
  });
});
