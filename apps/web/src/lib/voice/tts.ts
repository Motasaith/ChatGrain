// No `server-only` marker here on purpose: this module is imported by the
// standalone voice gateway process, where that package throws because the
// `react-server` export condition is absent.
import { logger } from "@/lib/observability/logger";
import { float32ToPcm16 } from "@/lib/voice/audio";

/**
 * Fallback sample rate, used only when the speech server does not declare one.
 *
 * OpenAI's own service emits 24 kHz, but self-hosted Piper voices follow the
 * model: the common libritts and northern_english voices are 22.05 kHz. Playing
 * back at the wrong rate shifts pitch and tempo, so the rate declared on the
 * response always wins over this value.
 */
export function ttsSampleRate() {
  const configured = Number(process.env.TTS_SAMPLE_RATE?.trim());
  return Number.isFinite(configured) && configured > 0 ? configured : 22_050;
}

/** Reads `audio/pcm;rate=22050` style content types. */
export function parsePcmSampleRate(contentType: string | null) {
  const match = /rate=(\d+)/i.exec(contentType || "");
  const rate = match ? Number(match[1]) : NaN;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function ttsBaseUrl() {
  return process.env.TTS_BASE_URL?.trim().replace(/\/+$/, "") || "";
}

/**
 * Kokoro-82M in this process, via `kokoro-js`.
 *
 * The alternative is running Kokoro-FastAPI as a separate server, which means
 * either a container or a Python process to supervise. Neither is worth it when
 * the model is 82M parameters and the ONNX runtime is already loaded for
 * embeddings - this keeps text-to-speech a library call with nothing to deploy.
 */
export function ttsLocal() {
  return (process.env.TTS_PROVIDER?.trim() || "local") === "local";
}

export function ttsEnabled() {
  return ttsLocal() ? true : Boolean(ttsBaseUrl());
}

const KOKORO_SAMPLE_RATE = 24_000;

type KokoroAudio = { audio: Float32Array; sampling_rate: number };

type KokoroModel = {
  stream(
    text: unknown,
    options: { voice?: string; speed?: number },
  ): AsyncGenerator<{ audio: KokoroAudio }>;
};

type SplitterStream = {
  push(...text: string[]): void;
  close(): void;
};

/**
 * Loads the speech model before anything needs it.
 *
 * Kokoro takes around twelve seconds to come up from cold, and it used to do
 * that on the first sentence of the first answer - so the opening turn of every
 * call sat silent for twelve seconds while the caller wondered whether it had
 * heard them. Called when a call connects, which buys the whole time the caller
 * spends asking their first question.
 *
 * Fire and forget: the load is memoised, so a turn that arrives early simply
 * awaits the same promise, and a failure here is not worth interrupting the
 * call for - the turn will surface it.
 */
/**
 * Fair access to the speech model across simultaneous calls.
 *
 * Kokoro runs on the server's CPU inside this one process, and every call
 * shares it. Unlimited, three callers speaking at once each slowed to below
 * real time and their audio stuttered. Now at most TTS_CONCURRENCY pieces of
 * speech are made at once (default 2 on a 4-core server), and a caller's first
 * phrase of a turn always goes ahead of everyone's later sentences, so each
 * caller starts hearing an answer quickly and no one waits behind another
 * caller's long reply.
 */
type SlotWaiter = { priority: number; order: number; grant: () => void };
const slotWaiters: SlotWaiter[] = [];
let slotsInUse = 0;
let slotOrder = 0;

function synthesisConcurrency() {
  const configured = Number(process.env.TTS_CONCURRENCY?.trim());
  return Number.isInteger(configured) && configured > 0 ? configured : 2;
}

function grantNextSlot() {
  while (slotsInUse < synthesisConcurrency() && slotWaiters.length) {
    slotWaiters.sort((a, b) => a.priority - b.priority || a.order - b.order);
    const next = slotWaiters.shift()!;
    slotsInUse += 1;
    next.grant();
  }
}

/** Runs `work` once a synthesis slot is free; lower priority goes first. */
export async function withSynthesisSlot<T>(
  priority: number,
  work: () => Promise<T>,
): Promise<T> {
  await new Promise<void>((grant) => {
    slotWaiters.push({ priority, order: slotOrder++, grant });
    grantNextSlot();
  });
  try {
    return await work();
  } finally {
    slotsInUse -= 1;
    grantNextSlot();
  }
}

export function warmSpeech() {
  if (!ttsEnabled()) return;
  if (!ttsLocal()) {
    // A speech server (Piper) needs no model loading here; only the filler
    // phrase is made once, and retried shortly if the server is still starting.
    const attempt = (left: number) =>
      prepareFiller().catch((error) => {
        if (left > 0) setTimeout(() => attempt(left - 1), 5_000);
        else logger.warn({ error }, "Filler phrase could not be prepared");
      });
    void attempt(6);
    return;
  }
  void loadKokoro()
    .then(() => prepareFiller())
    .catch((error) =>
      logger.warn({ error }, "Speech model could not be preloaded"),
    );
}

/**
 * A short phrase spoken the moment a question is understood, from audio made
 * once at start-up. Search and the model take one to two seconds, and silence
 * of that length on a call reads as the line having dropped. Set VOICE_FILLER
 * to change the words, or to "off".
 */
let fillerAudio: SpeechChunk[] | undefined;

/**
 * Off unless VOICE_FILLER names a phrase. Callers found a spoken "let me
 * check" before every answer tiresome; the call screen shows a thinking
 * animation for the wait instead.
 */
function fillerText() {
  const configured = process.env.VOICE_FILLER?.trim();
  if (!configured || configured.toLowerCase() === "off") return "";
  return configured;
}

async function prepareFiller() {
  const text = fillerText();
  if (!text || fillerAudio) return;
  const chunks: SpeechChunk[] = [];
  for await (const chunk of synthesizeSpeech(text, { noFallback: true })) {
    chunks.push(chunk);
  }
  if (!chunks.length) throw new Error("speech server returned no audio");
  fillerAudio = chunks;
}

/** The cached filler phrase, or nothing if it is off or not ready yet. */
export function readyFiller(): SpeechChunk[] | undefined {
  return fillerText() ? fillerAudio : undefined;
}

let kokoroPromise: Promise<KokoroModel> | undefined;

let splitterFactory: (() => SplitterStream) | undefined;

async function loadKokoro() {
  if (!kokoroPromise) {
    kokoroPromise = import("kokoro-js").then(
      async ({ KokoroTTS, TextSplitterStream }) => {
        splitterFactory = () =>
          new TextSplitterStream() as unknown as SplitterStream;
        const model = await KokoroTTS.from_pretrained(
          process.env.TTS_MODEL_ID?.trim() ||
            "onnx-community/Kokoro-82M-v1.0-ONNX",
          {
            dtype: (process.env.TTS_DTYPE?.trim() || "q8") as "q8",
            device: "cpu",
          },
        );
        logger.info("Kokoro speech model loaded");
        return model as unknown as KokoroModel;
      },
    );
    // A failed load must not poison every later attempt with the same rejection.
    kokoroPromise.catch(() => {
      kokoroPromise = undefined;
    });
  }
  return kokoroPromise;
}

/**
 * Strips anything that a speech engine would read aloud as punctuation noise.
 * Without this the agent literally says "open bracket one close bracket" for
 * citations and "asterisk asterisk" for bold text.
 */
export function speakableText(value: string) {
  const urdu = isUrduScript(value);
  return (
    value
      // Fenced code is unspeakable; drop it rather than reading symbols.
      .replace(/```[\s\S]*?```/g, " ")
      // A line that is only links is the on-screen link line the voice prompt
      // asks for. It is for the eyes; reading its labels out sounds like the
      // agent trailing off into a list of page names.
      .replace(
        /^[ \t]*(?:[-*][ \t]*)?(?:(?:\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/\S+)[ \t,]*)+$/gm,
        "",
      )
      .replace(/`([^`]+)`/g, "$1")
      // Markdown links: keep the label, drop the URL.
      .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, "$1")
      // Citation markers such as [1] or [1, 2], with the space in front of
      // them, so removal never strands a gap before the sentence's period.
      .replace(/\s*\[\s*\d+(?:\s*,\s*\d+)*\s*\]/g, "")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, "$1$2")
      .replace(/^\s*[-*+]\s+/gm, "")
      .replace(/^\s*\d+\.\s+/gm, "")
      .replace(/^\s*>\s?/gm, "")
      // Bare URLs read terribly; name the destination instead.
      .replace(
        /https?:\/\/\S+/g,
        urdu ? "سکرین پر دیا گیا لنک" : "the link on screen",
      )
      .replace(/[ \t]+/g, " ")
      // Stripping inline markup can leave a gap before punctuation, which
      // speech engines render as an audible stumble.
      .replace(/ +([,.;:!?،۔؟])/g, "$1")
      .replace(/\n{2,}/g, "\n")
      .trim()
  );
}

/** Sentence terminator followed by whitespace, or a hard line break. */
const SENTENCE_BOUNDARY = /([.!?…۔؟])(\s+)|(\n+)/;

/** Mostly Arabic-script letters: Urdu (or Arabic/Persian) text. */
export function isUrduScript(value: string) {
  const arabic =
    value.match(/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g)
      ?.length ?? 0;
  if (!arabic) return false;
  const latin = value.match(/[A-Za-z]/g)?.length ?? 0;
  return arabic >= latin;
}

/**
 * The voice to speak a chunk with.
 *
 * TTS_VOICE_UR names a voice for Urdu-script text (on the Piper server,
 * "ur_PK-aegis_female-medium" or "ur_PK-fasih-medium"). The English voice
 * cannot read Urdu script, which is why calls understood Urdu but never
 * answered in it out loud.
 */
export function voiceForText(value: string) {
  const urdu = process.env.TTS_VOICE_UR?.trim();
  if (urdu && isUrduScript(value)) return urdu;
  return process.env.TTS_VOICE?.trim() || "alloy";
}

/** Abbreviations that must not be mistaken for a sentence end. */
const ABBREVIATION = /(?:^|\s)(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|approx|fig|no)\.$/i;

/**
 * Accumulates streamed LLM text and releases it in speakable chunks.
 *
 * The first chunk is deliberately released early - a short lead-in gets audio
 * playing while the model is still generating, which is what makes the call
 * feel responsive instead of laggy.
 */
export class SpeechChunker {
  private buffer = "";
  private released = 0;

  constructor(
    private readonly firstChunkChars = 60,
    private readonly maxChunkChars = 240,
  ) {}

  push(delta: string): string[] {
    this.buffer += delta;
    const chunks: string[] = [];
    let chunk = this.take();
    while (chunk) {
      chunks.push(chunk);
      chunk = this.take();
    }
    return chunks;
  }

  /** Releases whatever is left once the model stops generating. */
  flush(): string | null {
    const rest = this.buffer.trim();
    this.buffer = "";
    if (!rest) return null;
    this.released += 1;
    return rest;
  }

  private take(): string | null {
    // The first chunk breaks earlier than the rest, because time-to-first-audio
    // is what the caller actually perceives as latency.
    const maxChars =
      this.released === 0 ? this.firstChunkChars : this.maxChunkChars;
    let searchFrom = 0;

    // Every complete sentence is released, however short. "Sure." synthesizes
    // fine and getting it out early is exactly what keeps the call snappy.
    while (searchFrom < this.buffer.length) {
      const match = SENTENCE_BOUNDARY.exec(this.buffer.slice(searchFrom));
      if (!match) break;
      const boundaryEnd = searchFrom + match.index + match[0].length;
      const candidate = this.buffer.slice(0, boundaryEnd);
      const trimmed = candidate.trim();
      if (!trimmed || ABBREVIATION.test(candidate.trimEnd())) {
        searchFrom = boundaryEnd;
        continue;
      }
      this.buffer = this.buffer.slice(boundaryEnd);
      this.released += 1;
      return trimmed;
    }

    // The first chunk also breaks at a comma. Synthesis runs at about half
    // real time on this CPU, so "Yes, we have several earbuds under three
    // thousand rupees." costs two seconds before the caller hears anything,
    // where "Yes, we have several earbuds," costs one.
    if (this.released === 0) {
      // "،" is the Urdu comma.
      const commas = [
        this.buffer.indexOf(", ", 18),
        this.buffer.indexOf("، ", 18),
      ].filter((index) => index !== -1);
      const comma = commas.length ? Math.min(...commas) : -1;
      if (comma !== -1 && comma < this.maxChunkChars) {
        const candidate = this.buffer.slice(0, comma + 1).trim();
        this.buffer = this.buffer.slice(comma + 1);
        this.released += 1;
        return candidate;
      }
    }

    // No usable sentence end, but the buffer has outgrown a comfortable chunk:
    // break at the last comma or space so synthesis can start anyway.
    if (this.buffer.length > maxChars) {
      const window = this.buffer.slice(0, maxChars);
      const soft = Math.max(window.lastIndexOf(", "), window.lastIndexOf(" "));
      const cut = soft > maxChars * 0.5 ? soft + 1 : maxChars;
      const candidate = this.buffer.slice(0, cut).trim();
      this.buffer = this.buffer.slice(cut);
      this.released += 1;
      return candidate;
    }

    return null;
  }
}

export type SpeechChunk = {
  pcm: Uint8Array;
  /** Rate declared by the server for this response, not a configured guess. */
  sampleRate: number;
};

/**
 * Streams synthesized PCM for one chunk of text. Chunks are yielded as they
 * arrive so playback can begin before synthesis finishes.
 */
/**
 * Yields one chunk per sentence, as the model finishes it, so playback starts
 * on the first sentence rather than after the whole answer is synthesized.
 */
async function* synthesizeLocally(
  spoken: string,
  signal?: AbortSignal,
): AsyncGenerator<SpeechChunk> {
  let model: KokoroModel;
  try {
    model = await loadKokoro();
  } catch (error) {
    logger.warn({ error }, "Kokoro speech model unavailable");
    return;
  }
  const speed = Number(process.env.TTS_SPEED?.trim()) || 1;
  const voice = process.env.TTS_VOICE?.trim() || "af_bella";

  // Drive the splitter ourselves rather than passing a bare string.
  //
  // kokoro-js 1.2.1's string path builds a TextSplitterStream internally and
  // pushes the text but never closes it. Its iterator only stops once closed,
  // so after the buffered sentences drain it awaits a promise nobody resolves
  // and the generator hangs forever - and the trailing partial sentence, which
  // only `close()` flushes, is never spoken at all. Closing it ourselves fixes
  // both, and still yields per sentence so playback starts on the first one.
  const splitter = splitterFactory?.();
  if (!splitter) return;
  splitter.push(spoken);
  splitter.close();

  try {
    for await (const { audio } of model.stream(splitter, { voice, speed })) {
      if (signal?.aborted) return;
      yield {
        pcm: float32ToPcm16(audio.audio),
        // Trust what the model reports; only fall back if it says nothing.
        sampleRate: audio.sampling_rate || KOKORO_SAMPLE_RATE,
      };
    }
  } catch (error) {
    if (!signal?.aborted) logger.warn({ error }, "Kokoro synthesis failed");
  }
}

/**
 * When the speech server cannot be reached, speak with the in-process Kokoro
 * model instead of leaving the caller in silence. Slower, but it answers.
 * TTS_FALLBACK_LOCAL=off disables it.
 */
function fallBackToLocal() {
  return process.env.TTS_FALLBACK_LOCAL?.trim().toLowerCase() !== "off";
}

export async function* synthesizeSpeech(
  text: string,
  { signal, noFallback = false }: { signal?: AbortSignal; noFallback?: boolean } = {},
): AsyncGenerator<SpeechChunk> {
  const spoken = speakableText(text);
  if (!spoken) return;
  if (ttsLocal()) {
    yield* synthesizeLocally(spoken, signal);
    return;
  }
  const baseUrl = ttsBaseUrl();
  if (!baseUrl) return;
  const fallback = !noFallback && fallBackToLocal();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.TTS_API_KEY?.trim()
          ? { authorization: `Bearer ${process.env.TTS_API_KEY.trim()}` }
          : {}),
      },
      body: JSON.stringify({
        model: process.env.TTS_MODEL?.trim() || "tts-1",
        voice: voiceForText(spoken),
        speed: Number(process.env.TTS_SPEED?.trim()) || 1,
        response_format: "pcm",
        input: spoken,
      }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) return;
    logger.warn({ error }, "Speech synthesis request failed");
    if (fallback) yield* synthesizeLocally(spoken, signal);
    return;
  }

  if (!response.ok || !response.body) {
    logger.warn({ status: response.status }, "Speech synthesis request failed");
    if (fallback) yield* synthesizeLocally(spoken, signal);
    return;
  }

  const sampleRate =
    parsePcmSampleRate(response.headers.get("content-type")) ?? ttsSampleRate();

  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value?.byteLength) yield { pcm: value, sampleRate };
    }
  } catch (error) {
    if (!signal?.aborted) logger.warn({ error }, "Speech synthesis stream failed");
  } finally {
    reader.cancel().catch(() => undefined);
  }
}
