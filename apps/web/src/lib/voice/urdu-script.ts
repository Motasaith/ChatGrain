/**
 * Devanagari to Urdu script, for speech-to-text output.
 *
 * Spoken Urdu and Hindi are close enough that Whisper often hears an Urdu
 * caller as Hindi and writes Devanagari, even when asked for Urdu. The words
 * are the same; only the script is wrong. Left as it was, the caller saw
 * Hindi on screen, the model answered in Roman Urdu, and the English voice
 * read that out. Converting the script keeps the whole call in Urdu.
 *
 * Letter by letter, so it is approximate (Urdu spelling is not phonetic), but
 * the result is readable and, more to the point, understood by the model.
 */

/** Mostly Arabic-script letters: Urdu (or Arabic/Persian) text. */
export function isUrduScript(value: string) {
  const arabic =
    value.match(/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g)
      ?.length ?? 0;
  if (!arabic) return false;
  const latin = value.match(/[A-Za-z]/g)?.length ?? 0;
  return arabic >= latin;
}

const CONSONANTS: Record<string, string> = {
  "क": "ک", "ख": "کھ", "ग": "گ", "घ": "گھ", "ङ": "ن",
  "च": "چ", "छ": "چھ", "ज": "ج", "झ": "جھ", "ञ": "ن",
  "ट": "ٹ", "ठ": "ٹھ", "ड": "ڈ", "ढ": "ڈھ", "ण": "ن",
  "त": "ت", "थ": "تھ", "द": "د", "ध": "دھ", "न": "ن",
  "प": "پ", "फ": "پھ", "ब": "ب", "भ": "بھ", "म": "م",
  "य": "ی", "र": "ر", "ल": "ل", "व": "و", "श": "ش",
  "ष": "ش", "स": "س", "ह": "ہ",
  // Precomposed nukta letters.
  "क़": "ق", "ख़": "خ", "ग़": "غ", "ज़": "ز", "फ़": "ف",
  "ड़": "ڑ", "ढ़": "ڑھ", "य़": "ی",
};

/** The same letters written as base + nukta (U+093C). */
const NUKTA: Record<string, string> = {
  "क": "ق", "ख": "خ", "ग": "غ", "ज": "ز", "फ": "ف", "ड": "ڑ", "ढ": "ڑھ",
};

/** Independent vowels at the start of a word. */
const INITIAL_VOWELS: Record<string, string> = {
  "अ": "ا", "आ": "آ", "इ": "ا", "ई": "ای", "उ": "ا", "ऊ": "او",
  "ए": "اے", "ऐ": "اے", "ओ": "او", "औ": "او", "ऋ": "رِ",
};

/** Independent vowels inside a word, after another vowel: "बताओ", "हाइप". */
const MEDIAL_VOWELS: Record<string, string> = {
  "अ": "ا", "आ": "آ", "इ": "ئ", "ई": "ئی", "उ": "ؤ", "ऊ": "ؤ",
  "ए": "ئے", "ऐ": "ئے", "ओ": "ؤ", "औ": "ؤ", "ऋ": "ر",
};

const DIGITS = "०१२३४५६७८९";
const VIRAMA = "्";
const NUKTA_SIGN = "़";

function isDevanagariLetter(char: string | undefined) {
  return Boolean(char && /[ऀ-ॿ]/.test(char));
}

/** Mostly Devanagari letters, so a transcript that needs converting. */
export function isMostlyDevanagari(value: string) {
  const devanagari = value.match(/[ऀ-ॿ]/g)?.length ?? 0;
  if (!devanagari) return false;
  const others = value.match(/[A-Za-z؀-ۿ]/g)?.length ?? 0;
  return devanagari > others;
}

function matra(sign: string, wordEnd: boolean) {
  switch (sign) {
    case "ा": return "ا"; // ा
    case "ि": return ""; // ि, a short vowel Urdu leaves unwritten
    case "ी": return "ی"; // ी
    case "ु": return ""; // ु
    case "ू": return "و"; // ू
    case "े": return wordEnd ? "ے" : "ی"; // े
    case "ै": return wordEnd ? "ے" : "ی"; // ै
    case "ो": return "و"; // ो
    case "ौ": return "و"; // ौ
    case "ृ": return "ر"; // ृ
    default: return null;
  }
}

export function devanagariToUrdu(value: string) {
  const chars = Array.from(value.normalize("NFC"));
  let out = "";
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    const previous = chars[index - 1];
    const next = chars[index + 1];
    const startOfWord = !isDevanagariLetter(previous);
    // A sign is word-final when nothing but nasalisation follows it.
    const after = chars[index + 1] === "ं" || chars[index + 1] === "ँ"
      ? chars[index + 2]
      : chars[index + 1];
    const wordEnd = !isDevanagariLetter(after);

    if (CONSONANTS[char] !== undefined) {
      if (next === NUKTA_SIGN && NUKTA[char]) {
        out += NUKTA[char];
        index += 1;
      } else {
        out += CONSONANTS[char];
      }
      continue;
    }
    const sign = matra(char, wordEnd && chars[index + 1] !== "ं" && chars[index + 1] !== "ँ");
    if (sign !== null) {
      out += sign;
      continue;
    }
    if (INITIAL_VOWELS[char] !== undefined) {
      out += startOfWord ? INITIAL_VOWELS[char] : MEDIAL_VOWELS[char];
      continue;
    }
    if (char === "ं" || char === "ँ") {
      // Anusvara/chandrabindu: nasal "ں" at the end of a word, "ن" inside.
      out += wordEnd ? "ں" : "ن";
      continue;
    }
    if (char === "ः") { out += "ہ"; continue; } // visarga
    if (char === VIRAMA || char === NUKTA_SIGN) continue;
    if (char === "।" || char === "॥") { out += "۔"; continue; }
    const digit = DIGITS.indexOf(char);
    if (digit !== -1) { out += String(digit); continue; }
    if (char === "?") { out += "؟"; continue; }
    if (char === ",") { out += "،"; continue; }
    out += char;
  }
  return out;
}
