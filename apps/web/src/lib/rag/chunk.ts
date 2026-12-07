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
  //
  // Sentences of one paragraph are rejoined with a space, paragraphs with a
  // line break. Joining everything with a space turned a price list into one
  // run-on line, "... (Manual) Available as Regular Course £470 / Course 10
  // HOURS COURSE ...", where a price sits between two names and was read as
  // belonging to the wrong one.
  const blocks = clean
    .split(/\n\n+/)
    .flatMap((paragraph) =>
      paragraph
        .split(/(?<=[.!?])\s+/)
        .map((block) => block.trim())
        .filter(Boolean)
        .map((text, index) => ({ text, separator: index === 0 ? "\n" : " " })),
    );

  const output: TextChunk[] = [];
  let current = "";
  for (const { text: block, separator } of blocks) {
    if (current && `${current}${separator}${block}`.length > targetCharacters) {
      output.push({
        content: current,
        position: output.length,
        tokenCount: Math.ceil(current.length / 4),
      });
      // Start the overlap on a word boundary, not halfway through a word.
      const tail = current.slice(-overlapCharacters).replace(/^\S*\s+/, "");
      current = `${tail}${separator}${block}`.trim();
    } else {
      current = current ? `${current}${separator}${block}` : block;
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
