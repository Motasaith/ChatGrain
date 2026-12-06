import { describe, expect, it } from "vitest";
import { devanagariToUrdu, isMostlyDevanagari } from "./urdu-script";

describe("devanagariToUrdu", () => {
  it("turns the transcript from the failed call into readable Urdu", () => {
    expect(devanagariToUrdu("टूल हाइप के बारे में और बताओ")).toBe(
      "ٹول ہائپ کے بارے میں اور بتاؤ",
    );
  });

  it("handles common words, nukta letters and punctuation", () => {
    expect(devanagariToUrdu("क्या आप के पास फ़्री टूल्स हैं?")).toBe(
      "کیا آپ کے پاس فری ٹولس ہیں؟",
    );
    expect(devanagariToUrdu("मुझे क़ीमत बताओ।")).toBe("مجھے قیمت بتاؤ۔");
  });

  it("only flags text that is mostly Devanagari", () => {
    expect(isMostlyDevanagari("टूल हाइप के बारे में")).toBe(true);
    expect(isMostlyDevanagari("ٹول ہائیو کے بارے میں")).toBe(false);
    expect(isMostlyDevanagari("tell me about pricing")).toBe(false);
  });
});
