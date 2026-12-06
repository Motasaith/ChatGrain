import { describe, expect, it } from "vitest";
import { wholeSentences } from "./client";

describe("wholeSentences", () => {
  it("drops a sentence cut off by the token limit", () => {
    expect(
      wholeSentences("I'm this website's assistant, and I can help with our services. What would you like to"),
    ).toBe("I'm this website's assistant, and I can help with our services.");
  });

  it("keeps complete replies, including Urdu and emoji endings", () => {
    expect(wholeSentences("Happy to help!")).toBe("Happy to help!");
    expect(wholeSentences("جی، بتائیے۔")).toBe("جی، بتائیے۔");
    expect(wholeSentences("Anytime 😊")).toBe("Anytime 😊");
  });

  it("returns null when nothing complete is left", () => {
    expect(wholeSentences("What would you like to")).toBeNull();
  });
});
