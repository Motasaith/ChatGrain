import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/http/errors";
import { isRetryableCrawlError } from "./crawler";
import { isRetryableInventoryRow, staleDocumentIds } from "./sweep";

const existing = [
  { id: "contact", canonicalUrl: "https://site.test/contact" },
  { id: "prices", canonicalUrl: "https://site.test/prices" },
  { id: "old-offer", canonicalUrl: "https://site.test/old-offer" },
  { id: "areas", canonicalUrl: "https://site.test/areas" },
];

const base = {
  existing,
  keptIds: new Set<string>(),
  crawledUrls: new Set<string>(),
  retryableUrls: new Set<string>(),
  attemptedUrls: new Set<string>(),
  stoppedEarly: false,
  partialRun: false,
};

describe("staleDocumentIds", () => {
  it("keeps the last good copy of a page that timed out or returned a 500", () => {
    const stale = staleDocumentIds({
      ...base,
      crawledUrls: new Set(["https://site.test/contact"]),
      retryableUrls: new Set(["https://site.test/prices"]),
      attemptedUrls: new Set([
        "https://site.test/contact",
        "https://site.test/prices",
        "https://site.test/old-offer",
        "https://site.test/areas",
      ]),
    });
    // /prices failed for a reason that may pass, so it stays. /old-offer and
    // /areas were reached and are not in the result: gone.
    expect(stale).toEqual(["old-offer", "areas"]);
  });

  it("keeps pages a run never reached because the site stopped answering", () => {
    const stale = staleDocumentIds({
      ...base,
      crawledUrls: new Set(["https://site.test/contact"]),
      attemptedUrls: new Set(["https://site.test/contact", "https://site.test/old-offer"]),
      stoppedEarly: true,
    });
    expect(stale).toEqual(["old-offer"]);
  });

  it("still deletes a page the site no longer has after a normal run", () => {
    const stale = staleDocumentIds({
      ...base,
      keptIds: new Set(["contact", "prices", "areas"]),
    });
    expect(stale).toEqual(["old-offer"]);
  });

  it("deletes nothing after retrying only the failed pages", () => {
    expect(staleDocumentIds({ ...base, partialRun: true })).toEqual([]);
  });
});

describe("isRetryableCrawlError", () => {
  it("treats a missing page as final", () => {
    expect(isRetryableCrawlError(new AppError("PAGE_NOT_FOUND", "x", 404))).toBe(false);
    expect(
      isRetryableCrawlError(new AppError("CRAWL_HTTP_ERROR", "x", 502, { httpStatus: 404 })),
    ).toBe(false);
    expect(
      isRetryableCrawlError(new AppError("CRAWL_HTTP_ERROR", "x", 502, { httpStatus: 410 })),
    ).toBe(false);
  });

  it("treats server errors, timeouts, rate limits and the unexpected as temporary", () => {
    expect(
      isRetryableCrawlError(new AppError("CRAWL_HTTP_ERROR", "x", 502, { httpStatus: 500 })),
    ).toBe(true);
    expect(isRetryableCrawlError(new AppError("CRAWL_SLOW", "x", 504))).toBe(true);
    expect(isRetryableCrawlError(new AppError("CRAWL_RATE_LIMITED", "x", 503))).toBe(true);
    expect(isRetryableCrawlError(new TypeError("fetch failed"))).toBe(true);
  });
});

describe("isRetryableInventoryRow", () => {
  it("retries failures and refusals but not pages skipped on purpose", () => {
    expect(isRetryableInventoryRow({ outcome: "failed", reason: "HTTP 500", selected: true })).toBe(true);
    expect(
      isRetryableInventoryRow({ outcome: "blocked", reason: "Remote server is refusing requests", selected: true }),
    ).toBe(true);
    expect(
      isRetryableInventoryRow({ outcome: "blocked", reason: "Skipped: not a content page", selected: true }),
    ).toBe(false);
    expect(isRetryableInventoryRow({ outcome: "failed", reason: null, selected: false })).toBe(false);
    expect(isRetryableInventoryRow({ outcome: "indexed", reason: null, selected: true })).toBe(false);
  });
});
