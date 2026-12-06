/**
 * Pages that are theme or CMS filler rather than the business's own words.
 *
 * Indexing them is worse than useless. A WooCommerce install ships a "Refund
 * and Returns Policy" page that begins "This is a sample page." and describes
 * a 30-day policy for perishable goods; a visitor who asks a web agency about
 * refunds was told that policy as fact. A lorem ipsum FAQ page is noise that
 * outranks real pages on questions with the word "FAQ" in them.
 */

const SAMPLE_PAGE_OPENINGS = [
  /^this is a sample page\b/i,
  /^this is an example page\b/i,
  /^welcome to wordpress\. this is your first post\b/i,
];

const LOREM_MARKERS =
  /\b(?:lorem ipsum|dolor sit amet|consectetur adipiscing|adipiscing elit|sed do eiusmod|ipsum dolor|dummy text)\b/i;

/** Why a page is filler, or null when it reads as real content. */
export function placeholderReason(text: string, titleAndUrl = ""): string | null {
  const clean = text.replace(/\s+/g, " ").trim();
  if (SAMPLE_PAGE_OPENINGS.some((pattern) => pattern.test(clean))) {
    return "The page is the sample text a theme or plugin installs, not the business's own content, so it was skipped.";
  }
  if (!LOREM_MARKERS.test(clean)) return null;
  // A page about lorem ipsum ("Lorem Ipsum Generator Explained", a lorem
  // ipsum tool) quotes it on purpose and is real content.
  if (/lorem|ipsum|placeholder|dummy[\s_-]?text/i.test(titleAndUrl)) return null;
  // A page with a stray lorem ipsum block still has real content worth
  // keeping. Only skip it when the filler is most of the page.
  const sentences = clean.split(/(?<=[.!?])\s+/);
  const filler = sentences
    .filter((sentence) => LOREM_MARKERS.test(sentence) || /\blorem\b|\bipsum\b/i.test(sentence))
    .reduce((total, sentence) => total + sentence.length, 0);
  return filler / clean.length >= 0.5
    ? "The page is mostly placeholder text (lorem ipsum), so it was skipped."
    : null;
}
