import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { crawlWebsite, isTimeoutError, type CrawlPageEvent } from "./crawler";

/**
 * A small misbehaving shop on localhost: one page that answers slowly, one that
 * never answers, and a product page whose price is filled in by script.
 */
const filler =
  "This shop sells handmade mugs and bowls made in small batches. ".repeat(4);
const pagesByPath: Record<string, { delayMs?: number; hang?: boolean; html: string }> = {
  "/": {
    html: `<html><head><title>Mug Shop</title></head><body><main><h1>Mug Shop</h1><p>${filler}</p>
      <a href="/about">About</a> <a href="/slow">Slow page</a> <a href="/product/blue-mug">Blue mug</a></main></body></html>`,
  },
  "/about": {
    html: `<html><head><title>About</title></head><body><main><h1>About us</h1><p>${filler} We ship worldwide.</p></main></body></html>`,
  },
  "/slow": {
    delayMs: 1_500,
    html: `<html><head><title>Shipping</title></head><body><main><h1>Shipping</h1><p>${filler} Delivery takes three days.</p></main></body></html>`,
  },
  "/product/blue-mug": {
    html: `<html><head><title>Blue mug</title><meta property="og:type" content="product"></head>
      <body class="single-product"><main><h1>Blue mug</h1><p>${filler}</p>
      <span class="price" data-filled-by-script></span>
      <button class="single_add_to_cart_button">Add to cart</button></main></body></html>`,
  },
};

let server: Server;
let base: string;
let hung: Array<() => void> = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://x").pathname;
    const page = pagesByPath[path];
    if (!page) {
      response.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    if (page.hang) {
      hung.push(() => response.destroy());
      return;
    }
    setTimeout(() => {
      response.writeHead(200, { "content-type": "text/html" }).end(page.html);
    }, page.delayMs ?? 0);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  for (const release of hung) release();
  hung = [];
  delete pagesByPath["/gone-quiet"];
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

async function crawl(env: Record<string, string>) {
  const events: CrawlPageEvent[] = [];
  const previous = { ...process.env };
  Object.assign(process.env, env);
  try {
    const result = await crawlWebsite({
      url: base,
      pageLimit: 20,
      trustedInternal: true,
      renderJs: "never",
      onPage: (event) => events.push(event),
    });
    return { result, events };
  } finally {
    process.env = previous;
  }
}

describe("slow and broken shops", () => {
  it("retries a page that timed out instead of losing it", async () => {
    const { result, events } = await crawl({
      CRAWL_TIMEOUT_MS: "1000",
      CRAWL_SLOW_TIMEOUT_MS: "5000",
    });
    const slow = events.find((event) => event.url.endsWith("/slow"));
    expect(slow?.outcome).toBe("indexed");
    expect(result.slowPages).toBe(1);
    expect(result.slowPagesLost).toBe(0);
    expect(result.pages.map((page) => new URL(page.url).pathname)).toContain("/slow");
  }, 60_000);

  it("reports a page that never answers as failed, not blocked, and says it was slow", async () => {
    pagesByPath["/gone-quiet"] = { hang: true, html: "" };
    pagesByPath["/"].html = pagesByPath["/"].html.replace(
      "</main>",
      '<a href="/gone-quiet">Quiet</a></main>',
    );
    const { result, events } = await crawl({
      CRAWL_TIMEOUT_MS: "1000",
      CRAWL_SLOW_TIMEOUT_MS: "3000",
    });
    const quiet = events.find((event) => event.url.endsWith("/gone-quiet"));
    expect(quiet?.outcome).toBe("failed");
    expect(quiet?.reason).toMatch(/longer than|did not respond/);
    expect(result.slowPagesLost).toBe(1);
    // The rest of the site is still indexed.
    expect(result.pages.length).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it("flags a product page indexed without a price", async () => {
    const { result, events } = await crawl({ CRAWL_TIMEOUT_MS: "5000" });
    const product = events.find(
      (event) => event.url.endsWith("/product/blue-mug") && event.outcome === "indexed",
    );
    expect(product?.reason).toMatch(/no price was found/);
    expect(result.missingPrices).toBe(1);
  }, 60_000);
});

describe("isTimeoutError", () => {
  it("recognises the ways a fetch reports running out of time", () => {
    expect(isTimeoutError(new DOMException("The operation timed out.", "TimeoutError"))).toBe(true);
    expect(isTimeoutError(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code: "UND_ERR_HEADERS_TIMEOUT" }) }))).toBe(true);
    expect(isTimeoutError(new TypeError("fetch failed"))).toBe(false);
  });
});
