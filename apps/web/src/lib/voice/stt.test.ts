import { afterEach, describe, expect, it } from "vitest";
import { transcriptionLanguage } from "./stt";

afterEach(() => {
  delete process.env.WHISPER_LANGUAGE;
});

describe("transcriptionLanguage", () => {
  it("lets an OpenAI-style service detect the language instead of sending the browser locale", () => {
    // Groq answered every "en-US" with 400 "unsupported language", so no
    // spoken question was ever transcribed.
    expect(transcriptionLanguage("en-US", { openAiCompatible: true })).toBeUndefined();
    expect(transcriptionLanguage("ur-PK", { openAiCompatible: true })).toBeUndefined();
  });

  it("reduces a locale to its language code for whisper.cpp", () => {
    expect(transcriptionLanguage("en-US", { openAiCompatible: false })).toBe("en");
    expect(transcriptionLanguage("ur_PK", { openAiCompatible: false })).toBe("ur");
    expect(transcriptionLanguage("auto", { openAiCompatible: false })).toBeUndefined();
  });

  it("honours a forced language, reduced to its code", () => {
    process.env.WHISPER_LANGUAGE = "ur-PK";
    expect(transcriptionLanguage("en-US", { openAiCompatible: true })).toBe("ur");
    process.env.WHISPER_LANGUAGE = "auto";
    expect(transcriptionLanguage("en-US", { openAiCompatible: true })).toBeUndefined();
  });

  it("ignores values that are not language codes", () => {
    expect(transcriptionLanguage("not a language", { openAiCompatible: false })).toBeUndefined();
  });
});

describe("noise handling", () => {
  it("drops what Whisper writes for noise", async () => {
    const { isNoiseTranscript } = await import("./stt");
    expect(isNoiseTranscript("Thank you.")).toBe(true);
    expect(isNoiseTranscript(" you")).toBe(true);
    expect(isNoiseTranscript("Thanks for watching!")).toBe(true);
    expect(isNoiseTranscript("Thank you, what is the price of the earbuds?")).toBe(false);
  });

  it("treats clips Whisper itself scores as silent or garbled as noise", async () => {
    const { looksLikeNoise } = await import("./stt");
    expect(looksLikeNoise({ segments: [{ no_speech_prob: 0.9, avg_logprob: -0.3 }] })).toBe(true);
    expect(looksLikeNoise({ segments: [{ no_speech_prob: 0.1, avg_logprob: -1.6 }] })).toBe(true);
    expect(looksLikeNoise({ segments: [{ no_speech_prob: 0.05, avg_logprob: -0.25 }] })).toBe(false);
    expect(looksLikeNoise({})).toBe(false);
  });
});

describe("retryLanguage", () => {
  it("keeps English and Urdu, the default allowed languages", async () => {
    const { retryLanguage } = await import("./stt");
    expect(retryLanguage("english")).toBeUndefined();
    expect(retryLanguage("urdu")).toBeUndefined();
  });

  it("re-reads Hindi-detected speech as Urdu, and anything else as English", async () => {
    const { retryLanguage } = await import("./stt");
    expect(retryLanguage("hindi")).toBe("ur");
    expect(retryLanguage("welsh")).toBe("en");
  });

  it("honours an explicit bare code as a retry language", async () => {
    const { transcriptionLanguage } = await import("./stt");
    expect(transcriptionLanguage("en", { openAiCompatible: true })).toBe("en");
  });
});
