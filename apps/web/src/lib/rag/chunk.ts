export type TextChunk = {
  content: string;
  position: number;
  tokenCount: number;
};

export function chunkText(
  value: string,
  targetCharacters = 1_200,
  overlapCharacters = 180,
): TextChunk[] {
  const clean = value
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!clean) return [];

  // Sentences end at punctuation followed by whitespace. Splitting on every
  // "." broke "info@site.com", "site.com/page" and "e.g." in two, and the
  // pieces were joined back with a space, so stored passages read
  // "info@site. com" and searches for the address missed.
  const blocks = clean
    .split(/\n\n+/)
    .flatMap((block) => block.split(/(?<=[.!?])\s+/))
    .map((block) => block.trim())
    .filter(Boolean);

  const output: TextChunk[] = [];
  let current = "";
  for (const block of blocks) {
    if (current && `${current} ${block}`.length > targetCharacters) {
      output.push({
        content: current,
        position: output.length,
        tokenCount: Math.ceil(current.length / 4),
      });
      // Start the overlap on a word boundary, not halfway through a word.
      const tail = current.slice(-overlapCharacters).replace(/^\S*\s+/, "");
      current = `${tail} ${block}`.trim();
    } else {
      current = current ? `${current} ${block}` : block;
    }
  }
  if (current.length >= 40) {
    output.push({
      content: current,
      position: output.length,
      tokenCount: Math.ceil(current.length / 4),
    });
  }
  return output;
}
