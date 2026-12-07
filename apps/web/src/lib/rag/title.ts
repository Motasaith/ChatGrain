/** Separators a CMS uses between the page title and the site name. */
const TITLE_SEPARATORS = /\s+[|–—]\s+|\s+-\s+/;

/**
 * Strips the trailing site name that most CMSes append to every title.
 *
 * Requiring whitespace around the separator leaves hyphenated words like
 * "Set-up" intact.
 */
export function cleanPageTitle(title: string) {
  const collapsed = title.replace(/\s+/g, " ").trim();
  return (collapsed.split(TITLE_SEPARATORS)[0] ?? collapsed).trim();
}

/**
 * Strips the title segments most pages share, which name the site rather
 * than the page.
 *
 * `cleanPageTitle` keeps only the first segment, which is wrong whenever the
 * page's name comes second: "Simple plans for every website. | Pricing ·
 * ChatGrain" lost "Pricing", and "I want pricing" ranked the use-cases page
 * first. Here a segment goes only when at least three titles, and two in five,
 * carry it; a title made only of shared segments is kept whole.
 */
export function sharedTitleSegmentStripper(titles: string[]) {
  const distinct = [...new Set(titles.map((title) => title.replace(/\s+/g, " ").trim()))];
  const counts = new Map<string, number>();
  for (const title of distinct) {
    for (const segment of new Set(title.toLowerCase().split(TITLE_SEPARATORS))) {
      counts.set(segment.trim(), (counts.get(segment.trim()) ?? 0) + 1);
    }
  }
  const shared = new Set(
    [...counts]
      .filter(([, count]) => count >= 3 && count >= distinct.length * 0.4)
      .map(([segment]) => segment),
  );
  return (title: string) => {
    const segments = title.replace(/\s+/g, " ").trim().split(TITLE_SEPARATORS);
    const kept = segments.filter((segment) => !shared.has(segment.trim().toLowerCase()));
    return (kept.length ? kept : segments).join(" ").trim();
  };
}

/**
 * The site's name, read from the suffix its CMS appends to page titles.
 *
 * Owners name chatbots for their dashboard ("LFDS Agent"), and such labels
 * are not shown to visitors, which left the assistant unable to say whose
 * website it was on: asked "which website?" four times, it answered "the
 * website you're currently on". Every page of that site is titled
 * "... - Ladies First Driving School", which is the name a visitor knows.
 */
export function siteNameFromTitles(titles: string[]) {
  const counts = new Map<string, { name: string; count: number }>();
  let titled = 0;
  for (const title of titles) {
    const parts = title.replace(/\s+/g, " ").trim().split(TITLE_SEPARATORS);
    if (parts.length < 2) continue;
    titled += 1;
    const name = parts[parts.length - 1].trim();
    if (name.length < 3 || name.length > 60) continue;
    const key = name.toLowerCase();
    const entry = counts.get(key) ?? { name, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  const best = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  if (!best) return null;
  return best.count >= 3 && best.count >= titled * 0.5 ? best.name : null;
}

/**
 * How much of the title the query accounts for, ignoring the site name.
 *
 * `titleScore` asks whether the query's words appear in the title, which
 * cannot tell "Time Calculator" from "Screen Time Calculator" - both contain
 * every word of "time calculator". This asks the opposite question, so a title
 * padded with words the visitor did not ask for ranks below an exact one.
 */
export function titlePrecision(title: string, terms: string[]) {
  if (!terms.length) return 0;
  // Numbers count as title words: "10 HOURS COURSE" and "35 HOURS COURSE"
  // differ only in theirs.
  const words = cleanPageTitle(title)
    .toLowerCase()
    .match(/[\p{L}\p{N}]{3,}|\p{N}{1,2}/gu);
  if (!words?.length) return 0;
  const isNumber = (value: string) => /^\p{N}+$/u.test(value);
  const covered = words.filter((word) =>
    terms.some((term) =>
      isNumber(word) || isNumber(term)
        ? word === term
        : // Substring either way so "calculators" is covered by "calculator".
          word.includes(term) || term.includes(word),
    ),
  ).length;
  return covered / words.length;
}
