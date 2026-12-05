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
