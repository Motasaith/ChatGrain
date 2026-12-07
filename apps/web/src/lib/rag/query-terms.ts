/**
 * Query term selection for keyword retrieval.
 *
 * Kept apart from `retrieve.ts` so it stays a pure function: term selection
 * decides more than half of an answer's confidence score, and it needs to be
 * testable without a database.
 */

/**
 * Words that carry no topic in any corpus - English function words and the
 * scaffolding of a question.
 *
 * Site-specific words do NOT belong here. A term that means nothing on one
 * site is the whole query on another, which is why the site's own vocabulary
 * is derived per agent instead.
 */
const GENERIC_STOP_WORDS = new Set([
  "the", "and", "what", "where", "when", "which", "with", "from", "this",
  "that", "you", "your", "our", "are", "was", "were", "will", "does", "its",
  "how", "can", "could", "would", "please", "give", "have", "about", "need",
  "want", "build", "final", "year", "tell", "something", "uses", "using",
  "more", "information", "info", "because", "working", "similar", "related",
  "enlist", "list", "titles", "urls", "article", "articles", "website",
  "site", "know", "looking",
  // Words a visitor uses to mean "the thing I am talking to", exactly as they
  // use "website". Leaving them out was a real refusal: "what does this website
  // offer" reduced to ["offers"] and answered at confidence 0.376, while "what
  // does this company offer" kept ["company", "offers"], matched the handful of
  // blog posts that happen to contain the word, and died at 0.276 against a 0.3
  // gate. Same question, opposite outcome, decided entirely by which synonym the
  // visitor reached for.
  //
  // These stay generic rather than site-specific: none of them names a topic
  // when someone is asking what they are looking at. Dropping one is also safe
  // when it is all there is, because a filter that empties the query is not
  // applied at all - see `base` below.
  "company", "companies", "business", "businesses", "brand", "brands",
  "organisation", "organization", "org", "firm", "shop", "store",
  // Question scaffolding that is three letters or longer, so the length rule
  // never removed it. "How much is the 10 hours course?" kept "much", which
  // every page lacks equally and so only diluted the words that mattered.
  "for", "much", "many", "any", "did", "has", "had", "may", "who", "why",
  "there", "their", "they", "them", "she", "her", "his", "him", "not", "but",
  "than", "then", "also", "just", "very", "into", "get", "got", "should",
  "must", "shall", "might", "been", "being", "here", "some", "all", "cant",
  "dont", "doesnt", "anyone", "someone",
  // Rare on most sites, so weighting terms by rarity let them decide the
  // ranking: "any job openings right now?" went to the one page that said
  // "right now" instead of the jobs page.
  "right", "now", "currently", "between", "anything", "everything",
]);

/**
 * A question's words, numbers included.
 *
 * Words shorter than three letters carry no topic ("is", "to", "an"), but a
 * one- or two-digit number is often the entire question. Dropping "10" from
 * "How much is the 10 hours course?" left "hours course", which matched all
 * thirty course pages of a driving school equally, and the visitor was told
 * the 10-hour course does not exist.
 */
const QUESTION_WORD = /[\p{L}\p{N}]{3,}|\p{N}{1,2}/gu;

/**
 * A number that says how many results to give ("list 3 projects", "top 5",
 * "give me 2 examples") rather than naming the thing asked about.
 */
const RESULT_COUNT =
  /\b(?:(?:en)?list|give(?:\s+me)?|show(?:\s+me)?|suggest|recommend|name|share|send(?:\s+me)?|top|best|first)\s+(\p{N}{1,2})\b/giu;

function withoutResultCounts(query: string) {
  return query.replace(RESULT_COUNT, (match, count: string) =>
    match.slice(0, match.length - count.length),
  );
}

/** The word without a plural, "-ing" or "-ed" ending; never under 3 letters. */
function termStem(term: string) {
  for (const suffix of ["ies", "es", "s", "ing", "ed"]) {
    if (!term.endsWith(suffix) || (suffix === "s" && term.endsWith("ss"))) continue;
    const stem = term.slice(0, -suffix.length);
    if (stem.length >= 3) return stem;
  }
  return term;
}

/**
 * Whether lowercased text contains a query term.
 *
 * A word matches at the start of a word, so "hour" finds "hours" but "men"
 * does not find "women": as a plain substring it did, and "do you teach
 * men?" matched every page of a ladies-only school perfectly. A plural or
 * "-ing"/"-ed" ending is dropped first, so "inboxes" finds "inbox" and
 * "openings" finds "opening", as Postgres full-text search already does. A
 * number must stand on its own: "10" is not in "£1040", "2010" or "10.5".
 */
export function textHasTerm(lower: string, term: string) {
  if (!/^\p{N}+$/u.test(term)) {
    const escaped = termStem(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}`, "u").test(lower);
  }
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{N}.,])${escaped}(?![\\p{N}]|[.,]\\p{N})`, "u").test(lower);
}

/**
 * How much each term should count, from how many of the candidate pages
 * contain it.
 *
 * Every term used to count the same. On a driving school, "hours", "course"
 * and "lesson" are in thirty page titles while "Fleet", "dual" or "10" are in
 * one or two, so a page matching the common words outranked the one page that
 * matched the word the visitor actually cared about. The weight is the usual
 * inverse document frequency, computed over the pages retrieval is already
 * looking at, so it costs no extra query.
 */
export function termWeights(terms: string[], pages: string[]) {
  const total = Math.max(pages.length, 1);
  const lowered = pages.map((page) => page.toLowerCase());
  const weights = new Map<string, number>();
  for (const term of terms) {
    const containing = lowered.filter((page) => textHasTerm(page, term)).length;
    weights.set(term, Math.log(1 + total / Math.max(containing, 1)));
  }
  return weights;
}

/**
 * Weighted share of the terms found in a text, between 0 and 1.
 */
export function weightedOverlap(
  lowerText: string,
  terms: string[],
  weights: Map<string, number>,
) {
  let found = 0;
  let total = 0;
  for (const term of terms) {
    const weight = weights.get(term) ?? 1;
    total += weight;
    if (textHasTerm(lowerText, term)) found += weight;
  }
  return total > 0 ? found / total : 0;
}

/** Beyond this a query is a paste, not a question. */
const MAX_TERMS = 24;

/**
 * The site's own name, which every page on it matches.
 *
 * Derived from the domain rather than configured, so it works for every
 * customer without anyone having to notice the problem first. Only multi-word
 * labels are split: "projects-raspberry" yields two real words, whereas
 * inventing "calculators" out of "homeofcalculators" would strip the exact
 * term visitors search for.
 */
export function siteStopWords(rootUrls: string[]) {
  const words = new Set<string>();
  for (const rootUrl of rootUrls) {
    let hostname: string;
    try {
      hostname = new URL(rootUrl).hostname;
    } catch {
      continue;
    }
    const labels = hostname
      .replace(/^www\./, "")
      .split(".")
      // The TLD is never a topic word.
      .slice(0, -1);
    for (const label of labels) {
      for (const word of label.split(/[-_]+/)) {
        if (word.length < 3) continue;
        words.add(word);
        // Visitors switch freely between "raspberry project" and "projects",
        // and the keyword index is not stemmed at this stage.
        words.add(word.endsWith("s") ? word.slice(0, -1) : `${word}s`);
      }
    }
  }
  return words;
}

/**
 * "how does the time calculator work" asks about a calculator, not about work.
 *
 * Handled as a phrase rather than by adding "work" to the stopword list,
 * because "work calculator" is a real page on that same site and a blanket
 * stopword would make it unfindable.
 */
const TRAILING_VERB_PHRASE =
  /^how\s+(?:do|does|did|is|are|can)\b.*\b(?:works?|working)\b[\s?.!]*$/i;

/**
 * "what tools do you offer" asks about tools. Once words are weighted by how
 * rare they are, "offer" outweighed "tools" on a site where every page says
 * tools, and the pricing page ("our Pro plan offers...") beat the tool list.
 * Only the verb after "you"/"we" goes: "what does this website offer" has
 * nothing else to search on, and "any offers?" is asking about offers.
 */
const SERVICE_VERB = /\b(you|we)\s+(?:offer|provide|sell|supply|stock)\b/gi;

function stripFramingVerb(query: string) {
  const trimmed = TRAILING_VERB_PHRASE.test(query.trim())
    ? query.replace(/\b(?:works?|working)\b[\s?.!]*$/i, " ")
    : query;
  return trimmed.replace(SERVICE_VERB, "$1");
}

export function retrievalQueryTerms(
  query: string,
  { siteWords }: { siteWords?: Set<string> } = {},
) {
  const raw = [
    ...new Set(
      withoutResultCounts(stripFramingVerb(query))
        .toLowerCase()
        .match(QUESTION_WORD) ?? [],
    ),
  ];

  // Each narrowing is only applied if something survives it. A query stripped
  // to nothing scores zero on both the lexical and title components - 55% of
  // the confidence weight - so every answer to it falls under the grounding
  // threshold and the agent refuses a question it could have answered.
  const withoutGeneric = raw.filter((term) => !GENERIC_STOP_WORDS.has(term));
  const base = withoutGeneric.length ? withoutGeneric : raw;

  if (!siteWords?.size) return base.slice(0, MAX_TERMS);
  const discriminating = base.filter((term) => !siteWords.has(term));
  return (discriminating.length ? discriminating : base).slice(0, MAX_TERMS);
}
