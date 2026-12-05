// No `server-only` marker here on purpose: this module is imported by the
// standalone voice gateway process, where that package throws because the
// `react-server` export condition is absent.
import { logger } from "@/lib/observability/logger";
import { pcm16ToWav, pcmRms } from "@/lib/voice/audio";
import { CAPTURE_SAMPLE_RATE } from "@/lib/voice/protocol";
import { cleanTranscript } from "@/lib/voice/transcript";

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
  const value = forced || (openAiCompatible ? "" : requested?.trim().toLowerCase());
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
export async function transcribeUtterance(
  pcm: Uint8Array,
  {
    language,
    partial = false,
    signal,
  }: { language?: string; partial?: boolean; signal?: AbortSignal } = {},
) {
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
  body.append("response_format", "json");

  // whisper.cpp infers the model from how the server was started and accepts
  // `language=auto`. OpenAI-compatible services (Groq, OpenAI) require a model
  // name and reject "auto" - they auto-detect when the field is simply absent.
  const modelName = process.env.WHISPER_MODEL_NAME?.trim();
  if (modelName) body.append("model", modelName);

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
      const payload = (await response.json()) as {
        text?: string;
        transcription?: string;
      };
      return cleanTranscript(payload.text || payload.transcription || "");
    }
    return cleanTranscript(await response.text());
  } catch (error) {
    if (signal?.aborted) return "";
    if (error instanceof TranscriptionError) throw error;
    logger.warn({ error, partial }, "Voice transcription request failed");
    if (partial) return "";
    throw new TranscriptionError("Speech service unreachable");
  }
}
