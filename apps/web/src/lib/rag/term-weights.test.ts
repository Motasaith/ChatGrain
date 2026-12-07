import { describe, expect, it } from "vitest";
import {
  retrievalQueryTerms,
  termWeights,
  textHasTerm,
  weightedOverlap,
} from "./query-terms";
import { sharedTitleSegmentStripper, siteNameFromTitles, titlePrecision } from "./title";

// Titles as a driving school publishes them: thirty course pages that differ
// only in the number of hours and the transmission.
const COURSE_TITLES = [10, 15, 20, 25, 30, 35, 40, 48].flatMap((hours) =>
  ["Manual", "Auto"].map(
    (kind) => `${hours} HOURS COURSE (${kind}) - Ladies First Driving School`,
  ),
);

describe("retrievalQueryTerms with numbers", () => {
  it("keeps the number that names the course", () => {
    expect(retrievalQueryTerms("How much is the 10 hours course?")).toEqual([
      "10",
      "hours",
      "course",
    ]);
    expect(retrievalQueryTerms("What is the price of the 5 hour package?")).toContain("5");
  });

  it("drops a number that only says how many results to list", () => {
    expect(retrievalQueryTerms("list 3 weather projects")).toEqual(["weather", "projects"]);
    expect(retrievalQueryTerms("show me the top 5 courses")).not.toContain("5");
    // "any" asks whether such a thing exists; the number still names it.
    expect(retrievalQueryTerms("do you have any 10 hour courses")).toContain("10");
  });

  it("drops the service verb after 'you' but keeps it when it is all there is", () => {
    expect(retrievalQueryTerms("what tools do you offer ?")).toEqual(["tools"]);
    expect(retrievalQueryTerms("do you have any offers")).toContain("offers");
  });

  it("drops question scaffolding such as 'much' and 'for'", () => {
    expect(retrievalQueryTerms("how much extra for the intensive add-on")).toEqual([
      "extra",
      "intensive",
      "add",
    ]);
  });
});

describe("textHasTerm", () => {
  it("matches words from their start", () => {
    expect(textHasTerm("10 hours course", "hour")).toBe(true);
    expect(textHasTerm("lessons for women only", "men")).toBe(false);
    expect(textHasTerm("lessons for men", "men")).toBe(true);
  });

  it("drops plural and verb endings before matching", () => {
    expect(textHasTerm("the conversation inbox", "inboxes")).toBe(true);
    expect(textHasTerm("current job opening", "openings")).toBe(true);
    expect(textHasTerm("our refund policy", "policies")).toBe(true);
    expect(textHasTerm("booking fee", "fees")).toBe(true);
  });

  it("matches a number only where it stands alone", () => {
    expect(textHasTerm("10 hours course (auto)", "10")).toBe(true);
    expect(textHasTerm("the 10-hour course", "10")).toBe(true);
    expect(textHasTerm("costs £1040 in total", "10")).toBe(false);
    expect(textHasTerm("since 2010", "10")).toBe(false);
    expect(textHasTerm("rated 10.5", "10")).toBe(false);
  });
});

describe("termWeights", () => {
  it("weights a rare term above one on every page", () => {
    const pages = [...COURSE_TITLES, "Areas we cover: Bracknell, Fleet, Yateley"];
    const weights = termWeights(["fleet", "hours"], pages);
    expect(weights.get("fleet")!).toBeGreaterThan(weights.get("hours")! * 3);
  });
});

describe("ranking course pages by number", () => {
  it("puts the asked-for course ahead of the others", () => {
    const terms = retrievalQueryTerms("How much is the 10 hours course?");
    const weights = termWeights(terms, COURSE_TITLES);
    const score = (title: string) =>
      weightedOverlap(title.toLowerCase(), terms, weights) + titlePrecision(title, terms);
    const ranked = [...COURSE_TITLES].sort((a, b) => score(b) - score(a));
    expect(ranked[0]).toMatch(/^10 HOURS/);
    expect(ranked[1]).toMatch(/^10 HOURS/);
  });
});

describe("titlePrecision with numbers", () => {
  it("separates titles that differ only in their number", () => {
    const terms = ["10", "hours", "course"];
    expect(titlePrecision("10 HOURS COURSE (Auto) - Site", terms)).toBeGreaterThan(
      titlePrecision("35 HOURS COURSE (Auto) - Site", terms),
    );
  });
});

describe("sharedTitleSegmentStripper", () => {
  it("drops the site name but keeps a page name that comes second", () => {
    const titles = [
      "Simple plans for every website. | Pricing · ChatGrain",
      "Getting started - Docs · ChatGrain | ChatGrain",
      "Security you do not have to manage. | ChatGrain",
      "Use cases | ChatGrain",
    ];
    const strip = sharedTitleSegmentStripper([...titles, ...COURSE_TITLES]);
    expect(strip(titles[0])).toContain("Pricing");
    expect(strip(COURSE_TITLES[0])).toBe("10 HOURS COURSE (Manual)");
  });

  it("keeps a title made only of the shared name", () => {
    const strip = sharedTitleSegmentStripper(COURSE_TITLES);
    expect(strip("Ladies First Driving School")).toBe("Ladies First Driving School");
  });
});

describe("siteNameFromTitles", () => {
  it("reads the name the CMS appends to every title", () => {
    expect(siteNameFromTitles(COURSE_TITLES)).toBe("Ladies First Driving School");
  });

  it("returns null when titles share no suffix", () => {
    expect(siteNameFromTitles(["Home", "About us - A", "Pricing - B", "Blog - C"])).toBeNull();
  });
});
