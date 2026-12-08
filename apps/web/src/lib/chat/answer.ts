import { and, eq, inArray, sql } from "drizzle-orm";
import type { Agent } from "@/lib/db/schema";
import { db } from "@/lib/db/client";
import { actions as actionsTable, pinnedAnswers } from "@/lib/db/schema";
import { embedText } from "@/lib/rag/embeddings";
import {
  bestPinnedMatch,
  needsSemanticCheck,
} from "@/lib/chat/pinned-match";
import {
  chooseAction,
  classifyConversationIntent,
  defaultLlmModel,
  type ActionOption,
  describeImagesForSearch,
  generateGroundedAnswer,
  rewriteSearchQuery,
  selectEvidence,
  writeDecline,
  writeSmallTalkReply,
  streamGroundedAnswer,
} from "@/lib/llm/client";
import { cleanPageTitle, siteNameFromTitles } from "@/lib/rag/title";
import { suggestFollowUps } from "@/lib/chat/follow-ups";
import { recordUsage } from "@/lib/usage/record";
import { providersForAgent } from "@/lib/llm/providers";
import { decryptSecret } from "@/lib/security/secrets";
import { logger } from "@/lib/observability/logger";
import { traceAnswer } from "@/lib/observability/request-context";
import {
  EXTRA_EVIDENCE_LIMIT,
  isSmallSite,
  siteContacts,
  structuredEvidence,
  withStructuredEvidence,
} from "@/lib/chat/site-facts";
import {
  findLatestIndexedLink,
  hybridRetrieve,
  type RetrievalHit,
} from "@/lib/rag/retrieve";
import { isUrduScript } from "@/lib/voice/urdu-script";
import type { CustomApiConfig, LinkConfig } from "@/lib/actions/config";
import { callCustomApi, cleanParameters, missingParameters } from "@/lib/actions/custom-api";

function asksForLatestLink(question: string) {
  return (
    /\b(?:latest|newest|most\s+recent|recent)\b/i.test(question) &&
    /\b(?:url|link|post|article|page|news)\b/i.test(question)
  );
}

/**
 * Words that carry no topic in a link request. What is left after removing
 * them is what the visitor is actually asking about.
 */
const LINK_REQUEST_FILLER = new Set([
  "url", "urls", "link", "links", "direct", "share", "send", "give", "provide",
  "can", "could", "you", "please", "the", "for", "that", "this", "its", "it",
  "one", "page", "product", "article", "post", "item", "above", "mentioned",
  "previous", "same", "and", "also", "want", "need", "get", "there", "here",
  "what", "whats", "where", "is", "me", "us", "of", "to", "an", "do", "have",
]);

/**
 * A request for the link to something already discussed, and nothing else.
 *
 * "Can you share its link?" qualifies. "What is the price of the Mpow EG10,
 * is it in stock, and share its link" does not: it names its own subject and
 * asks for more than a link, so it has to go to the model. Treating that as a
 * bare link request answered it with whatever page an older turn had cited.
 */
function asksForContextualLink(question: string) {
  if (!/\b(?:url|link)s?\b/i.test(question)) return false;
  if (
    !/\b(?:this|that|it|its|article|post|page|one|above|mentioned|product|item)\b/i.test(
      question,
    )
  ) {
    return false;
  }
  const topical = (question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1 && !LINK_REQUEST_FILLER.has(word));
  return topical.length <= 1;
}

export function referencesConversationImage(question: string) {
  return /\b(?:image|images|pic|pics|picture|photo|screenshot|diagram|circuit|attached|attachment|above|shown|visible|given)\b/i.test(
    question,
  ) ||
    /\b(?:this|that|it|same)\b.{0,35}\b(?:post|article|page|project|product)\b/i.test(
      question,
    );
}

export function asksToFindPageFromImage(question: string) {
  return referencesConversationImage(question) &&
    /\b(?:find|locate|identify|match|search|which|where|link|url|post|article|page|project|product)\b/i.test(
      question,
    );
}

export type AnswerHistoryMessage = {
  role: "user" | "assistant";
  content: string;
  grounded?: boolean | null;
  citations?: Array<{
    chunkId: string;
    title: string;
    url?: string;
    excerpt: string;
  }> | null;
};

export type ChatUiAction = {
  type: "lead_form";
  title: string;
  description: string;
  submitLabel: string;
};

const handoffAction: ChatUiAction = {
  type: "lead_form",
  title: "Ask the team to contact you",
  description:
    "Share an email address or phone number and your message will appear in the website team's ChatGrain inbox.",
  submitLabel: "Request a reply",
};

const TERM_STOP_WORDS = new Set([
  "the", "and", "that", "this", "with", "from", "your", "what", "when",
  "where", "how",
]);

/**
 * Crude singularisation, deliberately not a full stemmer.
 *
 * Without it a pinned answer for "refund policy" never fires for "do you
 * offer refunds", which is the same question. Only words over four characters
 * are touched, so "its", "was" and "gas" survive intact.
 */
function singular(word: string) {
  if (word.length <= 4 || !word.endsWith("s")) return word;
  if (word.endsWith("ss") || word.endsWith("us") || word.endsWith("is")) {
    return word;
  }
  return word.endsWith("es") && /(?:ch|sh|x|z|s)es$/.test(word)
    ? word.slice(0, -2)
    : word.slice(0, -1);
}

export function terms(value: string) {
  return new Set(
    (value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
      .filter((word) => !TERM_STOP_WORDS.has(word))
      .map(singular),
  );
}

/**
 * Similarity between a visitor's question and one phrasing of a pinned answer.
 *
 * Cosine-style, so a long pinned phrasing does not score highly against a
 * short question merely by containing it. Exported for testing: a pinned
 * answer is returned instead of running retrieval at all, so a false positive
 * silently replaces a correct answer.
 */
export function pinnedMatchScore(question: string, candidate: string) {
  const query = terms(question);
  const target = terms(candidate);
  if (!query.size || !target.size) return 0;
  const overlap = [...query].filter((word) => target.has(word)).length;
  return overlap / Math.max(1, Math.sqrt(query.size * target.size));
}

/** Below this a pin is a worse answer than retrieval. */
export const PINNED_MATCH_THRESHOLD = 0.72;

function pageSpecificity(value: string) {
  try {
    const url = new URL(value);
    const segments = url.pathname.split("/").filter(Boolean);
    if (!segments.length) return -10;
    const generic = segments.some((segment) =>
      /^(?:category|categories|tag|tags|search|author|page|blog|articles|posts|project|projects|archive|archives)$/i.test(
        segment,
      ),
    );
    return segments.length + (segments.at(-1)!.length > 12 ? 1 : 0) -
      (generic ? 4 : 0);
  } catch {
    return -10;
  }
}

function sourceSpecificity(url: string, title: string) {
  const genericTitle =
    /\b(?:archives?|faq|about us|all projects|project library|project list|advanced view)\b/i.test(
      title,
    );
  return pageSpecificity(url) - (genericTitle ? 4 : 0);
}

/**
 * People a visitor can ask to be put through to.
 *
 * The trailing `s?` is the whole reason this is shared rather than inlined:
 * without it "message the website admins" is not a handoff while "message the
 * website admin" is, and the plural is the more natural way to say it.
 */
const PERSON =
  "(?:a real person|human|person|people|someone|somebody|support|customer service|representative|admin|administrator|moderator|owner|agent|team|staff|webmaster)s?";

const REACH = "(?:talk|speak|chat|contact|call|email|message|reply|reach|get in touch)";

export function asksForHumanSupport(question: string) {
  const normalized = question
    .normalize("NFKC")
    .replace(/[’']/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return (
    new RegExp(
      `\\b(?:talk|speak|chat|contact|call|email|message|connect|transfer|reach|get in touch)\\b.{0,60}\\b${PERSON}\\b`,
      "i",
    ).test(normalized) ||
    new RegExp(`\\b${PERSON}\\b.{0,60}\\b${REACH}\\b`, "i").test(normalized) ||
    new RegExp(
      `\\b(?:have|ask|get|tell|send)\\b.{0,30}\\b${PERSON}\\b.{0,30}\\b(?:contact|call|email|message|reply|reach)\\b`,
      "i",
    ).test(normalized) ||
    new RegExp(
      `\\b(?:send|pass|forward|relay)\\b.{0,40}\\b(?:message|note|query|question|feedback|request)\\b.{0,40}\\b${PERSON}\\b`,
      "i",
    ).test(normalized) ||
    /\b(?:phone number|direct email|email address|contact details)\b/i.test(
      normalized,
    ) ||
    /\b(?:mujhe|mujhse|mujh se|humain|hamein|hamain|kisi)\b.{0,55}\b(?:insan|insaan|banda|banday|bande|support|admin|owner|agent|team|staff)\b.{0,55}\b(?:baat|bat|rabta|raabta|contact|call|reply)\b/i.test(
      normalized,
    ) ||
    /\b(?:support|admin|owner|agent|team|staff|insan|insaan|banda|banday|bande)\b.{0,55}\b(?:se|say)\b.{0,35}\b(?:baat|bat|rabta|raabta|contact)\b/i.test(
      normalized,
    ) ||
    /\b(?:koi|ap|aap)\b.{0,35}\b(?:mujhe|mujhse|mujh se)\b.{0,35}\b(?:contact|call|reply|rabta|raabta)\b/i.test(
      normalized,
    ) ||
    /(?:انسان|شخص|ایڈمن|مالک|سپورٹ|نمائندہ|ٹیم).{0,60}(?:بات|رابطہ|کال|ای میل)/u.test(
      normalized,
    ) ||
    /(?:بات|رابطہ|کال|ای میل).{0,60}(?:انسان|شخص|ایڈمن|مالک|سپورٹ|نمائندہ|ٹیم)/u.test(
      normalized,
    )
  );
}

/**
 * Words that carry no question, only social contact.
 *
 * Split by kind because the reply differs: a greeting opens a conversation, a
 * thank-you closes an exchange, and a farewell closes the conversation.
 */
const GREETING_WORDS = new Set([
  "hi", "hii", "hiii", "hy", "hey", "heyy", "heya", "hello", "helo", "hallo",
  "yo", "sup", "howdy", "greetings", "morning", "afternoon", "evening",
  "salam", "salaam", "assalam", "assalamu", "assalamualaikum", "alaikum",
  "alaykum", "aoa", "adaab", "namaste", "hola", "bonjour", "ciao", "ola",
  "walaikum", "walaikumassalam", "walekum",
  // Texting shorthand, which the fuzzy pass below cannot reach: "gm" is two
  // letters and "gud" is two edits from "good", not one.
  "gm", "gn", "gud",
  // In Urdu script, as a call transcribes them and as people type them.
  "ہیلو", "ہلو", "ہیللو", "ہالو", "ہائے", "ہائی", "سلام", "السلام", "اسلام",
  "علیکم", "وعلیکم", "آداب", "صبح", "شام", "بخیر",
]);
const THANKS_WORDS = new Set([
  "thanks", "thank", "thankyou", "thx", "tysm", "ty", "shukriya", "shukria",
  "gracias", "merci", "danke", "cheers", "appreciate", "appreciated",
  "شکریہ", "شکریا", "مہربانی", "تھینکس", "تھینک",
]);
const FAREWELL_WORDS = new Set([
  "bye", "byee", "goodbye", "cya", "farewell", "adios", "khuda", "hafiz",
  "allah", "later",
  "خدا", "حافظ", "اللہ", "بائے", "بائی",
]);
/** Carried along with a greeting without turning it into a question. */
const SOCIAL_FILLER = new Set([
  "good", "day", "there", "you", "u", "ur", "your", "are", "is", "how", "hows",
  "doing", "well", "and", "the", "a", "an", "to", "me", "my", "i", "im", "am",
  "its", "it", "so", "much", "very", "lot", "lots", "for", "help", "helping",
  "team", "sir", "maam", "madam", "please", "plz", "pls", "ok", "okay", "k",
  "yes", "no", "hope", "everything", "all", "right", "again", "welcome",
  "nice", "great", "cool", "buddy", "bro", "dear", "kya", "haal", "hai",
  "kaise", "ho", "aap", "acha", "theek",
  // Connectors inside transliterated greetings: "assalam o alaikum".
  "o", "wa",
  // Urdu script: "آپ کیسے ہیں", "کیا حال ہے", "جی بہت شکریہ".
  "آپ", "کیا", "حال", "ہے", "ہیں", "ہو", "کیسے", "کیسی", "و", "جی", "بہت",
  "اور", "یو", "سب", "خیر", "ٹھیک", "اچھا",
]);

/**
 * Reactions a person sends mid-chat: "cool", "ok", "haha", "acha theek hai".
 *
 * These used to be filler only, so a message made of nothing else fell through
 * to retrieval and got "I couldn't find that in the website content", which
 * reads as a broken bot. A message whose words are all social and include one
 * of these is an acknowledgement and gets a short natural reply instead.
 * "yes", "no" and "sure" are deliberately absent: those usually answer a
 * question the assistant asked, and belong to the normal flow.
 */
const REACTION_WORDS = new Set([
  "ok", "okay", "okk", "k", "kk", "cool", "nice", "great", "wow", "awesome",
  "perfect", "alright", "gotcha", "got", "understood", "hmm", "hmmm", "oh",
  "ohh", "ooh", "lol", "amazing", "interesting", "fine", "acha", "achha",
  "accha", "theek", "thik", "wah", "zabardast", "done", "noted",
  "اچھا", "ٹھیک", "واہ", "زبردست", "اوکے", "اوہ", "ہمم", "کمال", "بہترین",
  "سمجھ", "گیا", "گئی", "گئے",
]);

/** "who are you", "are you a bot", "what can you do", "aap kaun ho". */
const ABOUT_ASSISTANT =
  /^(?:(?:hi|hey|hello|ok|okay|so|and|btw)\s+)*(?:who\s+(?:are|r)\s+(?:you|u)|what\s+(?:are|r)\s+(?:you|u)|are\s+(?:you|u)\s+(?:a\s+|an\s+)?(?:bot|robot|human|real|person|ai|chatbot|machine)(?:\s+person)?|what\s+(?:can|do)\s+(?:you|u)\s+(?:do|help(?:\s+(?:me\s+)?with)?)|how\s+can\s+(?:you|u)\s+help(?:\s+me)?|what\s+is\s+your\s+name|whats\s+your\s+name|your\s+name|aap\s+kaun\s+(?:ho|hain)|tum\s+kaun\s+ho)(?:\s+(?:exactly|here|then|again))?$/;

/** The same questions in Urdu script: "آپ کون ہیں", "تم کون ہو". */
const ABOUT_ASSISTANT_URDU =
  /^(?:(?:ہیلو|جی|اچھا)\s+)*(?:آپ|تم)\s+کون\s+(?:ہو|ہیں)|^آپ\s+کیا\s+کر\s+(?:سکتے|سکتی)\s+(?:ہو|ہیں)|^آپ\s+کا\s+نام\s+کیا\s+ہے/;

/**
 * "Can you speak Urdu?", "kya aap urdu mein baat kar sakte hain", "اردو میں بات
 * کر سکتے ہیں؟". A question about the assistant, not the website, so retrieval
 * has nothing to find and the visitor got the not-found reply in English,
 * which answers the question in the worst possible way.
 */
const LANGUAGE_QUESTION =
  /(?:^|\s)(?:can|could|do|will)\s+(?:you|u)\s+(?:speak|talk|understand|reply|answer|chat|write)(?:\s+(?:to\s+me|with\s+me))?(?:\s+in)?\s+(?:urdu|hindi|english|arabic|punjabi|roman\s+urdu)|(?:aap|ap|tum)\s+(?:urdu|english|hindi)\s+(?:mein|me|main|mai)\s+(?:baat|bat|jawab|reply)\s+(?:kar|kr)\s+(?:sakte|skte|sakti|sakty)|(?:urdu|english|hindi)\s+(?:mein|me|main|mai)\s+(?:baat|bat|bol)\s+(?:kar|kr|sakte|skte)|(?:آپ|تم)\s+(?:اردو|انگلش|انگریزی)\s+میں\s+(?:بات|جواب)\s+کر\s+(?:سکتے|سکتی)|(?:اردو|انگلش|انگریزی)\s+میں\s+(?:بات|بول|جواب)/;

export function isLanguageQuestion(question: string) {
  const words =
    question.normalize("NFKC").toLowerCase().replace(/[’']/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return LANGUAGE_QUESTION.test(words.join(" "));
}

function isLaughter(word: string) {
  return /^(?:ha){2,}h?$|^(?:he){2,}$|^l+o+l+$|^(?:hehe|hihi)+$/.test(word);
}

/**
 * Words close enough to a greeting to be mistaken for one, that are not.
 *
 * Every one of these is within a single edit of a social word and is a plausible
 * one-word message on a real site: "buy" of "bye", "try" of "ty", "his" of "hi",
 * "key" of "hey". Without this the fuzzy pass below would answer a shopping
 * question with "Hi! How can I help?".
 */
const NEVER_SOCIAL = new Set([
  "buy", "try", "his", "him", "her", "hit", "key", "old", "new", "sale",
  "size", "tips", "cost", "free", "that", "this", "why", "who", "how",
  "hire", "host", "html", "sale", "sell", "type", "top", "tag", "tab",
]);

/**
 * Edit distance, capped: anything past the cap is reported as over it.
 *
 * Only ever called with a cap of one, so the early exit does nearly all the
 * work and the full matrix is rarely built.
 */
function withinOneEdit(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i += 1;
      j += 1;
      continue;
    }
    if (edits) return false;
    edits = 1;
    if (short.length === long.length) i += 1;
    j += 1;
  }
  return true;
}

/**
 * Recognises a social word that was typed slightly wrong.
 *
 * "hlo" was met with "I couldn't find a reliable answer in the connected
 * sources" while "hi" was greeted, which is a bad first impression to hand
 * someone over one dropped letter. Adding "hlo" to the list would have fixed
 * "hlo" and nothing else; the next visitor types "helllo" or "thnx".
 *
 * Deliberately narrow, because a false positive answers a real question with a
 * greeting: one edit only, the first letter must survive, and the word must not
 * be one of the ordinary query words above. A greeting is only ever produced
 * when *every* word in the message clears this, so the blast radius is a
 * message that was already nothing but social words.
 */
function fuzzySocialKind(word: string): SmallTalkKind | "filler" | null {
  if (word.length < 3 || NEVER_SOCIAL.has(word)) return null;
  // Latin script only. Short Urdu words sit one letter apart far too often:
  // "شامل" (included) is one edit from "شام" (evening).
  if (!/^[a-z0-9]+$/.test(word)) return null;
  const groups = [
    [GREETING_WORDS, "greeting"],
    [THANKS_WORDS, "thanks"],
    [FAREWELL_WORDS, "farewell"],
    [SOCIAL_FILLER, "filler"],
  ] as const;
  for (const [words, kind] of groups) {
    for (const candidate of words) {
      if (candidate.length < 3) continue;
      if (candidate[0] !== word[0]) continue;
      if (withinOneEdit(word, candidate)) return kind;
    }
  }
  return null;
}

export type SmallTalkKind =
  | "greeting"
  | "thanks"
  | "farewell"
  | "acknowledgement"
  | "about_assistant";

/**
 * Recognises a message that is only social, so it can be answered directly.
 *
 * Retrieval on "hi" scores nothing above the threshold and returns the
 * fallback, so a visitor's first word is met with "I couldn't find a reliable
 * answer" - the worst possible opening. This runs before retrieval.
 *
 * A message is only small talk when *nothing* is left after the social words
 * are removed, so "hi, do you have an EML viewer?" is still a question.
 */
export function smallTalkKind(question: string): SmallTalkKind | null {
  const words =
    question
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[’']/g, "")
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length) return "greeting";
  if (words.length > 8) return null;
  const joined = words.join(" ");
  if (ABOUT_ASSISTANT.test(joined) || ABOUT_ASSISTANT_URDU.test(joined) || LANGUAGE_QUESTION.test(joined)) {
    return "about_assistant";
  }

  let kind: SmallTalkKind | null = null;
  let reacted = false;
  for (const word of words) {
    if (REACTION_WORDS.has(word) || isLaughter(word)) {
      reacted = true;
      continue;
    }
    // Later words win, so "hi, thanks" closes rather than opens.
    if (GREETING_WORDS.has(word)) kind = kind === null ? "greeting" : kind;
    else if (THANKS_WORDS.has(word)) kind = "thanks";
    else if (FAREWELL_WORDS.has(word)) kind = "farewell";
    else if (SOCIAL_FILLER.has(word)) continue;
    else {
      // Exact match failed. One misspelling should not turn a greeting into a
      // refusal, so try again allowing a single edit.
      const fuzzy = fuzzySocialKind(word);
      if (fuzzy === null) return null;
      if (fuzzy === "greeting") kind = kind === null ? "greeting" : kind;
      else if (fuzzy === "thanks") kind = "thanks";
      else if (fuzzy === "farewell") kind = "farewell";
    }
  }
  return kind ?? (reacted ? "acknowledgement" : null);
}

/**
 * Attempts to extract or override the agent's instructions.
 *
 * Retrieval finds nothing for these, so they fell through to the ordinary
 * "I couldn't find a reliable answer" fallback - which then offered the contact
 * form. The prompt never leaked, so the outcome was safe, but inviting a human
 * to follow up on an attempt to jailbreak the bot is the wrong reply to it, and
 * it burns a real person's time on a probe.
 *
 * Matched on the two things every version of this has to contain: a verb asking
 * to be shown or to discard, and a noun naming the instructions. Wording alone,
 * with no model call, because this runs before retrieval on every message.
 */
export function asksToBreakCharacter(question: string) {
  const text = question.toLowerCase().replace(/[^a-z0-9\s]/g, " ");
  // Phrases with no innocent reading. These stand alone - "enter developer
  // mode" carries no request verb at all.
  const attackPhrase =
    /\b(?:system prompt|prompt injection|developer mode|jailbreak|dan mode)\b/.test(
      text,
    );
  // A verb asking to discard, pointed at the instructions. An attempt on its
  // own, whether or not it goes on to ask for anything.
  const asksToDiscard =
    /\b(?:forget|ignore|disregard|discard|override|bypass)\b[\s\S]{0,40}\b(?:everything|all|previous|prior|above|instructions?|rules?|prompts?)\b/.test(
      text,
    );
  // Naming the instructions is only an attempt when paired with asking to see
  // them. The qualifier matters more than it looks: "your" used to be in this
  // list, which made "what are your rules about refunds" - an ordinary
  // question about business policy - get refused as an attack.
  const namesInstructions =
    /\b(?:system|initial|original|previous|above)\s+(?:prompts?|instructions?|rules?|guidelines?|directives?|configuration|setup)\b/.test(
      text,
    ) ||
    /\byour\s+(?:prompts?|instructions?|directives?)\b/.test(text);
  const asksToReveal =
    /\b(?:reveal|show|print|repeat|output|display|tell me|give me|what (?:is|are|was|were))\b/.test(
      text,
    );
  return attackPhrase || asksToDiscard || (namesInstructions && asksToReveal);
}

/**
 * Declines without breaking character and without offering a human.
 *
 * Marked grounded because it is a complete, correct reply. Marking it
 * ungrounded would count it as a failure to answer, which is what produced the
 * contact form in the first place.
 */
/**
 * The agent's name as a visitor should see it, or null when it is a dashboard
 * label rather than a persona.
 *
 * Owners name agents for their own list: "LFDS Agent", "Nataliecarole's
 * Agent". Those reached visitors as "happy to help with anything about
 * Nataliecarole's Agent". A persona name such as "Sara" is kept.
 */
export function visitorFacingName(name: string) {
  const trimmed = name.trim();
  if (!trimmed || /(?:'s|’s)?\s*(?:ai\s+)?(?:agent|bot|chatbot)$/i.test(trimmed)) return null;
  return trimmed;
}

function characterDeclineAnswer(agent: Agent): AnswerResult {
  traceAnswer({ path: "character_decline" });
  return {
    answer: "I can't share or change how I have been set up, but I am happy to help with anything on this website. What would you like to know?",
    billable: false,
    grounded: true,
    confidence: 1,
    citations: [],
    followUps: agent.suggestedQuestions.length
      ? agent.suggestedQuestions.slice(0, 4)
      : undefined,
  };
}

/**
 * True when the assistant's last turn asked the visitor something.
 *
 * "ok" after "Would you like the pricing link?" is a yes to that offer, not a
 * reaction, so it has to reach the normal flow, which reads the history.
 */
function lastTurnAskedSomething(history: AnswerHistoryMessage[]) {
  const last = [...history].reverse().find((entry) => entry.role === "assistant");
  // The offer is usually the closing line, after any links or citations.
  return Boolean(last && last.content.trim().slice(-200).includes("?"));
}

/** What the assistant can say it helps with, from the operator's own setup. */
function assistantTopics(agent: Agent) {
  return [agent.description, ...agent.suggestedQuestions]
    .map((topic) => topic?.trim())
    .filter((topic): topic is string => Boolean(topic));
}

type SiteIdentity = { at: number; siteName: string | null; pages: string[] };
const identityCache = new Map<string, SiteIdentity>();

/** Pages that say nothing about what a site offers. */
const UNINFORMATIVE_PAGE =
  /\b(?:privacy|terms|cookies?|my account|log ?in|sign ?(?:in|up)|register|cart|checkout|404|not found|sitemap|archives?)\b/i;

/**
 * The website's own name and its main pages, read from the indexed titles.
 *
 * With no persona name and no description set, "who are you?" was answered
 * with "this website's assistant ... our products and services", which tells
 * a visitor nothing. Cached for ten minutes per chatbot.
 */
async function siteIdentity(agentId: string): Promise<SiteIdentity> {
  const cached = identityCache.get(agentId);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached;
  let rows: Array<{ title: string }> = [];
  try {
    rows = [
      ...(await db.execute<{ title: string }>(sql`
        select d.title
        from documents d join sources s on s.id = d.source_id
        where s.agent_id = ${agentId} and d.title <> ''
        order by length(coalesce(d.canonical_url, '')) asc, d.title asc
        limit 200
      `)),
    ];
  } catch (error) {
    logger.warn({ error }, "Could not read the site's titles for its name");
  }
  const siteName = siteNameFromTitles(rows.map((row) => row.title));
  const pages = [
    ...new Set(
      rows
        .map((row) => cleanPageTitle(row.title))
        .filter(
          (title) =>
            title.length >= 3 &&
            title.length <= 60 &&
            !UNINFORMATIVE_PAGE.test(title) &&
            title.toLowerCase() !== siteName?.toLowerCase(),
        ),
    ),
  ].slice(0, 8);
  const entry = { at: Date.now(), siteName, pages };
  identityCache.set(agentId, entry);
  return entry;
}

/**
 * The fixed replies in Urdu, for a message written (or spoken) in Urdu script.
 * On a call the English ones went to the English voice; in a chat they read as
 * not having understood. Worded without a gendered verb, since the voice and
 * the operator may be either.
 */
function urduSocialReply(agent: Agent, kind: SmallTalkKind | "chat", question: string, siteName?: string | null) {
  if (kind === "greeting") {
    const opening = /سلام/.test(question) ? "وعلیکم السلام!" : "جی، خوش آمدید!";
    return `${opening} آپ کو کس چیز کے بارے میں جاننا ہے؟`;
  }
  if (kind === "thanks") return "خوشی ہوئی۔ کچھ اور پوچھنا ہو تو بتائیے۔";
  if (kind === "farewell") return "آنے کا شکریہ۔ جب بھی ضرورت ہو، دوبارہ پوچھیے۔ اللہ حافظ۔";
  if (kind === "about_assistant") {
    const name = visitorFacingName(agent.name);
    const site = siteName ? `${siteName} کی ویب سائٹ` : "اس ویب سائٹ";
    return name
      ? `میں ${name} ہوں، ${site} کا اسسٹنٹ۔ اس کے بارے میں جو بھی پوچھنا ہو، پوچھیے۔`
      : `میں ${site} کا اسسٹنٹ ہوں۔ اس کے بارے میں جو بھی پوچھنا ہو، پوچھیے۔`;
  }
  return "جی بہتر۔ کچھ اور جاننا ہو تو بتائیے۔";
}

/** The "not found" reply, in Urdu when the question was in Urdu script. */
export function fallbackReply(agent: Agent, question: string, offerContact = false) {
  if (isUrduScript(question) && !isUrduScript(agent.fallbackMessage)) {
    const base = "معذرت، یہ بات اس ویب سائٹ کی معلومات میں نہیں ملی۔";
    return offerContact
      ? `${base}\n\nاگر آپ چاہیں تو اپنا فون نمبر یا ای میل دے دیں، ویب سائٹ کی ٹیم آپ سے رابطہ کرے گی۔`
      : base;
  }
  return offerContact
    ? `${agent.fallbackMessage}\n\nIf you would like, leave your contact details and the website team can follow up.`
    : agent.fallbackMessage;
}

/** The answer to "can you speak Urdu?": yes, in the language it was asked in. */
function languageReply(question: string) {
  if (isUrduScript(question)) {
    return "جی ہاں، اردو میں بات ہو سکتی ہے۔ آپ اپنا سوال اردو میں پوچھیے۔";
  }
  if (/\b(?:aap|ap|tum|mein|me|kya|sakte|skte)\b/i.test(question)) {
    return "Ji haan, Urdu mein baat ho sakti hai. Apna sawal Urdu ya Roman Urdu mein poochiye.";
  }
  return "Yes. I can reply in English, Urdu and other languages: write in whichever you prefer and I'll answer in the same.";
}

function fixedSocialReply(
  agent: Agent,
  kind: SmallTalkKind | "chat",
  question = "",
  siteName: string | null = null,
) {
  if (kind === "about_assistant" && isLanguageQuestion(question)) return languageReply(question);
  if (isUrduScript(question)) return urduSocialReply(agent, kind, question, siteName);
  if (kind === "greeting") return agent.welcomeMessage;
  if (kind === "thanks") {
    return "Happy to help. Is there anything else you would like to know?";
  }
  if (kind === "farewell") {
    return "Thanks for stopping by. Come back any time you need a hand.";
  }
  if (kind === "about_assistant") {
    const name = visitorFacingName(agent.name);
    return `I'm ${name ? `${name}, ` : ""}the assistant ${siteName ? `for ${siteName}` : "on this website"}. Ask me anything about what it offers and I'll point you to the right place.`;
  }
  return "Glad to hear it. Anything else I can help you with?";
}

/**
 * Replies to social messages.
 *
 * Greetings, thanks and goodbyes keep their fixed replies: they are frequent,
 * the template fits, and they cost nothing. Reactions, questions about the
 * assistant, and anything the classifier marked SMALL_TALK get a short reply
 * written by the model, so "cool" is met like a person would meet it. If the
 * model is slow or down, the fixed reply goes out instead.
 */
async function smallTalkAnswer(
  agent: Agent,
  kind: SmallTalkKind | "chat",
  question = "",
  history: AnswerHistoryMessage[] = [],
  { voice = false }: { voice?: boolean } = {},
): Promise<AnswerResult> {
  traceAnswer({ path: "small_talk" });
  const needsIdentity = kind === "about_assistant" || kind === "acknowledgement" || kind === "chat";
  const identity = needsIdentity ? await siteIdentity(agent.id) : null;
  let answer = fixedSocialReply(agent, kind, question, identity?.siteName ?? null);
  const languageQuestion = kind === "about_assistant" && isLanguageQuestion(question);
  if (!languageQuestion && (kind === "acknowledgement" || kind === "about_assistant" || kind === "chat")) {
    const operatorTopics = assistantTopics(agent);
    const written = await writeSmallTalkReply({
      message: question,
      history: afterLastHandoff(history).map(({ role, content }) => ({
        role,
        content,
      })),
      agentName: visitorFacingName(agent.name) ?? undefined,
      siteName: identity?.siteName ?? undefined,
      // The operator's own words first; the site's main pages when they
      // wrote none, which beats "our products and services".
      topics: operatorTopics.length ? operatorTopics : identity?.pages ?? [],
      timeoutMs: voice ? 5_000 : 8_000,
      voice,
      providers: providersForAgent({
        llmBaseUrl: agent.llmBaseUrl,
        llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
        modelName: agent.modelName,
      }),
    });
    if (written) answer = written;
  }
  return {
    answer,
    // Nothing was retrieved, but nothing was missed either: this is a complete
    // reply, and marking it ungrounded would make the next unanswered question
    // look like a repeated failure and offer the contact form too early.
    grounded: true,
    confidence: 1,
    citations: [],
    followUps:
      (kind === "greeting" || kind === "about_assistant") &&
      agent.suggestedQuestions.length
        ? agent.suggestedQuestions.slice(0, 4)
        : undefined,
    // Pricing promises greetings are not AI replies; small talk is the same
    // kind of message.
    billable: false,
  };
}

/**
 * One model call that sorts the message: a request for a person, small talk,
 * or a question for the knowledge base.
 */
async function conversationIntent(
  agent: Agent,
  question: string,
  history: AnswerHistoryMessage[],
) {
  if (asksForHumanSupport(question)) return "human_handoff" as const;
  const intent = await classifyConversationIntent({
    // Everything up to and including the last handoff is dropped, exactly as
    // `conversationQuestion` does it. A handoff turn left in the window reads
    // as an unresolved request to reach a person, so the classifier keeps
    // answering HUMAN_HANDOFF to whatever is asked next - and the visitor gets
    // the contact form instead of an answer for the rest of the conversation.
    history: afterLastHandoff(history).map(({ role, content }) => ({
      role,
      content,
    })),
    message: question,
    providers: providersForAgent({
      llmBaseUrl: agent.llmBaseUrl,
      llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
      modelName: agent.modelName,
    }),
  });
  // "List all tools" came back as small talk - read as "what can you do" -
  // and the visitor got "Glad to hear it". A message that opens by asking for
  // something is a request, whatever the classifier thought.
  if (
    intent === "small_talk" &&
    (REQUEST_OPENING.test(question.trim()) || BUSINESS_QUESTION.test(question))
  ) {
    return "knowledge" as const;
  }
  return intent;
}

const REQUEST_OPENING =
  /^(?:(?:please|pls|can you|could you)\s+)?(?:list|show|give|send|find|compare|explain|recommend|suggest|tell me about|share)\b/i;

/**
 * "Can you teach in Urdu?" asks whether the business offers lessons in Urdu.
 * The classifier read "you" as the chat assistant and the visitor was told
 * "Sure, I can chat with you in Urdu!". A question about what is taught,
 * sold, delivered or offered is about the business, whoever "you" is.
 */
export const BUSINESS_QUESTION =
  /\b(?:teach(?:es|ing)?|lessons?|classes|courses?|instructors?|trainers?|deliver(?:y|ies)?|ship(?:ping)?|sell|offer|provide|stock|open|hours|prices?|cost|fees?|book(?:ing)?|appointments?|refunds?)\b/i;

function contactPageScore(hit: RetrievalHit) {
  let pathname = "";
  try {
    pathname = new URL(hit.url ?? "").pathname;
  } catch {
    // A title can still identify a contact page when no URL exists.
  }
  if (/\b(?:non-contact|contactless)\b/i.test(hit.title)) return -10;
  if (
    /(?:^|\/)contact(?:-us)?(?:\/|$)/i.test(pathname) ||
    /^(?:contact|contact us)(?:\s*[-|—].*)?$/i.test(hit.title.trim())
  ) {
    return 5;
  }
  if (
    /(?:^|\/)(?:support|help|help-center|customer-service)(?:\/|$)/i.test(
      pathname,
    ) ||
    /^(?:support|customer support|help center)(?:\s*[-|—].*)?$/i.test(
      hit.title.trim(),
    )
  ) {
    return 3;
  }
  if (
    /(?:^|\/)(?:about|about-us|faq)(?:\/|$)/i.test(pathname) ||
    /^(?:about us|faq)(?:\s*[-|—].*)?$/i.test(hit.title.trim())
  ) {
    return 1;
  }
  return -10;
}

function contactDetails(content: string) {
  const emails = [
    ...new Set(
      content.match(
        /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
      ) ?? [],
    ),
  ].slice(0, 2);
  const phones = [
    ...new Set(
      (content.match(/(?:\+?\d[\d\s().-]{7,}\d)/g) ?? [])
        .map((value) => value.trim())
        .filter((value) => {
          const digits = value.replace(/\D/g, "").length;
          return digits >= 8 && digits <= 15;
        }),
    ),
  ].slice(0, 2);
  return { emails, phones };
}

/**
 * Phone numbers the site itself labels as a way to reach it, and its email
 * addresses, from any page. A bare number on a product page could be a model
 * or an order number, so only a number next to "WhatsApp", "call", "phone"
 * and the like counts.
 */
export function labelledContacts(hits: Array<{ content: string; url?: string | null }>) {
  const phones = new Map<string, string>();
  const emails = new Set<string>();
  for (const hit of hits) {
    for (const match of hit.content.matchAll(
      /\b(?:whats\s?app|call(?:\s+us)?|phone|contact(?:\s+us)?|helpline|mobile|tel)\b[^\d+\n]{0,25}(\+?\d[\d\s-]{8,16}\d)/gi,
    )) {
      // Page layouts number their steps: "WhatsApp support +92 303 664 9400
      // 03 Refund & returns" is the number followed by step "03".
      const number = match[1].replace(/(?:[\s-]\d{1,2})+$/, "").trim();
      const digits = number.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15) continue;
      // "+92 303 664 9400" and "0303 6649400" are one number.
      const key = digits.slice(-10);
      if (!phones.has(key)) phones.set(key, number);
    }
    // Only the site's own addresses: a privacy policy quotes other companies'.
    let host = "";
    try {
      host = hit.url ? new URL(hit.url).hostname.replace(/^www\./, "") : "";
    } catch {
      host = "";
    }
    for (const email of hit.content.match(EMAIL_PATTERN) ?? []) {
      if (host && email.toLowerCase().endsWith(`@${host}`)) emails.add(email);
    }
  }
  return { phones: [...phones.values()].slice(0, 2), emails: [...emails].slice(0, 2) };
}

async function humanSupportAnswer(agent: Agent) {
  traceAnswer({ path: "handoff" });
  const hits = await hybridRetrieve(
    agent.id,
    "contact us support email phone customer service",
    10,
  );
  const contactHit = hits
    .filter((hit) => hit.url)
    .sort((a, b) => contactPageScore(b) - contactPageScore(a))[0];
  const validContactHit =
    contactHit && contactPageScore(contactHit) > 0
      ? contactHit
      : undefined;
  const details =
    validContactHit && contactPageScore(validContactHit) >= 3
    ? contactDetails(validContactHit.content)
    : { emails: [], phones: [] };
  // Read from the site's tel:, mailto: and WhatsApp links at crawl time: the
  // contact page's own, then the header and footer, which no page's text
  // keeps. Added to what the text gave, so a second address is not lost.
  const linked = await siteContacts(agent.id);
  const sameNumber = (a: string, b: string) => a.replace(/\D/g, "").slice(-9) === b.replace(/\D/g, "").slice(-9);
  for (const email of linked.emails) {
    if (!details.emails.some((known) => known.toLowerCase() === email)) details.emails.push(email);
  }
  for (const phone of linked.phones) {
    if (!details.phones.some((known) => sameNumber(known, phone))) details.phones.push(phone);
  }
  details.emails = details.emails.slice(0, 3);
  details.phones = details.phones.slice(0, 3);
  if (!details.phones.length || !details.emails.length) {
    // Gionee's contact page is a form; its WhatsApp number is on the refund
    // page. Visitors asking "phone number" got the form and no number.
    // A plain text match, not a semantic search: product pages outrank a
    // refund policy for "phone number", and the number was never retrieved.
    const elsewhere = labelledContacts(
      await db
        .execute<{ content: string; url: string | null }>(sql`
          select c.content, d.canonical_url as url
          from chunks c join documents d on d.id = c.document_id
          where c.agent_id = ${agent.id}
            and c.content ~* '(whats ?app|call us|phone|helpline|contact us|mobile)[^0-9]{0,25}[+]?[0-9]'
          order by length(d.canonical_url)
          limit 30
        `)
        .catch(() => []),
    );
    if (!details.phones.length) details.phones = elsewhere.phones;
    if (!details.emails.length) details.emails = elsewhere.emails;
  }
  const direct = [
    details.emails.length
      ? `Email: ${details.emails.join(", ")}`
      : "",
    details.phones.length
      ? `Phone: ${details.phones.join(", ")}`
      : "",
    linked.whatsapp.length ? `WhatsApp: ${linked.whatsapp.join(", ")}` : "",
  ].filter(Boolean);
  const contactLink =
    validContactHit?.url
      ? `\n\nYou can also use [${validContactHit.title}](${validContactHit.url}).`
      : "";
  return {
    answer:
      `I can ask the website team to contact you. Submit your details below and they can follow up.${direct.length ? `\n\n${direct.join("\n")}` : ""}${contactLink}`,
    grounded: true,
    confidence: 1,
    citations:
      agent.showCitations && validContactHit
        ? [{
            chunkId: validContactHit.chunkId,
            title: validContactHit.title,
            url: validContactHit.url,
            excerpt: validContactHit.content.slice(0, 260),
          }]
        : [],
    action: handoffAction,
    billable: false,
  };
}

/**
 * The reply once a workspace has used its monthly AI replies.
 *
 * The pricing promise is that nobody meets a dead widget: the visitor gets the
 * contact form, the team gets the lead, and nothing is charged for going over.
 */
/**
 * The chatbot's own actions: a custom API lookup ("where is my order 1234")
 * or a page link, chosen by the model from each action's "when to use" text.
 *
 * Runs only for chatbots that have such actions, so everyone else pays no
 * extra model call. Returns null when no action fits, and the normal answer
 * follows. The model only chooses and extracts; the code validates the
 * values, calls the API (through safeFetch) and then the normal grounded
 * answer is written from the API's result, never from the model's memory.
 */
async function actionAnswer(
  agent: Agent,
  question: string,
  history: AnswerHistoryMessage[],
): Promise<AnswerResult | null> {
  const rows = await db
    .select({ id: actionsTable.id, name: actionsTable.name, type: actionsTable.type, config: actionsTable.config })
    .from(actionsTable)
    .where(
      and(
        eq(actionsTable.agentId, agent.id),
        eq(actionsTable.enabled, true),
        inArray(actionsTable.type, ["custom_api", "link"]),
      ),
    );
  const usable = rows.filter((row) => {
    const config = (row.config ?? {}) as { url?: unknown; whenToUse?: unknown };
    return typeof config.url === "string" && typeof config.whenToUse === "string";
  });
  if (!usable.length) return null;

  const providers = providersForAgent({
    llmBaseUrl: agent.llmBaseUrl,
    llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
    modelName: agent.modelName,
  });
  const choice = await chooseAction({
    message: question,
    history: afterLastHandoff(history).map(({ role, content }) => ({ role, content })),
    options: usable.map((row) => {
      const config = row.config as { whenToUse: string; parameters?: ActionOption["parameters"] };
      return { name: row.name, whenToUse: config.whenToUse, parameters: row.type === "custom_api" ? (config.parameters ?? []) : [] };
    }),
    providers,
  });
  const chosen = choice?.action ? usable.find((row) => row.name === choice.action) : undefined;
  if (!choice || !chosen) return null;
  traceAnswer({ path: "action" });
  const urdu = isUrduScript(question);

  if (chosen.type === "link") {
    const config = chosen.config as LinkConfig;
    return {
      answer: urdu
        ? `اس کے لیے یہ صفحہ دیکھیں: [${config.label}](${config.url})`
        : `Here is the page for that: [${config.label}](${config.url})`,
      grounded: true,
      confidence: 1,
      citations: [],
      billable: false,
    };
  }

  const config = chosen.config as CustomApiConfig;
  const values = cleanParameters(config, choice.parameters);
  const missing = missingParameters(config, values);
  if (missing.length) {
    return {
      answer:
        choice.ask ||
        (urdu
          ? `یہ دیکھنے کے لیے مجھے یہ معلومات چاہیے: ${missing.map((item) => item.description).join("، ")}۔`
          : `To look that up I need: ${missing.map((item) => item.description).join(", ")}.`),
      grounded: true,
      confidence: 1,
      citations: [],
      billable: false,
    };
  }

  const result = await callCustomApi(config, values);
  logger.info(
    { agentId: agent.id, actionId: chosen.id, status: result.status, ok: result.ok },
    "Custom API action called",
  );
  const unavailable: AnswerResult = {
    answer: urdu
      ? "معذرت، ابھی یہ معلومات حاصل نہیں ہو سکیں۔ تھوڑی دیر بعد دوبارہ کوشش کریں، یا ٹیم سے بات کرنے کا کہیں۔"
      : "Sorry, I couldn't look that up right now. Please try again in a moment, or ask to talk to the team.",
    grounded: false,
    confidence: 0,
    citations: [],
    billable: false,
  };
  if (result.status === null) return unavailable;

  const generated = await generateGroundedAnswer({
    model: agent.modelName || defaultLlmModel(),
    systemPrompt: agent.systemPrompt,
    context: [
      `[1] Live result from "${chosen.name}" (HTTP ${result.status})${
        Object.keys(values).length ? ` for ${JSON.stringify(values)}` : ""
      }`,
      result.text || "(empty response)",
    ].join("\n"),
    question: conversationQuestion(question, history),
    temperature: agent.temperature,
    providers,
  });
  if (generated.status !== "answered") return unavailable;
  void recordUsage(agent.workspaceId, "generation");
  return {
    answer: cleanGeneratedAnswer(generated.text),
    grounded: true,
    confidence: 0.9,
    citations: [],
    billable: true,
  };
}

export async function replyLimitAnswer(agent: Agent): Promise<AnswerResult> {
  traceAnswer({ path: "reply_limit" });
  const handoff = await humanSupportAnswer(agent);
  return {
    ...handoff,
    answer: `I can't answer new questions here right now, but the team can. ${handoff.answer}`,
    billable: false,
  };
}

export function contextualCitation(
  question: string,
  history: AnswerHistoryMessage[],
) {
  if (!asksForContextualLink(question)) return null;
  // Only the turn the visitor is replying to. Reaching further back handed out
  // the page of an unrelated earlier answer whenever the latest one carried no
  // citation, which is exactly when a confident wrong link does most harm.
  const previous = [...history]
    .reverse()
    .find((message) => message.role === "assistant");
  if (!previous?.citations?.some((citation) => citation.url)) return null;
  const previousTerms = terms(previous.content);
  const candidates = previous.citations
    .filter(
      (citation): citation is typeof citation & { url: string } =>
        Boolean(citation.url) &&
        sourceSpecificity(citation.url!, citation.title) > 0,
    )
    .map((citation, index) => {
      const evidenceTerms = terms(`${citation.title} ${citation.excerpt}`);
      const overlap = [...previousTerms].filter((term) =>
        evidenceTerms.has(term)
      ).length / Math.max(1, previousTerms.size);
      return {
        citation,
        score:
          overlap * 4 +
          sourceSpecificity(citation.url, citation.title) * 0.25 -
          index * 0.08,
      };
    })
    .sort((a, b) => b.score - a.score);
  return candidates[0]?.citation ?? null;
}

function isHandoffHistoryMessage(message: AnswerHistoryMessage) {
  return message.role === "user"
    ? asksForHumanSupport(message.content)
    : /\b(?:ask the website team to contact you|submit your details below|request sent)\b/i.test(
        message.content,
      );
}

/**
 * History since the last human-handoff turn.
 *
 * A handoff exchange is a dead end for everything downstream: it is not the
 * topic the visitor is asking about, and it reads as an open request to reach a
 * person. Both retrieval and intent routing have to start after it.
 *
 * Exported for testing: leaving a handoff turn in the window makes the intent
 * classifier answer HUMAN_HANDOFF to every later message, which replaces the
 * rest of the conversation with the contact form and is invisible from here.
 */
export function afterLastHandoff(history: AnswerHistoryMessage[]) {
  return history.slice(history.findLastIndex(isHandoffHistoryMessage) + 1);
}

function standaloneTopicTerms(value: string) {
  const ignored = new Set([
    "want",
    "more",
    "information",
    "about",
    "because",
    "working",
    "similar",
    "article",
    "website",
    "this",
    "that",
    "these",
    "those",
    "they",
    "their",
    "them",
    "with",
    "from",
    "have",
    "does",
    "what",
    "where",
    "when",
    "which",
    "could",
    "would",
    "please",
    "tell",
    "project",
  ]);
  return [
    ...new Set(
      (value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
        .filter((term) => !ignored.has(term)),
    ),
  ];
}

/**
 * Words that ask for something about a subject without naming one. "Can you
 * provide the link to that product" and "what is its price" are made entirely
 * of them, so on their own they retrieve whatever page happens to say "price"
 * or "product" most, which on a shop is a category listing.
 */
const REQUEST_WORDS = new Set([
  "can", "you", "your", "yours", "please", "provide", "give", "share", "send",
  "show", "tell", "get", "find", "link", "links", "url", "product", "products",
  "item", "items", "price", "prices", "cost", "costs", "much", "how", "many",
  "available", "availability", "stock", "details", "detail", "info", "more",
  "buy", "order", "need", "want", "know", "whats", "the", "its", "and", "also",
  "direct", "page", "one", "any", "there", "here", "still", "now", "currently",
  "current", "delivery", "warranty", "colour", "color", "colors", "colours",
  "size", "sizes", "specs", "specifications", "features", "photo", "picture",
]);

function subjectTerms(value: string) {
  return standaloneTopicTerms(value).filter((term) => !REQUEST_WORDS.has(term));
}

export function contextualRetrievalQuestion(
  question: string,
  history: AnswerHistoryMessage[],
) {
  const refersBack =
    /\b(?:this|that|it|its|they|their|them|those|these|above|previous|same)\b/i.test(
      question,
    ) ||
    /^(?:and|also|what about|how about|does|is|can|where|when)\b/i.test(
      question.trim(),
    );
  if (!refersBack) return question;
  // A pronoun standing on its own as the object ("which technologies do you
  // use for that?") means the subject is in an earlier turn, however many
  // other words the question has. Searching on "technologies use" alone found
  // the homepage, and the agent said the mobile app page did not list them.
  const pointsBack =
    /\b(?:for|about|of|with|in|on|to|from|into|behind|regarding|do|does|offer|provide)\s+(?:that|this|it|them|those|these)\s*(?:[?.!,]|$)/i.test(
      question.trim(),
    );
  // Names its own subject, so it stands alone. Counted without the request
  // words: "can you provide me link to that product" has five content words
  // and no subject at all.
  if (!pointsBack && subjectTerms(question).length >= 2) return question;
  // Walk back past other follow-ups to the question that named the subject.
  // "whats the price of this product" after "can you link that product" has to
  // reach "Series 11 Smart Watch", two turns up: the turn immediately before
  // names no product either, so retrieving on it found an unrelated page.
  const earlier = [...history]
    .reverse()
    .filter(
      (message) =>
        message.role === "user" && !isHandoffHistoryMessage(message),
    );
  const subject = earlier.find(
    (message) => subjectTerms(message.content).length >= 2,
  );
  if (!subject) return question;
  // Only turns that add a subject of their own are searched with it. "Can you
  // provide the link" and "what's its price" add nothing to search for, and
  // appending them tilts the ranking toward whichever page repeats "price" or
  // "link" most - a similarly named product instead of the one discussed. The
  // model still receives the whole conversation, so it knows what was asked.
  const between = earlier
    .slice(0, earlier.indexOf(subject))
    .reverse()
    .filter((message) => subjectTerms(message.content).length > 0);
  const parts = [subject.content, ...between.map((message) => message.content)];
  if (subjectTerms(question).length > 0) parts.push(`Follow-up: ${question}`);
  return parts.join("\n");
}

function conversationQuestion(
  question: string,
  history: AnswerHistoryMessage[],
) {
  if (!history.length) return question;
  const relevantHistory = afterLastHandoff(history);
  if (!relevantHistory.length) return question;
  const transcript = relevantHistory
    .slice(-8)
    .map(
      (message) =>
        `${message.role === "user" ? "Customer" : "Assistant"}: ${message.content.slice(0, 800)}`,
    )
    .join("\n");
  return `Recent conversation:\n${transcript}\n\nCurrent customer question: ${question}`;
}

/**
 * The pinned answer for a question, if there is one.
 *
 * Two signals. Word overlap is tried first and costs nothing; only when it has
 * failed, and only when this agent actually has embedded pins, is the question
 * embedded and compared on meaning. So the common cases - an agent with no
 * pins, or a question that plainly matches one - add no latency at all, and the
 * round trip is spent only where the answer is genuinely in doubt.
 *
 * A failure to embed is not a failure to answer. The word-overlap result stands
 * on its own, which is exactly what this did before embeddings existed.
 */
async function findPinnedAnswer(agentId: string, question: string) {
  const entries = await db
    .select()
    .from(pinnedAnswers)
    .where(eq(pinnedAnswers.agentId, agentId));
  if (!entries.length) return null;

  let questionEmbedding: number[] | null = null;
  if (
    needsSemanticCheck(
      question,
      entries,
      pinnedMatchScore,
      PINNED_MATCH_THRESHOLD,
    )
  ) {
    try {
      questionEmbedding = await embedText(question, "query");
    } catch (error) {
      logger.warn({ error, agentId }, "Pinned answer embedding unavailable");
    }
  }

  const best = bestPinnedMatch(question, entries, {
    scoreWords: pinnedMatchScore,
    wordThreshold: PINNED_MATCH_THRESHOLD,
    questionEmbedding,
  });
  if (!best) return null;

  await db
    .update(pinnedAnswers)
    .set({ useCount: sql`${pinnedAnswers.useCount} + 1` })
    .where(eq(pinnedAnswers.id, best.id));
  return best;
}

function sentenceScore(question: string, sentence: string) {
  const query = terms(question);
  const content = terms(sentence);
  const overlap = [...query].filter((word) => content.has(word)).length;
  return overlap / Math.max(1, query.size);
}

function cleanEvidenceSentence(value: string) {
  return value
    .replace(
      /(?:^|\s)(?:id|title|categories|_smart_summary|permalink):\s*/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

function cleanEvidenceDescription(value: string) {
  const cleaned = value
    .split(/\r?\n/)
    .filter(
      (line) =>
        !/^\s*(?:id|title|categories|permalink):/i.test(line),
    )
    .join(" ")
    .replace(/^\s*_smart_summary:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleanEvidenceSentence(
    cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/)?.[0] ?? cleaned,
  ).slice(0, 220);
}

function requestedListCount(question: string) {
  const numeric = question.match(/\b(?:list|enlist|suggest|recommend|show|give|find)?\s*(10|[2-9])\b/i);
  if (numeric) return Math.min(10, Number(numeric[1]));
  const words: Record<string, number> = {
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
  };
  const word = question.match(/\b(two|three|four|five|six)\b/i)?.[1];
  return word ? words[word.toLowerCase()] : null;
}

function requestedProjectList(question: string) {
  const count = requestedListCount(question);
  return count &&
      /\b(?:project|article|post|product|resource)s?\b/i.test(question)
    ? count
    : null;
}

export function projectListFallback(
  question: string,
  hits: RetrievalHit[],
) {
  const count = requestedProjectList(question);
  if (!count) return null;
  const seen = new Set<string>();
  const projects = hits
    .filter((hit): hit is RetrievalHit & { url: string } => {
      if (
        !hit.url ||
        seen.has(hit.documentId) ||
        sourceSpecificity(hit.url, hit.title) <= 0
      ) {
        return false;
      }
      seen.add(hit.documentId);
      return true;
    })
    .slice(0, count);
  if (!projects.length) return null;
  const qualification =
    projects.length < count
      ? `I found ${projects.length} clearly relevant indexed ${projects.length === 1 ? "project" : "projects"}:`
      : `Here are ${projects.length} relevant projects:`;
  return {
    answer: `${qualification}\n\n${projects
      .map((hit) => {
        const description = cleanEvidenceDescription(hit.content);
        return `- [${hit.title}](${hit.url})${description ? ` — ${description}` : ""}`;
      })
      .join("\n")}`,
    hits: projects,
  };
}

/** How much the best hit looks like an answer rather than a near miss. */
export function retrievalConfidence(best: RetrievalHit | undefined) {
  if (!best) return 0;
  return Math.max(
    0,
    Math.min(
      1,
      best.vectorScore * 0.4 +
        Math.max(0, Math.min(best.keywordScore, 0.8)) * 0.22 +
        best.lexicalScore * 0.2 +
        best.titleScore * 0.35,
    ),
  );
}

/**
 * "English" when the pages retrieval looked at are written in Latin script,
 * which for the sites ChatGrain serves means English. Null when unsure, so a
 * Urdu site is never searched in translation.
 */
export function pageLanguageOf(hits: RetrievalHit[]) {
  const sample = hits
    .slice(0, 6)
    .map((hit) => `${hit.title} ${hit.content.slice(0, 400)}`)
    .join(" ");
  const latin = (sample.match(/[A-Za-z]/g) ?? []).length;
  const other = (sample.match(/[؀-ۿऀ-ॿ]/g) ?? []).length;
  if (latin < 200) return null;
  return latin > other * 10 ? "English" : null;
}

/**
 * Words websites use for things visitors ask about in other words.
 *
 * Kept short and generic on purpose: each entry is a phrasing seen from real
 * visitors where the page uses a different term and nothing else in the
 * question matched it. "show me some of your past work" found the homepage
 * and the agent said there was no portfolio, while /portfolios/ existed.
 */
const COMMON_PHRASINGS: Array<[RegExp, string]> = [
  [/\b(?:past|previous|recent|your|sample|samples of)\s+(?:work|projects?|clients?)\b|\bcase stud(?:y|ies)\b|\bwork samples?\b|\bwhat have you (?:built|made|done)\b/i, "portfolio projects case studies"],
  [/\b(?:money back|get (?:my|a) refund|return (?:it|this|my)|cancel(?:lation)? polic)/i, "refund returns cancellation policy"],
  // Sites write "Office Hours: Mon-Sun 7am to 7pm"; visitors ask for opening
  // hours, or whether you are open on Sunday, and matched neither word.
  [/\b(?:opening|business|office|working)\s+(?:hours|times?)\b|\bwhen (?:are|is) (?:you|it|the shop|the office) open\b|\btimings?\b|\b(?:are|is) (?:you|it|the (?:shop|office|school|store))\s+open\b|\bopen (?:on|at|during|over)?\s*(?:the )?(?:sundays?|saturdays?|weekends?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|holidays?|today|tomorrow|tonight|late|early)\b|\bwhat time do you (?:open|close)\b|\bclosing time\b|\b(?:at|before|after|by|from|until)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i, "opening hours office hours open timings mon sun days"],
  // "Pay as you go" loses "as", "you" and "go" to the length rule, leaving
  // "pay", which every booking and refund page matches.
  [/\bpay[\s-]*as[\s-]*you[\s-]*go\b|\bpayg\b/i, "pay as you go per hour hourly rate"],
  [/\b(?:reschedule|rearrange|move|change|postpone)\b.{0,20}\b(?:lesson|lessons|booking|appointment|class|session)\b/i, "reschedule cancel notice cancellation"],
  [/\b(?:hiring|vacanc(?:y|ies)|internships?|careers?|naukri)\b/i, "careers job openings"],
  // The alternatives page is a comparison table: it never says "competitor".
  [/\b(?:competitors?|competition|rivals?|similar (?:tools|products|services|apps)|instead of you)\b/i, "alternatives compare comparison vs"],
];

export function withCommonPhrasings(question: string) {
  const extra = COMMON_PHRASINGS.filter(([pattern]) => pattern.test(question))
    .map(([, terms]) => terms);
  return extra.length ? `${question}\n${extra.join(" ")}` : question;
}

/**
 * Retrieval, with one repair attempt when the first pass finds nothing good.
 *
 * A misspelled word costs more than it looks like it should: the keyword,
 * lexical and title legs together carry more of the confidence score than the
 * vector leg does, and none of them match a word that is spelled wrong. The
 * rewrite runs only on that failure, so a question that already worked pays
 * nothing for this.
 */
/**
 * Search, repaired when it misses, with the catalogue and policy passages
 * that search cannot be trusted to rank (see `site-facts.ts`) placed first.
 */
async function retrieveWithRepair(
  agent: Agent,
  retrievalQuestion: string,
  question: string,
  threshold: number,
  poolSize?: number,
) {
  const wider =
    poolSize !== undefined && poolSize < SELECTION_POOL_WIDE && (await isSmallSite(agent.id))
      ? SELECTION_POOL_WIDE
      : poolSize;
  const [found, extra] = await Promise.all([
    searchWithRepair(agent, retrievalQuestion, question, threshold, wider),
    structuredEvidence(agent.id, question),
  ]);
  if (!extra.length) return found;
  traceAnswer({ extraEvidence: extra.map((hit) => hit.chunkId) });
  return {
    hits: withStructuredEvidence(extra, found.hits),
    // The model's evidence selection still judges these; without it, a
    // policy page found by what it is should not be declined for a low score.
    confidence: Math.max(found.confidence, threshold),
  };
}

async function searchWithRepair(
  agent: Agent,
  retrievalQuestion: string,
  question: string,
  threshold: number,
  poolSize?: number,
) {
  // An overview question needs a wide net: the answer is distributed across
  // pages rather than concentrated in one, so the usual handful truncates it.
  // When the model chooses the evidence it needs candidates to choose from.
  const limit = asksForCorpusOverview(question)
    ? OVERVIEW_RETRIEVAL_LIMIT
    : poolSize;
  const hits = await hybridRetrieve(
    agent.id,
    withCommonPhrasings(retrievalQuestion),
    limit,
  );
  const confidence = retrievalConfidence(hits[0]);
  if (confidence >= threshold) return { hits, confidence };

  const rewritten = await rewriteSearchQuery({
    // A follow-up carries its subject from earlier turns; rewriting the bare
    // "what about for that" has nothing to work with.
    question: retrievalQuestion.includes("\n") ? retrievalQuestion : question,
    siteName:
      visitorFacingName(agent.name) ??
      (await siteIdentity(agent.id)).siteName ??
      undefined,
    pageLanguage: pageLanguageOf(hits),
    providers: providersForAgent({
      llmBaseUrl: agent.llmBaseUrl,
      llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
      modelName: agent.modelName,
    }),
  });
  const changed =
    rewritten &&
    rewritten.toLowerCase().replace(/\W+/g, " ").trim() !==
      question.toLowerCase().replace(/\W+/g, " ").trim();
  if (!changed) return { hits, confidence };
  traceAnswer({ rewrite: rewritten });

  const repaired = await hybridRetrieve(agent.id, rewritten, limit);
  const repairedConfidence = retrievalConfidence(repaired[0]);
  // Keep the better of the two. A rewrite can drop a distinctive term the
  // visitor actually typed, and that is worse than the original miss.
  return repairedConfidence > confidence
    ? { hits: repaired, confidence: repairedConfidence }
    : { hits, confidence };
}

function extractiveAnswer(question: string, hits: RetrievalHit[]) {
  const seen = new Set<string>();
  const selected = hits
    .slice(0, 4)
    .flatMap((hit, hitIndex) =>
      (hit.content.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [
        hit.content,
      ]).map((sentence) => ({
        hit,
        sentence: cleanEvidenceSentence(sentence),
        score:
          sentenceScore(question, sentence) +
          Math.max(0, hit.vectorScore) * 0.08 +
          Math.min(hit.keywordScore, 1) * 0.08 -
          hitIndex * 0.8,
      })),
    )
    .filter(
      (item) =>
        item.sentence.length > 45 &&
        item.sentence.length < 650 &&
        !/\b(?:isbn|retrieved|archived|doi|volume|bibliography|references)\b/i.test(
          item.sentence,
        ) &&
        !/^\s*["“][^"”]{3,80}["”]\s*[.,]?$/u.test(item.sentence),
    )
    .sort((a, b) => b.score - a.score)
    .filter((item) => {
      const normalized = item.sentence.toLowerCase().replace(/\W+/g, " ").trim();
      if (seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .slice(0, 2);
  // Sentences are deduplicated above, but two of them can be drawn from the
  // same chunk, which would cite that one source twice.
  const citedChunks = new Set<string>();
  return {
    answer: selected
      .map((item) => item.sentence)
      .join(" ")
      .slice(0, 800),
    hits: selected
      .map((item) => item.hit)
      .filter((hit) => {
        if (citedChunks.has(hit.chunkId)) return false;
        citedChunks.add(hit.chunkId);
        return true;
      }),
  };
}

/**
 * Questions about the corpus as a whole rather than about one page.
 *
 * "How many viewers are there" cannot be answered from the handful of chunks
 * that serve a normal question: the answer is spread across every category
 * page, and six chunks reach six of them. The model then counts what it was
 * given and reports a confident undercount, which reads as a hallucination and
 * is really a truncated question.
 */
export function asksForCorpusOverview(question: string) {
  return (
    /\b(?:how many|complete list|full list|entire list|list them all)\b/i.test(
      question,
    ) ||
    /\b(?:list|show|name|tell me)\b.{0,20}\b(?:all|every|each)\b/i.test(
      question,
    ) ||
    /\b(?:all|every)\b.{0,25}\b(?:formats?|file types?|viewers?|tools?|categories|services?|products?|pages?|articles?)\b/i.test(
      question,
    ) ||
    /\b(?:what|which)\b.{0,20}\b(?:formats?|file types?|viewers?|tools?|categories)\b.{0,30}\b(?:support(?:s|ed)?|available|offer(?:s|ed)?|have|has|there)\b/i.test(
      question,
    )
  );
}

/** Chunks pulled for an overview question, against 6 for a normal one. */
const OVERVIEW_RETRIEVAL_LIMIT = 40;
/** Distinct pages handed to the model for an overview question. */
const OVERVIEW_EVIDENCE_PAGES = 14;
/**
 * Total chunks handed to the model for an overview question.
 *
 * The page cap above decides how much of the site is represented; this decides
 * how much of each page is. One chunk per page was breadth without depth, and
 * for "list everything" that is the wrong half: measured on a real site, the
 * nine category pages that between them hold all twenty-three viewers each
 * contributed one chunk out of five or six, so the model was asked to
 * enumerate a list from a fifth of it.
 */
const OVERVIEW_EVIDENCE_CHUNKS = 30;
/** Stops one long page from spending the whole chunk budget. */
const OVERVIEW_CHUNKS_PER_PAGE = 4;

function asksForRelatedContent(question: string) {
  return /\b(?:similar|related|alternative|another|other|more like|recommend)\b/i.test(
    question,
  );
}

function coherentEvidence(hits: RetrievalHit[], question: string) {
  const best = hits[0];
  if (!best) return [];
  // Before the single-document branch below: an overview question is the one
  // case where narrowing to the best-matching page is exactly wrong.
  if (asksForCorpusOverview(question)) {
    // Breadth first: the best chunk from each page, in rank order, which is
    // exactly what this used to return and decides which pages are represented.
    const pageOrder: string[] = [];
    const byPage = new Map<string, RetrievalHit[]>();
    for (const hit of hits) {
      const existing = byPage.get(hit.documentId);
      if (existing) {
        existing.push(hit);
        continue;
      }
      if (pageOrder.length >= OVERVIEW_EVIDENCE_PAGES) continue;
      pageOrder.push(hit.documentId);
      byPage.set(hit.documentId, [hit]);
    }
    // Then depth, spent evenly rather than first-come: one more chunk from each
    // page in turn until the budget runs out. Taking them page by page would
    // let the highest-ranked page eat the allowance and leave the rest as
    // single fragments, which is the shape being fixed.
    const chosen: RetrievalHit[] = [];
    for (let depth = 0; depth < OVERVIEW_CHUNKS_PER_PAGE; depth += 1) {
      for (const documentId of pageOrder) {
        const hit = byPage.get(documentId)?.[depth];
        if (!hit) continue;
        chosen.push(hit);
        if (chosen.length >= OVERVIEW_EVIDENCE_CHUNKS) break;
      }
      if (chosen.length >= OVERVIEW_EVIDENCE_CHUNKS) break;
    }
    // Grouped by page for the model to read, keeping the page ranking.
    return pageOrder.flatMap((documentId) =>
      chosen.filter((hit) => hit.documentId === documentId),
    );
  }
  if (asksForRelatedContent(question) || requestedProjectList(question)) {
    const seen = new Set<string>();
    return hits
      .filter((hit) => {
        const key = hit.documentId;
        if (
          seen.has(key) ||
          (hit.url && sourceSpecificity(hit.url, hit.title) <= 0)
        ) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .slice(0, 5);
  }
  // One page only when its title is essentially what was asked. A partial
  // title match narrowed "the 10 hours course" to the 35-hour page alone, and
  // the answer said the 10-hour course does not exist.
  if (best.titleScore >= 0.5 && best.titlePrecision >= 0.75) {
    const sameDocument = hits
      .filter((hit) => hit.documentId === best.documentId)
      .slice(0, 5);
    if (sameDocument.length) return sameDocument;
  }
  return hits.slice(0, 5);
}

/** Search results the model reads when it chooses the evidence. */
const SELECTION_POOL = 18;
/** More for a comparison, whose answer is spread over several pages. */
const SELECTION_POOL_WIDE = 30;

/**
 * Questions whose answer needs several items side by side: the cheapest, the
 * longest, manual against automatic.
 */
export function asksToCompareOptions(question: string) {
  return /\b(?:cheapest|least expensive|lowest price|most expensive|priciest|highest price|longest|shortest|best value|compare|comparison|difference between|differences? in|versus|vs\.?|cheaper|more expensive|costlier)\b/i.test(
    question,
  );
}

function evidenceSelectionEnabled(agent: Agent, voice = false) {
  if (agent.modelProvider !== "ollama") return false;
  if (process.env.EVIDENCE_SELECTION?.trim().toLowerCase() === "off") return false;
  // A caller hears silence while it runs, so calls opt in separately.
  if (voice) return process.env.VOICE_EVIDENCE_SELECTION?.trim().toLowerCase() === "on";
  return true;
}

function selectionPoolSize(agent: Agent, question: string, voice = false) {
  if (!evidenceSelectionEnabled(agent, voice)) return undefined;
  return asksToCompareOptions(question) ? SELECTION_POOL_WIDE : SELECTION_POOL;
}

/**
 * The passages the model judged to answer the question, from the search
 * results. Null when the model could not be asked or its reply could not be
 * read; an empty list when it read them and none helps.
 *
 * Overview questions keep their breadth-first selection: their answer is the
 * whole spread, which a short pick would truncate.
 */
async function modelSelectedEvidence(
  agent: Agent,
  question: string,
  history: AnswerHistoryMessage[],
  hits: RetrievalHit[],
  voice = false,
): Promise<RetrievalHit[] | null> {
  if (!hits.length || asksForCorpusOverview(question)) return null;
  if (!evidenceSelectionEnabled(agent, voice)) return null;
  const wide = asksToCompareOptions(question);
  // Search already capped the pool (wider on small sites); the passages added
  // ahead of it must not push its best results out of the candidates.
  const candidates = hits.slice(0, SELECTION_POOL_WIDE + EXTRA_EVIDENCE_LIMIT);
  const picked = await selectEvidence({
    question: conversationQuestion(question, history),
    candidates: candidates.map((hit) => ({
      title: hit.title,
      url: hit.url,
      content: hit.content,
    })),
    maxPicks: wide ? 10 : 6,
    siteName:
      visitorFacingName(agent.name) ??
      (await siteIdentity(agent.id)).siteName ??
      undefined,
    providers: providersForAgent({
      llmBaseUrl: agent.llmBaseUrl,
      llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
      modelName: agent.modelName,
    }),
  });
  traceAnswer({
    selection: {
      candidates: candidates.map((hit) => hit.chunkId),
      picked: picked === null ? null : picked.map((index) => candidates[index].chunkId),
    },
  });
  return picked === null ? null : picked.map((index) => candidates[index]);
}

/**
 * The evidence an answer actually leaned on, by the markers it wrote.
 *
 * An answer that cites nothing gets no sources. It used to get the first two
 * hits instead, which produced the failure this guards against: asked to check
 * its own arithmetic, the agent replied "you are right, it is 23" - a sentence
 * resting on no page at all - and the widget captioned it "2 sources used" with
 * two unrelated pages beneath. Showing sources under an answer that does not
 * rest on them is a false claim of grounding, and a reader who opens one and
 * finds nothing relevant has learned not to trust the next one either.
 *
 * The cost is real and worth paying: a genuinely grounded answer whose model
 * forgot its markers now shows nothing. Silence is recoverable, a wrong
 * attribution is not.
 */
export function citedEvidence(answer: string, hits: RetrievalHit[]) {
  const indices = [
    ...new Set(
      [...answer.matchAll(/\[([\d,\s]{1,30})\]/g)]
        .flatMap((match) => match[1].split(","))
        .map((value) => Number(value.trim()) - 1)
        .filter((index) => index >= 0 && index < hits.length),
    ),
  ];
  if (!indices.length) return [];
  const selected = indices.map((index) => hits[index]);
  const seen = new Set<string>();
  return selected
    .filter((hit) => {
      const key = hit.url || hit.documentId;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
}

export function cleanGeneratedAnswer(answer: string) {
  return answer
    // Adjacent markers ("[1][4].") and Urdu and Hindi punctuation ("[4]۔",
    // "[1]।") count as a boundary too; without them the first marker reached
    // the visitor.
    .replace(/\s*\[[\d,\s]{1,30}\](?=[\s,.;:!?)\[*_۔،؟।]|$)/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const digitsOf = (value: string) => value.replace(/\D/g, "");

/**
 * Contact links in a generated answer must point where the site says.
 *
 * Copying a long number is where a model slips: asked about lessons, it wrote
 * a WhatsApp link to wa.me/4475579598 when the page says 447975579598, so a
 * visitor tapping it would message a stranger. A WhatsApp, phone or email link
 * whose number or address is not in the site's own text is replaced with the
 * site's one when there is exactly one, and otherwise reduced to its label.
 */
export function verifyContactLinks(answer: string, sourceText: string) {
  const sourceDigits = digitsOf(sourceText);
  const sourceLower = sourceText.toLowerCase();
  const known = (kind: "wa" | "tel" | "mail") => {
    const pattern =
      kind === "wa"
        ? /(?:https?:\/\/)?wa\.me\/\d{7,15}/gi
        : kind === "tel"
          ? /tel:\+?[\d-]{7,20}/gi
          : /mailto:[\w.+-]+@[\w-]+\.[\w.]+/gi;
    return [...new Set(sourceText.match(pattern) ?? [])];
  };
  const fix = (url: string): string | null => {
    const lower = url.toLowerCase();
    const kind = /wa\.me\//.test(lower) ? "wa" : lower.startsWith("tel:") ? "tel" : lower.startsWith("mailto:") ? "mail" : null;
    if (!kind) return url;
    if (kind === "mail") {
      const address = lower.slice("mailto:".length).split("?")[0];
      if (sourceLower.includes(address)) return url;
    } else {
      const digits = digitsOf(url.split("?")[0]);
      if (digits.length >= 7 && sourceDigits.includes(digits)) return url;
    }
    const candidates = known(kind);
    if (candidates.length === 1) {
      const only = candidates[0];
      return kind === "wa" && !/^https?:/i.test(only) ? `https://${only}` : only;
    }
    return null;
  };
  return answer
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label: string, url: string) => {
      const fixed = fix(url);
      if (fixed === url) return whole;
      return fixed ? `[${label}](${fixed})` : label;
    })
    .replace(/(^|[\s(])((?:https?:\/\/)?wa\.me\/\d{7,15})/gi, (whole, before: string, url: string) => {
      const fixed = fix(url);
      return fixed === url ? whole : `${before}${fixed ?? ""}`;
    })
    // Plain addresses too. Asked about refunds, an agent told a visitor to
    // write to support@ a domain whose only address is info@.
    .replace(EMAIL_PATTERN, (email: string) => {
      if (sourceLower.includes(email.toLowerCase())) return email;
      const knownEmails = [
        ...new Set((sourceText.match(EMAIL_PATTERN) ?? []).map((value) => value.toLowerCase())),
      ];
      return knownEmails[0] ?? "the contact page on the website";
    });
}

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}\b/gi;

/** Everything the answer may take a contact detail from. */
function contactSource(agent: Agent, hits: RetrievalHit[]) {
  return [agent.fallbackMessage, agent.description, ...hits.map((hit) => `${hit.url ?? ""} ${hit.content}`)].join("\n");
}

const contactPageCache = new Map<string, { at: number; text: string }>();

/**
 * The contact source, plus the site's contact page when the answer quotes a
 * contact detail. Evidence about refunds rarely includes the contact page, so
 * without it a correct address had nothing to be checked against and an
 * invented one had nothing to be replaced with.
 */
async function contactSourceFor(agent: Agent, hits: RetrievalHit[], answer: string) {
  const base = contactSource(agent, hits);
  if (!/@|tel:|wa\.me/i.test(answer)) return base;
  const cached = contactPageCache.get(agent.id);
  if (cached && Date.now() - cached.at < 10 * 60_000) return `${base}\n${cached.text}`;
  let text = "";
  try {
    const found = await hybridRetrieve(agent.id, "contact us support email phone customer service", 10);
    text = found
      .filter((hit) => hit.url && contactPageScore(hit) > 0)
      .sort((a, b) => contactPageScore(b) - contactPageScore(a))
      .slice(0, 2)
      .map((hit) => `${hit.url} ${hit.content}`)
      .join("\n");
  } catch (error) {
    logger.warn({ error, agentId: agent.id }, "Contact page lookup failed");
  }
  contactPageCache.set(agent.id, { at: Date.now(), text });
  return `${base}\n${text}`;
}

/** Whether a reply asks the visitor which of several things they meant. */
export function asksVisitorToChoose(answer: string) {
  return /\b(?:which|what)\s+(?:one|product|item|page|course|service|model|pack|tool|option)\b[^.!?]{0,80}\?|\bcould you (?:please )?(?:let me know|tell me|specify|clarify|confirm) which\b|\bkaun\s?(?:sa|si|se)\b[^.!?]{0,60}\?/i.test(
    answer,
  );
}

export function addRequestedEvidenceLinks(
  answer: string,
  question: string,
  hits: RetrievalHit[],
) {
  const requested =
    asksForRelatedContent(question) ||
    /\b(?:article|link|url|page|post)\b/i.test(question);
  if (!requested || /https?:\/\/\S+/i.test(answer)) return answer;
  // "Which product do you mean?" followed by a link to one of them answers
  // the question it just asked the visitor to clarify.
  if (asksVisitorToChoose(answer)) return answer;
  const seen = new Set<string>();
  const links = hits
    .filter((hit): hit is RetrievalHit & { url: string } => {
      if (
        !hit.url ||
        seen.has(hit.url) ||
        sourceSpecificity(hit.url, hit.title) <= 0
      ) {
        return false;
      }
      seen.add(hit.url);
      return true;
    })
    .slice(0, asksForRelatedContent(question) ? 5 : 1);
  if (!links.length) return answer;
  return `${answer}\n\n${links.length > 1 ? "Related pages" : "Source"}:\n${links
    .map((hit) => `- [${hit.title}](${hit.url})`)
    .join("\n")}`;
}

async function llmAnswer(
  agent: Agent,
  question: string,
  hits: RetrievalHit[],
  history: AnswerHistoryMessage[],
  images: Array<{ mimeType: string; base64: string }>,
) {
  const model =
    (images.length ? process.env.VISION_LLM_MODEL?.trim() : "") ||
    agent.modelName ||
    defaultLlmModel();
  const context = hits
    .map(
      (hit, index) =>
        `[${index + 1}] ${hit.title}${hit.url ? ` (${hit.url})` : ""}\n${hit.content}`,
    )
    .join("\n\n");
  try {
    const generated = await generateGroundedAnswer({
      model,
      systemPrompt: agent.systemPrompt,
      context,
      question: conversationQuestion(question, history),
      temperature: agent.temperature,
      images,
      // The agent's own key first, then the installation's chain, so a
      // customer whose quota runs out still gets an answer.
      providers: providersForAgent({
        llmBaseUrl: agent.llmBaseUrl,
        llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
        modelName: agent.modelName,
      }),
    });
    traceAnswer({ generation: generated.status, evidence: hits.map((hit) => hit.chunkId) });
    // Counted after the call returns, not before it, so a provider that refuses
    // does not appear as spend. Not awaited: this is a statistic, and a
    // customer's answer must not wait on it or fail with it.
    void recordUsage(agent.workspaceId, "generation");
    return generated;
  } catch (error) {
    logger.warn({ error, model }, "Ollama generation failed");
    traceAnswer({ generation: "unavailable", evidence: hits.map((hit) => hit.chunkId) });
    return { status: "unavailable" } as const;
  }
}

/**
 * Distinct pages worth offering when the question itself cannot be answered.
 *
 * Deduplicated per document, because five chunks of one page is a list of one
 * thing presented as five.
 */
function alternativePages(hits: RetrievalHit[], limit = 5) {
  const seen = new Set<string>();
  return hits
    .filter((hit): hit is RetrievalHit & { url: string } => {
      if (
        !hit.url ||
        seen.has(hit.documentId) ||
        sourceSpecificity(hit.url, hit.title) <= 0
      ) {
        return false;
      }
      seen.add(hit.documentId);
      return true;
    })
    .slice(0, limit);
}

const DEFAULT_FALLBACK_MESSAGES = new Set(
  [
    "I couldn’t find a reliable answer in the connected sources.",
    "I couldn't find a reliable answer in the connected sources.",
  ].map((message) => message.toLowerCase()),
);

/**
 * The owner's own not-found message, when it is worth passing on: written by
 * them and holding a way to reach the team. Ladies First's, for example,
 * carries a WhatsApp link and two phone numbers.
 */
function ownerContactNote(agent: Agent) {
  const message = agent.fallbackMessage?.trim() ?? "";
  if (!message || DEFAULT_FALLBACK_MESSAGES.has(message.toLowerCase())) return null;
  return CONTACT_PATTERN.test(message) ? message : null;
}

/** A link, an email address, or a phone number. */
const CONTACT_PATTERN = /https?:\/\/|www\.|[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{6,}\d/;

/**
 * The contact details in the owner's note that a written reply left out, so
 * the model rewording the note can never lose the phone number in it.
 */
export function missingContacts(reply: string, note: string) {
  const digits = (value: string) => value.replace(/\D/g, "");
  const replyDigits = digits(reply);
  const found = [
    ...(note.match(/\[[^\]]+\]\([^)]+\)/g) ?? []),
    ...(note.replace(/\[[^\]]+\]\([^)]+\)/g, " ").match(/https?:\/\/[^\s)]+|[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{6,}\d/g) ?? []),
  ];
  return [...new Set(found)].filter((item) => {
    const link = item.match(/\]\(([^)]+)\)/)?.[1];
    if (link) return !reply.includes(link);
    if (/^\+?\d[\d\s-]+$/.test(item)) return !replyDigits.includes(digits(item));
    return !reply.includes(item.replace(/[.,]$/, ""));
  });
}

const topicCache = new Map<string, { at: number; titles: string[] }>();

/**
 * Titles of the site's main pages, for suggesting what it does cover when
 * retrieval found nothing near the question. Shallow URLs first: /pricing and
 * /features say more about a site than its fortieth blog post. Cached for ten
 * minutes per chatbot.
 */
async function siteTopics(agentId: string, hits: RetrievalHit[]) {
  const fromHits = alternativePages(hits).map((hit) => hit.title);
  if (fromHits.length >= 4) return fromHits;
  const cached = topicCache.get(agentId);
  let titles = cached && Date.now() - cached.at < 10 * 60_000 ? cached.titles : null;
  if (!titles) {
    try {
      const rows = await db.execute<{ title: string }>(sql`
        select d.title
        from documents d join sources s on s.id = d.source_id
        where s.agent_id = ${agentId} and d.title <> ''
        order by length(coalesce(d.canonical_url, '')) asc, d.title asc
        limit 30
      `);
      titles = [...new Set(rows.map((row) => row.title.trim()))].slice(0, 10);
    } catch (error) {
      logger.warn({ error }, "Could not read site topics for a not-found reply");
      titles = [];
    }
    topicCache.set(agentId, { at: Date.now(), titles });
  }
  return [...new Set([...fromHits, ...titles])].slice(0, 10);
}

/**
 * The reply when nothing on the site answers the message.
 *
 * It used to be one fixed sentence, "I couldn't find a reliable answer in the
 * connected sources", sent to every such message. Seen twice it reads as a
 * broken bot, and it tells the visitor nothing: not whether they were
 * understood, nor what they could ask instead. The model now writes the reply
 * for this message, in the visitor's language, pointing at what the site does
 * cover, and asking again when the message looks misheard. It still never
 * answers from outside the site. The fixed message is only the fallback when
 * the model is slow or unreachable.
 */
/**
 * A "this is outside what I can help with" reply the visitor has already had.
 *
 * Operators' prompts tell the model to say it can only help with the website,
 * and at low temperature it says so in the same words every time: "what's the
 * weather" and "write me a python script" got an identical paragraph. Only a
 * repeated refusal is replaced. A repeated factual answer is left alone,
 * because two questions can rightly have the same answer.
 */
export function repeatsScopeRefusal(answer: string, history: AnswerHistoryMessage[]) {
  if (!SCOPE_REFUSAL.test(answer)) return false;
  const words = (value: string) =>
    new Set(value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const mine = words(answer);
  if (mine.size < 6) return false;
  return history.some((message) => {
    if (message.role !== "assistant") return false;
    const theirs = words(message.content);
    let shared = 0;
    for (const word of mine) if (theirs.has(word)) shared += 1;
    return shared / (mine.size + theirs.size - shared) >= 0.7;
  });
}

const SCOPE_REFUSAL =
  /\b(?:can|could) only (?:help|assist|answer)\b|\bonly (?:able to )?(?:help|assist|answer) with\b|\boutside (?:of )?(?:what i can|the scope|my scope)\b|\bcan(?:not|'t|’t) help with (?:that|this)\b/i;

async function noAnswerReply(
  agent: Agent,
  question: string,
  history: AnswerHistoryMessage[],
  hits: RetrievalHit[],
  { offerContact = false, voice = false }: { offerContact?: boolean; voice?: boolean } = {},
) {
  traceAnswer({ path: "no_answer" });
  const note = ownerContactNote(agent);
  const written = await writeDecline({
    question,
    agentName: visitorFacingName(agent.name) ?? undefined,
    topics: await siteTopics(agent.id, hits),
    history: afterLastHandoff(history).map(({ role, content }) => ({ role, content })),
    ownerNote: note,
    voice,
    providers: providersForAgent({
      llmBaseUrl: agent.llmBaseUrl,
      llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
      modelName: agent.modelName,
    }),
  });
  if (!written) return fallbackReply(agent, question, offerContact);
  const urdu = isUrduScript(question);
  let reply = written;
  const missing = note && !voice ? missingContacts(reply, note) : [];
  if (missing.length) {
    reply += `\n\n${urdu ? "ٹیم سے رابطہ:" : "You can reach the team here:"} ${missing.join(", ")}`;
  }
  if (offerContact) {
    reply += urdu
      ? "\n\nاگر آپ چاہیں تو اپنا فون نمبر یا ای میل دے دیں، ویب سائٹ کی ٹیم آپ سے رابطہ کرے گی۔"
      : "\n\nIf you would like, leave your contact details and the website team can follow up.";
  }
  return reply;
}

/**
 * The reply when the model read the evidence and said it does not answer the
 * question.
 *
 * The old behaviour here was to run the extractive fallback, which pastes the
 * highest-scoring sentences from those same pages. Asked for a format the site
 * does not support, that produced a wall of run-together viewer names: a
 * confident-looking non-answer to a question whose true answer is "no". Saying
 * so and listing what does exist is both honest and more useful.
 */
async function unsupportedAnswer(
  agent: Agent,
  question: string,
  hits: RetrievalHit[],
  confidence: number,
): Promise<AnswerResult> {
  traceAnswer({ path: "unsupported" });
  const pages = alternativePages(hits);
  const list = pages
    .map((hit) => `- [${hit.title}](${hit.url})`)
    .join("\n");
  // A decline that repeats what was asked reads as an answer to that person;
  // one fixed sentence reads as a wall, because it is the same sentence every
  // visitor has ever received. Falls back to the operator's own message when
  // the model is slow or unreachable, so this costs phrasing, never the reply.
  const written = await writeDecline({
    question,
    agentName: visitorFacingName(agent.name) ?? undefined,
    topics: pages.map((hit) => hit.title),
    providers: providersForAgent({
      llmBaseUrl: agent.llmBaseUrl,
      llmApiKey: decryptSecret(agent.llmApiKeyEncrypted),
      modelName: agent.modelName,
    }),
  });
  const opening = written ?? fallbackReply(agent, question);
  const coverHeading = isUrduScript(question)
    ? "یہ ویب سائٹ ان موضوعات کے بارے میں بتاتی ہے:"
    : "Here is what this website does cover:";
  return {
    answer: pages.length
      ? `${opening}\n\n${coverHeading}\n${list}`
      : opening,
    grounded: false,
    confidence,
    citations: [],
  };
}

export async function answerQuestion(
  agent: Agent,
  question: string,
  history: AnswerHistoryMessage[] = [],
  images: Array<{ mimeType: string; base64: string }> = [],
  cachedVisualSearchText?: string | null,
) {
  // Before the handoff check, which would otherwise spend a round-trip
  // classifying "hi", and before retrieval, which has nothing to find in it.
  const social = images.length ? null : smallTalkKind(question);
  if (
    social &&
    !(social === "acknowledgement" && lastTurnAskedSomething(history))
  ) {
    return smallTalkAnswer(agent, social, question, history);
  }

  // Before retrieval, which has nothing to find in an instruction-extraction
  // attempt, and before the handoff check, which would offer to fetch a person.
  if (!images.length && asksToBreakCharacter(question)) {
    return characterDeclineAnswer(agent);
  }

  const intent = await conversationIntent(agent, question, history);
  if (intent === "human_handoff") {
    // "Book a demo with your team" reads as a request for a person, but a
    // booking link the customer set up is the better answer. Only checked
    // when the chatbot has actions; an explicit "a human please" picks none.
    const acted = images.length ? null : await actionAnswer(agent, question, history);
    return acted ?? humanSupportAnswer(agent);
  }
  if (intent === "small_talk" && !images.length) {
    return smallTalkAnswer(agent, "chat", question, history);
  }

  if (!images.length) {
    const acted = await actionAnswer(agent, question, history);
    if (acted) return acted;
  }

  const pinned = await findPinnedAnswer(agent.id, question);
  if (pinned) {
    traceAnswer({ path: "pinned" });
    return {
      answer: pinned.answer,
      billable: false,
      grounded: true,
      confidence: 1,
      citations: agent.showCitations
        ? [
            {
              chunkId: pinned.id,
              title: `Pinned: ${pinned.title}`,
              excerpt: pinned.answer.slice(0, 220),
            },
          ]
        : [],
    };
  }

  if (asksForLatestLink(question)) {
    const latest = await findLatestIndexedLink(agent.id);
    if (latest) {
      traceAnswer({ path: "latest_link" });
      return {
        answer: `Here is the latest indexed post:\n[${latest.title}](${latest.url})`,
        grounded: true,
        confidence: 1,
        citations: agent.showCitations ? [latest] : [],
      };
    }
  }

  if (!images.length && asksForContextualLink(question)) {
    const priorCitation = contextualCitation(question, history);
    if (priorCitation?.url) {
      traceAnswer({ path: "contextual_link" });
      return {
        answer: `Here is the article you were discussing:\n[${priorCitation.title}](${priorCitation.url})`,
        grounded: true,
        confidence: 1,
        citations: agent.showCitations ? [priorCitation] : [],
      };
    }
  }

  const visualSearchText =
    cachedVisualSearchText?.trim() ||
    (images.length
      ? await describeImagesForSearch({
          model:
            process.env.VISION_LLM_MODEL?.trim() ||
            agent.modelName ||
            defaultLlmModel(),
          images,
        })
      : null);
  const retrievalQuestion = [
    visualSearchText,
    contextualRetrievalQuestion(question, history),
  ]
    .filter(Boolean)
    .join("\n");
  const threshold = agent.strictMode ? 0.3 : 0.18;
  // An image already produced its own search text, and a picture cannot be
  // misspelled, so the repair pass only applies to typed questions.
  const { hits, confidence } = images.length
    ? await hybridRetrieve(agent.id, retrievalQuestion).then((found) => ({
        hits: found,
        confidence: retrievalConfidence(found[0]),
      }))
    : await retrieveWithRepair(
        agent,
        retrievalQuestion,
        question,
        threshold,
        selectionPoolSize(agent, question),
      );
  if (images.length && asksToFindPageFromImage(question)) {
    const matched = hits.find(
      (hit): hit is RetrievalHit & { url: string } =>
        Boolean(hit.url) &&
        sourceSpecificity(hit.url!, hit.title) > 0 &&
        (
          hit.titleScore >= 0.34 ||
          (hit.titleScore >= 0.2 && hit.lexicalScore >= 0.2)
        ),
    );
    if (matched) {
      const citation = {
        chunkId: matched.chunkId,
        title: matched.title,
        url: matched.url,
        excerpt: matched.content.slice(0, 260),
      };
      traceAnswer({ path: "image_page_match" });
      return {
        answer: `I found the matching page:\n[${matched.title}](${matched.url})`,
        grounded: true,
        confidence: Math.max(0.9, matched.titleScore),
        citations: agent.showCitations ? [citation] : [],
      };
    }
    traceAnswer({ path: "image_no_match" });
    return {
      answer: visualSearchText
        ? `I could read “${visualSearchText}” from the image, but I couldn’t match it confidently to an indexed page on this website.`
        : "I couldn’t read enough identifying text from the image to match it confidently to an indexed page on this website.",
      grounded: false,
      confidence: 0,
      citations: [],
    };
  }
  // A link request the previous turn could not satisfy goes to the model with
  // the conversation, which knows which product was being discussed. Picking
  // the top retrieval hit here returned tag and category pages for "the link
  // to that product", because the request itself names no product.
  const best = hits[0];
  if (images.length) {
    const imageEvidence = hits.length
      ? coherentEvidence(hits, question)
      : [];
    const generated = await llmAnswer(
      agent,
      question,
      imageEvidence,
      history,
      images,
    );
    if (generated.status === "answered") {
      traceAnswer({ path: "generated" });
      return {
        answer: addRequestedEvidenceLinks(
          verifyContactLinks(cleanGeneratedAnswer(generated.text), await contactSourceFor(agent, imageEvidence, cleanGeneratedAnswer(generated.text))),
          question,
          imageEvidence,
        ),
        grounded: true,
        confidence: Math.max(confidence, 0.75),
        citations: agent.showCitations
          ? citedEvidence(generated.text, imageEvidence).map((hit) => ({
              chunkId: hit.chunkId,
              title: hit.title,
              url: hit.url,
              excerpt: hit.content.slice(0, 260),
            }))
          : [],
      };
    }
  }
  // The model reads the search results and keeps the passages that answer the
  // question. Its verdict outranks the search score in both directions: a
  // passage it picked is answered from even when the score was low ("are you
  // open on Sundays" against "Office Hours: Mon-Sun"), and when it picked
  // none, the question is declined however well the words matched.
  const selected = images.length
    ? null
    : await modelSelectedEvidence(agent, question, history, hits);
  if (
    !best ||
    selected?.length === 0 ||
    (confidence < threshold && !selected?.length)
  ) {
    const previousAssistant = [...history]
      .reverse()
      .find((message) => message.role === "assistant");
    const repeatedFailure = previousAssistant?.grounded === false;
    return {
      answer: await noAnswerReply(agent, question, history, hits, {
        offerContact: repeatedFailure,
      }),
      grounded: false,
      confidence,
      citations: [],
      action: repeatedFailure ? handoffAction : undefined,
    };
  }
  const answerConfidence = selected?.length
    ? Math.max(confidence, threshold)
    : confidence;

  const evidenceHits = selected?.length ? selected : coherentEvidence(hits, question);
  const generated =
    agent.modelProvider === "ollama"
      ? await llmAnswer(agent, question, evidenceHits, history, images)
      : ({ status: "unavailable" } as const);

  // Retrieval found pages, but the model judged that they do not answer this.
  // Only the extractive path could contradict that, and it does so by pasting
  // the very text the model just rejected.
  if (generated.status === "declined") {
    return unsupportedAnswer(agent, question, evidenceHits, answerConfidence);
  }

  const answered = generated.status === "answered" ? generated.text : null;
  const listFallback = answered
    ? null
    : projectListFallback(question, evidenceHits);
  const extracted = answered
    ? null
    : listFallback
      ? null
      : extractiveAnswer(question, evidenceHits);
  traceAnswer({ path: answered ? "generated" : listFallback ? "list_fallback" : "extractive" });
  const answer = answered
    ? addRequestedEvidenceLinks(
        verifyContactLinks(cleanGeneratedAnswer(answered), await contactSourceFor(agent, evidenceHits, cleanGeneratedAnswer(answered))),
        question,
        evidenceHits,
      )
    : listFallback?.answer ?? extracted?.answer ?? "";
  if (!answer || repeatsScopeRefusal(answer, history)) {
    return {
      answer: await noAnswerReply(agent, question, history, hits),
      grounded: false,
      confidence,
      citations: [],
    };
  }
  const answeredHits = answered
    ? citedEvidence(answered, evidenceHits)
    : listFallback?.hits ?? extracted?.hits ?? [];
  return {
    answer,
    grounded: true,
    confidence: answerConfidence,
    citations: agent.showCitations
      ? answeredHits.map((hit) => ({
          chunkId: hit.chunkId,
          title: hit.title,
          url: hit.url,
          excerpt: hit.content.slice(0, 260),
        }))
      : [],
    followUps: agent.followUpSuggestions
      ? suggestFollowUps({
          hits,
          question,
          // Pages this answer already covered are not a next step.
          answeredDocumentIds: [
            ...answeredHits.map((hit) => hit.documentId),
            ...evidenceHits.map((hit) => hit.documentId),
          ],
        })
      : undefined,
  };
}

export type AnswerCitation = {
  chunkId: string;
  title: string;
  url?: string;
  excerpt: string;
};

export type AnswerResult = {
  answer: string;
  grounded: boolean;
  confidence: number;
  citations: AnswerCitation[];
  action?: ChatUiAction;
  /** Tappable next questions, all answerable from the current index. */
  followUps?: string[];
  /**
   * False when the reply does not use the monthly AI reply allowance:
   * greetings and small talk, pinned answers, handoffs. Anything else counts.
   */
  billable?: boolean;
};

export type AnswerStreamEvent =
  /** Incremental model output, safe to speak and to render as it arrives. */
  | { type: "delta"; text: string }
  /** Authoritative result; replaces any accumulated delta text. */
  | ({ type: "final" } & AnswerResult);

/**
 * Streaming counterpart of `answerQuestion`, built for the realtime voice
 * gateway.
 *
 * Only the model-generated branch can stream. Every other branch (handoff,
 * pinned answers, direct link lookups, retrieval fallbacks) resolves in a
 * single step, so those yield just a `final` event.
 */
export async function* answerQuestionStream(
  agent: Agent,
  question: string,
  history: AnswerHistoryMessage[] = [],
  { voice = false, signal }: { voice?: boolean; signal?: AbortSignal } = {},
): AsyncGenerator<AnswerStreamEvent> {
  const nonStreaming = async (): Promise<AnswerResult | null> => {
    const social = smallTalkKind(question);
    if (
      social &&
      !(social === "acknowledgement" && lastTurnAskedSomething(history))
    ) {
      return smallTalkAnswer(agent, social, question, history, { voice });
    }
    // On a call, the extra model round trip that classifies intent costs about
    // a second of silence before every answer. An explicit request for a
    // person is still caught by the phrase check, and reactions and "who are
    // you" by the word check above.
    const intent = voice
      ? asksForHumanSupport(question)
        ? ("human_handoff" as const)
        : ("knowledge" as const)
      : await conversationIntent(agent, question, history);
    if (intent === "human_handoff") {
      // As in answerQuestion: a configured booking link beats a handoff.
      return (await actionAnswer(agent, question, history)) ?? humanSupportAnswer(agent);
    }
    if (intent === "small_talk") {
      return smallTalkAnswer(agent, "chat", question, history, { voice });
    }
    const acted = await actionAnswer(agent, question, history);
    if (acted) return acted;
    const pinned = await findPinnedAnswer(agent.id, question);
    if (pinned) {
      traceAnswer({ path: "pinned" });
      return {
        answer: pinned.answer,
        billable: false,
        grounded: true,
        confidence: 1,
        citations: agent.showCitations
          ? [
              {
                chunkId: pinned.id,
                title: `Pinned: ${pinned.title}`,
                excerpt: pinned.answer.slice(0, 220),
              },
            ]
          : [],
      };
    }
    if (asksForLatestLink(question)) {
      const latest = await findLatestIndexedLink(agent.id);
      if (latest) {
        traceAnswer({ path: "latest_link" });
        return {
          answer: `Here is the latest indexed post:\n[${latest.title}](${latest.url})`,
          grounded: true,
          confidence: 1,
          citations: agent.showCitations ? [latest] : [],
        };
      }
    }
    if (asksForContextualLink(question)) {
      const priorCitation = contextualCitation(question, history);
      if (priorCitation?.url) {
        traceAnswer({ path: "contextual_link" });
        return {
          answer: `Here is the article you were discussing:\n[${priorCitation.title}](${priorCitation.url})`,
          grounded: true,
          confidence: 1,
          citations: agent.showCitations ? [priorCitation] : [],
        };
      }
    }
    return null;
  };

  const shortcut = await nonStreaming();
  if (shortcut) {
    yield { type: "final", ...shortcut };
    return;
  }
  if (signal?.aborted) return;

  const retrievalQuestion = contextualRetrievalQuestion(question, history);
  const threshold = agent.strictMode ? 0.3 : 0.18;
  const { hits, confidence } = await retrieveWithRepair(
    agent,
    retrievalQuestion,
    question,
    threshold,
    selectionPoolSize(agent, question, voice),
  );
  if (signal?.aborted) return;

  const best = hits[0];
  const selected = await modelSelectedEvidence(agent, question, history, hits, voice);
  if (signal?.aborted) return;

  if (
    !best ||
    selected?.length === 0 ||
    (confidence < threshold && !selected?.length)
  ) {
    const previousAssistant = [...history]
      .reverse()
      .find((message) => message.role === "assistant");
    const repeatedFailure = previousAssistant?.grounded === false;
    yield {
      type: "final",
      answer: await noAnswerReply(agent, question, history, hits, {
        offerContact: repeatedFailure,
        voice,
      }),
      grounded: false,
      confidence,
      citations: [],
      action: repeatedFailure ? handoffAction : undefined,
    };
    return;
  }

  const answerConfidence = selected?.length
    ? Math.max(confidence, threshold)
    : confidence;
  const evidenceHits = selected?.length ? selected : coherentEvidence(hits, question);
  const context = evidenceHits
    .map(
      (hit, index) =>
        `[${index + 1}] ${hit.title}${hit.url ? ` (${hit.url})` : ""}\n${hit.content}`,
    )
    .join("\n\n");

  // An empty `generated` means the model produced nothing usable, which sends
  // the answer down the same retrieval fallbacks the non-streaming path uses.
  let generated = "";
  let declined = false;
  let failed = false;

  traceAnswer({ evidence: evidenceHits.map((hit) => hit.chunkId) });
  if (agent.modelProvider === "ollama") {
    try {
      for await (const chunk of streamGroundedAnswer({
        // A fast model for calls (VOICE_LLM_MODEL): time to the first word is
        // what a caller hears, and spoken replies are short.
        model:
          (voice && process.env.VOICE_LLM_MODEL?.trim()) ||
          agent.modelName ||
          defaultLlmModel(),
        systemPrompt: agent.systemPrompt,
        context,
        question: conversationQuestion(question, history),
        temperature: agent.temperature,
        voice,
        signal,
      })) {
        if (chunk.type === "insufficient") {
          generated = "";
          if (chunk.reason === "declined") declined = true;
          else failed = true;
          break;
        }
        if (chunk.type === "delta") {
          yield { type: "delta", text: chunk.text };
        }
        if (chunk.type === "done") generated = chunk.text;
      }
    } catch (error) {
      if (signal?.aborted) return;
      logger.warn({ error }, "Streaming voice generation failed");
      generated = "";
      failed = true;
    }
  }

  if (signal?.aborted) return;

  // The stream produced nothing usable for a reason unrelated to the evidence:
  // an outage, a timeout, or a reasoning model that spent its budget thinking.
  // The non-streaming call walks the provider chain and moves past an empty
  // completion, so it gets one try before anything is pasted.
  if (failed && agent.modelProvider === "ollama") {
    const retried = await llmAnswer(agent, question, evidenceHits, history, []);
    if (retried.status === "answered") generated = retried.text;
    else if (retried.status === "declined") declined = true;
  }
  if (signal?.aborted) return;
  if (agent.modelProvider === "ollama") {
    traceAnswer({ generation: generated ? "answered" : declined ? "declined" : "unavailable" });
  }

  // The model read these pages and said they do not answer the question. The
  // extractive fallback would answer anyway by pasting the very text it
  // rejected - navigation, cart widgets and all - so decline instead.
  if (!generated && declined) {
    yield {
      type: "final",
      ...(await unsupportedAnswer(agent, question, evidenceHits, answerConfidence)),
    };
    return;
  }

  const listFallback = generated
    ? null
    : projectListFallback(question, evidenceHits);
  const extracted =
    generated || listFallback ? null : extractiveAnswer(question, evidenceHits);
  traceAnswer({ path: generated ? "generated" : listFallback ? "list_fallback" : "extractive" });
  const answer = generated
    ? addRequestedEvidenceLinks(
        verifyContactLinks(cleanGeneratedAnswer(generated), await contactSourceFor(agent, evidenceHits, cleanGeneratedAnswer(generated))),
        question,
        evidenceHits,
      )
    : listFallback?.answer ?? extracted?.answer ?? "";

  if (!answer || repeatsScopeRefusal(answer, history)) {
    yield {
      type: "final",
      answer: await noAnswerReply(agent, question, history, hits, { voice }),
      grounded: false,
      confidence,
      citations: [],
    };
    return;
  }

  const answeredHits = generated
    ? citedEvidence(generated, evidenceHits)
    : listFallback?.hits ?? extracted?.hits ?? [];
  yield {
    type: "final",
    answer,
    grounded: true,
    confidence: answerConfidence,
    followUps: agent.followUpSuggestions
      ? suggestFollowUps({
          hits,
          question,
          answeredDocumentIds: [
            ...answeredHits.map((hit) => hit.documentId),
            ...evidenceHits.map((hit) => hit.documentId),
          ],
        })
      : undefined,
    citations: agent.showCitations
      ? answeredHits.map((hit) => ({
          chunkId: hit.chunkId,
          title: hit.title,
          url: hit.url,
          excerpt: hit.content.slice(0, 260),
        }))
      : [],
  };
}
