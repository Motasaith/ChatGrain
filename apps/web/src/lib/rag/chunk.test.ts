import { describe, expect, it } from "vitest";
import { chunkText } from "./chunk";

describe("chunkText", () => {
  it("creates ordered overlapping chunks", () => {
    const input = Array.from(
      { length: 30 },
      (_, index) =>
        `Sentence ${index + 1} explains the refund and billing policy in useful detail.`,
    ).join(" ");
    const chunks = chunkText(input, 240, 50);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.map((chunk) => chunk.position)).toEqual(
      chunks.map((_, index) => index),
    );
    expect(chunks.every((chunk) => chunk.content.length >= 40)).toBe(true);
    expect(chunks[1].content).toContain(
      chunks[0].content.slice(-50).trim().split(" ").slice(-3).join(" "),
    );
  });

  it("keeps emails, links and abbreviations whole", () => {
    const input =
      "Email info@wisetechnologiesryk.com or call +92 300 6705727. See https://example.co.uk/privacy/ for details. We support CMSs (e.g., WordPress, Joomla, etc.) too.";
    const [chunk] = chunkText(input);
    expect(chunk.content).toContain("info@wisetechnologiesryk.com");
    expect(chunk.content).toContain("https://example.co.uk/privacy/");
    expect(chunk.content).toContain("(e.g., WordPress, Joomla, etc.)");
    expect(chunk.content).not.toMatch(/\. com|\. co\b|\. uk/);
  });

  it("starts the overlap on a whole word", () => {
    const input = Array.from(
      { length: 20 },
      (_, index) => `Paragraph ${index} describes responsive design and organic traffic.`,
    ).join(" ");
    const chunks = chunkText(input, 200, 45);
    for (const chunk of chunks.slice(1)) {
      expect(chunk.content).toMatch(/^(Paragraph|describes|responsive|design|and|organic|traffic\.|\d+)/);
    }
  });

  it("keeps paragraphs on their own lines", () => {
    const [chunk] = chunkText(
      "£290 / Course | 5 HOURS PACKAGE (Manual)\n\n£470 / Course | 10 HOURS COURSE (Manual)\n\nFirst sentence. Second sentence.",
    );
    expect(chunk.content).toBe(
      "£290 / Course | 5 HOURS PACKAGE (Manual)\n£470 / Course | 10 HOURS COURSE (Manual)\nFirst sentence. Second sentence.",
    );
  });

  it("returns no empty chunks", () => {
    expect(chunkText(" \n\n ")).toEqual([]);
  });
});
