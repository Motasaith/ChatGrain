import { describe, expect, it } from "vitest";
import type { ProductRecord } from "@/lib/crawl/structured";
import { catalogueQuestion, cataloguePassage, policyTopics, withStructuredEvidence } from "./site-facts";

function row(name: string, price: number, extra: Partial<ProductRecord> = {}) {
  return {
    title: name,
    url: `https://shop.pk/product/${name.toLowerCase().replace(/\W+/g, "-")}/`,
    product: { name, currency: "PKR", price, categories: ["Earbuds"], variants: [], inStock: true, ...extra },
  };
}

const rows = [
  row("JL005 Earbuds", 2500, { maxPrice: 4500 }),
  row("Kingston NVMe 256GB", 6500, { categories: ["Storage"] }),
  row("Type C Handsfree", 600, { categories: ["Handsfree"] }),
  row("Mpow Headset", 3000, { categories: ["Headphones"], inStock: false }),
];

describe("catalogueQuestion", () => {
  it("recognises questions about the whole shop", () => {
    expect(catalogueQuestion("What is the most expensive product?")).toEqual({ kind: "expensive" });
    expect(catalogueQuestion("sab se sasta handsfree konsa hai")).toEqual({ kind: "cheap" });
    expect(catalogueQuestion("I want a gift for my sister under Rs 3000")).toEqual({ kind: "budget", max: 3000 });
    expect(catalogueQuestion("anything between 2k and 5k?")).toEqual({ kind: "budget", min: 2000, max: 5000 });
    expect(catalogueQuestion("What categories of products do you sell?")).toEqual({ kind: "overview" });
  });

  it("leaves questions about one product alone", () => {
    expect(catalogueQuestion("How much is the Apple 20W charger?")).toBeNull();
    expect(catalogueQuestion("Is the 128GB NVMe SSD under warranty?")).toBeNull();
    expect(catalogueQuestion("Does it last under 10 hours of use?")).toBeNull();
  });
});

describe("cataloguePassage", () => {
  it("lists the highest price first, counting a variant's top price", () => {
    const text = cataloguePassage(rows, { kind: "expensive" });
    const lines = text.split("\n").filter((line) => line.startsWith("- "));
    expect(lines[0]).toContain("Kingston NVMe 256GB: PKR 6,500");
    expect(lines[1]).toContain("JL005 Earbuds: PKR 2,500 to PKR 4,500");
    expect(text).toContain("4 products");
  });

  it("filters to a budget and keeps out-of-stock items last", () => {
    const text = cataloguePassage(rows, { kind: "budget", max: 3000 });
    expect(text).not.toContain("Kingston");
    const lines = text.split("\n").filter((line) => line.startsWith("- "));
    expect(lines.at(-1)).toContain("Mpow Headset: PKR 3,000, out of stock");
  });

  it("summarises categories for 'what do you sell'", () => {
    const text = cataloguePassage(rows, { kind: "overview" });
    expect(text).toMatch(/Categories: Earbuds \(1 product\)/);
    expect(text).toContain("Storage: Kingston NVMe 256GB");
  });
});

describe("policyTopics", () => {
  it("routes delivery, returns and contact questions to their pages", () => {
    expect(policyTopics("How long does delivery take?")).toEqual(["delivery"]);
    expect(policyTopics("My earbuds arrived damaged. What should I do?")).toEqual(["delivery", "returns"]);
    expect(policyTopics("How long does a refund take?")).toContain("returns");
    expect(policyTopics("Do you ship internationally, e.g. to Dubai?")).toEqual(["delivery"]);
    expect(policyTopics("Is the Series 11 watch waterproof?")).toEqual([]);
  });
});

describe("withStructuredEvidence", () => {
  it("puts added passages first without repeating one search also found", () => {
    const hit = (chunkId: string) => ({ chunkId }) as never;
    expect(
      withStructuredEvidence([hit("a"), hit("b")], [hit("b"), hit("c")]).map((item: { chunkId: string }) => item.chunkId),
    ).toEqual(["a", "b", "c"]);
  });
});
