import { afterEach, describe, expect, it, vi } from "vitest";

import { SpeechChunker, parsePcmSampleRate, speakableText } from "./tts";

describe("parsePcmSampleRate", () => {
  it("reads the rate the speech server declares", () => {
    // Self-hosted Piper voices are 22.05 kHz, not the 24 kHz OpenAI emits;
    // trusting a configured default here shifts pitch and tempo.
    expect(parsePcmSampleRate("audio/pcm;rate=22050")).toBe(22_050);
    expect(parsePcmSampleRate("audio/pcm; rate=24000")).toBe(24_000);
  });

  it("falls back when no rate is declared", () => {
    expect(parsePcmSampleRate("audio/pcm")).toBeNull();
    expect(parsePcmSampleRate(null)).toBeNull();
    expect(parsePcmSampleRate("audio/pcm;rate=abc")).toBeNull();
  });
});

describe("speakableText", () => {
  it("removes markdown a speech engine would read as punctuation", () => {
    expect(speakableText("**Bold** and *italic* and `code`")).toBe(
      "Bold and italic and code",
    );
    expect(speakableText("## Heading\n- one\n- two")).toBe("Heading\none\ntwo");
  });

  it("drops citation markers", () => {
    expect(speakableText("Returns take 30 days [1].")).toBe(
      "Returns take 30 days.",
    );
    expect(speakableText("Both apply [1, 2] here.")).toBe("Both apply here.");
  });

  it("keeps link labels but never reads a raw URL", () => {
    expect(speakableText("See [our returns page](https://x.test/returns).")).toBe(
      "See our returns page.",
    );
    expect(speakableText("Go to https://x.test/returns now")).toBe(
      "Go to the link on screen now",
    );
  });

  it("returns nothing for content that is entirely unspeakable", () => {
    expect(speakableText("```js\nconst a = 1;\n```")).toBe("");
  });
});

describe("SpeechChunker", () => {
  it("releases a short first chunk so audio can start early", () => {
    const chunker = new SpeechChunker();
    expect(chunker.push("Hello there. ")).toEqual(["Hello there."]);
  });

  it("does not split on abbreviations", () => {
    const chunker = new SpeechChunker();
    expect(chunker.push("Contact Dr. ")).toEqual([]);
    expect(chunker.push("Smith about the refund policy today. ")).toEqual([
      "Contact Dr. Smith about the refund policy today.",
    ]);
  });

  it("breaks very long unpunctuated output so synthesis still starts", () => {
    const chunker = new SpeechChunker(60, 80);
    const chunks = chunker.push(`${"word ".repeat(40)}`);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].length).toBeLessThanOrEqual(80);
  });

  it("flushes the trailing partial sentence", () => {
    const chunker = new SpeechChunker();
    chunker.push("All done. ");
    chunker.push("One more thing");
    expect(chunker.flush()).toBe("One more thing");
    expect(chunker.flush()).toBeNull();
  });
});

describe("withSynthesisSlot", () => {
  it("runs at most TTS_CONCURRENCY jobs at once and serves first phrases first", async () => {
    process.env.TTS_CONCURRENCY = "1";
    const { withSynthesisSlot } = await import("./tts");
    const order: string[] = [];
    let release!: () => void;
    const blocker = withSynthesisSlot(1, () => new Promise<void>((resolve) => { release = resolve; }));
    const later = withSynthesisSlot(1, async () => { order.push("later sentence"); });
    const first = withSynthesisSlot(0, async () => { order.push("first phrase"); });
    // The blocker starts on a later tick, once its slot is granted.
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await Promise.all([blocker, later, first]);
    expect(order).toEqual(["first phrase", "later sentence"]);
    delete process.env.TTS_CONCURRENCY;
  });
});

describe("Urdu speech", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("speaks Urdu script with the Urdu voice when one is configured", async () => {
    const { voiceForText } = await import("./tts");
    vi.stubEnv("TTS_VOICE", "en_US-lessac-medium");
    vi.stubEnv("TTS_VOICE_UR", "ur_PK-aegis_female-medium");
    expect(voiceForText("جی ہاں، ہم ڈیلیوری کرتے ہیں۔")).toBe(
      "ur_PK-aegis_female-medium",
    );
    expect(voiceForText("Yes, we deliver.")).toBe("en_US-lessac-medium");
    // Mostly Urdu with a brand name is still Urdu.
    expect(voiceForText("ChatGrain کی قیمت پندرہ ڈالر ہے۔")).toBe(
      "ur_PK-aegis_female-medium",
    );
  });

  it("keeps the configured voice when no Urdu voice is installed", async () => {
    const { voiceForText } = await import("./tts");
    vi.stubEnv("TTS_VOICE", "en_US-lessac-medium");
    vi.stubEnv("TTS_VOICE_UR", "");
    expect(voiceForText("جی ہاں")).toBe("en_US-lessac-medium");
  });

  it("splits Urdu sentences on the Urdu full stop", async () => {
    const { SpeechChunker } = await import("./tts");
    const chunker = new SpeechChunker();
    expect(chunker.push("جی ہاں۔ ہم ڈیلیوری کرتے ہیں۔ ")).toEqual([
      "جی ہاں۔",
      "ہم ڈیلیوری کرتے ہیں۔",
    ]);
  });
});

describe("the on-screen link line", () => {
  it("is never spoken", async () => {
    const { speakableText } = await import("./tts");
    expect(
      speakableText(
        "Plans start at fifteen dollars. I have put the link on your screen.\n[Pricing](https://example.com/pricing)",
      ),
    ).toBe("Plans start at fifteen dollars. I have put the link on your screen.");
    expect(speakableText("[Pricing](https://example.com/pricing)")).toBe("");
  });

  it("still keeps a link label that sits inside a sentence", async () => {
    const { speakableText } = await import("./tts");
    expect(
      speakableText("See the [pricing page](https://example.com/pricing) for details."),
    ).toBe("See the pricing page for details.");
  });
});
