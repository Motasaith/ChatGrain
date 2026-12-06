import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("Urdu heard as Hindi", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });

  /** Half a second of a loud tone, enough to pass the silence checks. */
  async function speech() {
    const { CAPTURE_SAMPLE_RATE } = await import("./protocol");
    const samples = Math.round(CAPTURE_SAMPLE_RATE / 2);
    const pcm = new Int16Array(samples);
    for (let i = 0; i < samples; i += 1) {
      pcm[i] = Math.round(Math.sin(i / 8) * 12_000);
    }
    return new Uint8Array(pcm.buffer);
  }

  function whisperReplies(...replies: Array<{ text: string; language: string }>) {
    const requests: FormData[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(init.body as FormData);
        const reply = replies[Math.min(requests.length - 1, replies.length - 1)];
        return new Response(JSON.stringify(reply), {
          headers: { "content-type": "application/json" },
        });
      }),
    );
    return requests;
  }

  function useGroq() {
    process.env.WHISPER_BASE_URL = "https://stt.test/v1";
    process.env.WHISPER_MODEL_NAME = "whisper-large-v3";
    process.env.WHISPER_TRANSCRIBE_PATH = "/audio/transcriptions";
  }

  it("asks again for Urdu, with an Urdu-script hint, when the text comes back in Devanagari", async () => {
    useGroq();
    const requests = whisperReplies(
      { text: "टूल हाइप के बारे में और बताओ", language: "urdu" },
      { text: "ٹول ہائیو کے بارے میں اور بتاؤ", language: "urdu" },
    );
    const { transcribeUtterance } = await import("./stt");
    const text = await transcribeUtterance(await speech(), { language: "en-US", prompt: "ToolHive" });
    expect(text).toBe("ٹول ہائیو کے بارے میں اور بتاؤ");
    expect(requests).toHaveLength(2);
    expect(requests[1].get("language")).toBe("ur");
    expect(String(requests[1].get("prompt"))).toContain("ToolHive");
    expect(String(requests[1].get("prompt"))).toMatch(/[\u0600-\u06ff]/);
  });

  it("converts the script itself when the Urdu retry is still Devanagari", async () => {
    useGroq();
    const requests = whisperReplies({ text: "टूल हाइप के बारे में और बताओ", language: "hindi" });
    const { transcribeUtterance } = await import("./stt");
    const text = await transcribeUtterance(await speech(), { language: "en-US" });
    expect(text).toBe("ٹول ہائپ کے بارے میں اور بتاؤ");
    expect(requests).toHaveLength(2);
  });

  it("leaves Devanagari alone when Urdu is not a call language", async () => {
    useGroq();
    process.env.WHISPER_ALLOWED_LANGUAGES = "en,hi";
    whisperReplies({ text: "नमस्ते", language: "hindi" });
    const { transcribeUtterance } = await import("./stt");
    expect(await transcribeUtterance(await speech(), { language: "en-US" })).toBe("नमस्ते");
  });
});
