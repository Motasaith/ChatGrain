import { describe, expect, it } from "vitest";
import { parseEvidenceSelection } from "./client";

describe("parseEvidenceSelection", () => {
  it("reads a JSON array of passage numbers as zero-based indexes", () => {
    expect(parseEvidenceSelection("[4, 1]", 6)).toEqual([3, 0]);
  });

  it("reads the array out of surrounding text and thinking", () => {
    expect(parseEvidenceSelection("<think>the 10 hour page</think>\nAnswer: [2]", 5)).toEqual([1]);
  });

  it("treats an empty array or NONE as 'nothing answers this'", () => {
    expect(parseEvidenceSelection("[]", 5)).toEqual([]);
    expect(parseEvidenceSelection("none", 5)).toEqual([]);
  });

  it("drops numbers outside the candidate list and duplicates", () => {
    expect(parseEvidenceSelection("[9, 2, 2, 0]", 3)).toEqual([1]);
  });

  it("returns null for a reply it cannot read, so search order is kept", () => {
    expect(parseEvidenceSelection("passage two looks right", 5)).toBeNull();
    expect(parseEvidenceSelection("", 5)).toBeNull();
    expect(parseEvidenceSelection(undefined, 5)).toBeNull();
  });
});
