// No `server-only` marker here on purpose: this module is imported by the
// standalone voice gateway process, where that package throws because the
// `react-server` export condition is absent.
import { logger } from "@/lib/observability/logger";
import { pcm16ToWav, pcmRms } from "@/lib/voice/audio";
import { CAPTURE_SAMPLE_RATE } from "@/lib/voice/protocol";
import { cleanTranscript } from "@/lib/voice/transcript";
import { devanagariToUrdu, isMostlyDevanagari } from "@/lib/voice/urdu-script";

/** Utterances quieter than this are treated as room noise, never transcribed. */
const SILENCE_RMS = 0.006;

/** Below this the buffer is too short to contain a word. */
const MIN_UTTERANCE_MS = 220;

export function whisperBaseUrl() {
  return process.env.WHISPER_BASE_URL?.trim().replace(/\/+$/, "") || "";
}

export function sttEnabled() {
  return Boolean(whisperBaseUrl());
}

/**
 * The speech service could not be reached or refused the request. Distinct
 * from silence: the caller did speak, and must be told it was not heard,
 * instead of the call quietly going back to "listening" as if they had not.
 */
export class TranscriptionError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "TranscriptionError";
  }
}

/**
 * The language to ask the speech service for, or undefined to let it detect.
 *
 * The browser reports a locale such as "en-US" or "ur-PK", and OpenAI-style
 * services (Groq, OpenAI) accept only the bare language code, so passing the
 * locale through made every request fail with "unsupported language: en-US".
 * Detection is also the better default here: callers move between Urdu and
 * English, and pinning the browser's language transcribed Urdu as English.
 * `WHISPER_LANGUAGE` forces one language (e.g. "ur") when a site needs it.
 */
export function transcriptionLanguage(
  requested: string | undefined,
  { openAiCompatible }: { openAiCompatible: boolean },
) {
  const forced = process.env.WHISPER_LANGUAGE?.trim().toLowerCase();
  // A bare code ("en", "ur") is an explicit choice - a retry after a wrong
  // detection - and is honoured; a browser locale ("en-US") is not.
  const explicit = /^[a-z]{2,3}$/i.test(requested?.trim() ?? "")
    ? requested!.trim().toLowerCase()
    : "";
  const value = forced || explicit || (openAiCompatible ? "" : requested?.trim().toLowerCase());
  if (!value || value === "auto") return undefined;
  const base = value.split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : undefined;
}

/**
 * Transcribes one VAD-endpointed utterance of 16 kHz mono PCM.
 *
 * `partial` requests a faster, lower-quality pass for interim display: it skips
 * the whisper context carry-over so a mid-utterance call cannot poison the
 * final transcription.
 */
/**
 * What Whisper writes when it is given noise instead of speech. On a call
 * these arrive after the caller stops talking, from a television or a room,
 * and each one used to be answered as if it were a question.
 */
const NOISE_TRANSCRIPTS = new Set([
  "", "you", "thank you", "thanks", "thank you very much", "thanks for watching",
  "thank you for watching", "bye", "bye bye", "okay", "ok", "so", "uh", "um",
  "hmm", "music", "applause", "subtitles by the amara org community",
]);

export function isNoiseTranscript(text: string) {
  const plain = text.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  return NOISE_TRANSCRIPTS.has(plain);
}

type VerboseTranscription = {
  text?: string;
  language?: string;
  segments?: Array<{ no_speech_prob?: number; avg_logprob?: number }>;
};

/**
 * True when Whisper's own scores say the clip was not speech: every segment
 * judged probably silent, or decoded with very low confidence.
 */
export function looksLikeNoise(payload: VerboseTranscription) {
  const segments = payload.segments ?? [];
  if (!segments.length) return false;
  const silent = segments.every((segment) => (segment.no_speech_prob ?? 0) > 0.6);
  const meanLogprob =
    segments.reduce((sum, segment) => sum + (segment.avg_logprob ?? 0), 0) /
    segments.length;
  return silent || meanLogprob < -1.1;
}

const LANGUAGE_CODES: Record<string, string> = {
  english: "en", urdu: "ur", hindi: "hi", punjabi: "pa", arabic: "ar",
};

/**
 * Languages a call may be transcribed in (WHISPER_ALLOWED_LANGUAGES, codes,
 * default "en,ur"). Detection on a few seconds of accented English often
 * picks Hindi and writes the words in Devanagari, which nothing downstream can
 * search; such a clip is transcribed again in an allowed language.
 */
export function retryLanguage(detected: string | undefined) {
  const allowed = (process.env.WHISPER_ALLOWED_LANGUAGES?.trim() || "en,ur")
    .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length || !detected) return undefined;
  const code = LANGUAGE_CODES[detected.toLowerCase()] ?? detected.toLowerCase();
  if (allowed.includes(code)) return undefined;
  // Spoken Hindi and Urdu are the same language; only the script differs.
  if ((code === "hi" || code === "pa") && allowed.includes("ur")) return "ur";
  return allowed[0];
}

/** A sentence in Urdu script; Whisper follows the script of its prompt. */
const URDU_SCRIPT_HINT = "یہ گفتگو اردو میں ہے۔";

function withUrduHint(prompt?: string) {
  return prompt?.trim() ? `${prompt.trim()} ${URDU_SCRIPT_HINT}` : URDU_SCRIPT_HINT;
}

/** Urdu is one of the call languages (WHISPER_ALLOWED_LANGUAGES, default en,ur). */
function urduAllowed() {
  return (process.env.WHISPER_ALLOWED_LANGUAGES?.trim() || "en,ur")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .includes("ur");
}

export async function transcribeUtterance(
  pcm: Uint8Array,
  {
    language,
    partial = false,
    signal,
    prompt,
  }: {
    language?: string;
    partial?: boolean;
    signal?: AbortSignal;
    /** Words the speaker is likely to use: the business and product names. */
    prompt?: string;
  } = {},
): Promise<string> {
  const baseUrl = whisperBaseUrl();
  if (!baseUrl) return "";

  const durationMs = (pcm.byteLength / 2 / CAPTURE_SAMPLE_RATE) * 1_000;
  if (durationMs < MIN_UTTERANCE_MS) return "";
  if (pcmRms(pcm) < SILENCE_RMS) return "";

  const path = process.env.WHISPER_TRANSCRIBE_PATH?.trim() || "/inference";
  const wav = pcm16ToWav(pcm, CAPTURE_SAMPLE_RATE);
  const body = new FormData();
  body.append(
    "file",
    new Blob([wav as unknown as BlobPart], { type: "audio/wav" }),
    "utterance.wav",
  );
  const modelName0 = process.env.WHISPER_MODEL_NAME?.trim();
  // OpenAI-style services return per-segment confidence and the detected
  // language with verbose_json; both are needed to drop noise and to catch a
  // wrong language. whisper.cpp keeps the plain format it supports.
  body.append("response_format", modelName0 ? "verbose_json" : "json");
  if (modelName0 && prompt?.trim()) body.append("prompt", prompt.trim().slice(0, 400));

  // whisper.cpp infers the model from how the server was started and accepts
  // `language=auto`. OpenAI-compatible services (Groq, OpenAI) require a model
  // name and reject "auto" - they auto-detect when the field is simply absent.
  const modelName = process.env.WHISPER_MODEL_NAME?.trim();
  if (modelName) body.append("model", modelName);

  // An explicit language (a retry, or WHISPER_LANGUAGE) is used as given.
  const chosen = transcriptionLanguage(language, {
    openAiCompatible: Boolean(modelName),
  });
  if (chosen) body.append("language", chosen);
  else if (!modelName) body.append("language", "auto");

  if (!modelName) {
    body.append("temperature", "0");
    // Each utterance is independent; carrying context across turns is a common
    // source of whisper repeating the previous sentence back.
    body.append("no_context", "true");
  }

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: process.env.WHISPER_API_KEY?.trim()
        ? { authorization: `Bearer ${process.env.WHISPER_API_KEY.trim()}` }
        : undefined,
      body,
      signal:
        signal ?? AbortSignal.timeout(partial ? 4_000 : 30_000),
    });
    if (!response.ok) {
      // The provider's own message names the cause ("unsupported language",
      // "invalid model", an exhausted quota). Without it in the log the only
      // clue was a bare status code.
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      logger.warn(
        { status: response.status, partial, detail },
        "Voice transcription request failed",
      );
      if (partial) return "";
      throw new TranscriptionError(
        `Speech service returned ${response.status}`,
        response.status,
      );
    }
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const payload = (await response.json()) as VerboseTranscription & {
        transcription?: string;
      };
      if (looksLikeNoise(payload)) return "";
      const retry = language ? undefined : retryLanguage(payload.language);
      if (retry && !partial) {
        return transcribeUtterance(pcm, {
          language: retry,
          signal,
          prompt: retry === "ur" ? withUrduHint(prompt) : prompt,
        });
      }
      const text = cleanTranscript(payload.text || payload.transcription || "");
      if (isNoiseTranscript(text)) return "";
      // Judged by the script, not the language label: Whisper can report
      // Urdu, or be told Urdu, and still write Devanagari.
      if (isMostlyDevanagari(text) && urduAllowed()) {
        if (!partial && language !== "ur") {
          return transcribeUtterance(pcm, {
            language: "ur",
            signal,
            prompt: withUrduHint(prompt),
          });
        }
        return devanagariToUrdu(text);
      }
      return text;
    }
    const text = cleanTranscript(await response.text());
    if (isNoiseTranscript(text)) return "";
    return isMostlyDevanagari(text) && urduAllowed() ? devanagariToUrdu(text) : text;
  } catch (error) {
    if (signal?.aborted) return "";
    if (error instanceof TranscriptionError) throw error;
    logger.warn({ error, partial }, "Voice transcription request failed");
    if (partial) return "";
    throw new TranscriptionError("Speech service unreachable");
  }
}
