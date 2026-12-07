import { describe, expect, it } from "vitest";
import { asksToCompareOptions, BUSINESS_QUESTION, withCommonPhrasings } from "./answer";

describe("asksToCompareOptions", () => {
  it("spots questions that need every option on the page", () => {
    expect(asksToCompareOptions("What is the cheapest course?")).toBe(true);
    expect(asksToCompareOptions("difference between manual and automatic")).toBe(true);
    expect(asksToCompareOptions("10 hours vs 20 hours")).toBe(true);
    expect(asksToCompareOptions("Which is the longest course you have?")).toBe(true);
  });

  it("leaves a question about one item alone", () => {
    expect(asksToCompareOptions("How much is the 10 hours course?")).toBe(false);
  });
});

describe("BUSINESS_QUESTION", () => {
  it("treats 'you' questions about the service as business questions", () => {
    expect(BUSINESS_QUESTION.test("Can you teach in Urdu?")).toBe(true);
    expect(BUSINESS_QUESTION.test("Are your instructors female?")).toBe(true);
    expect(BUSINESS_QUESTION.test("Do you deliver on Sundays?")).toBe(true);
  });

  it("leaves questions about the assistant alone", () => {
    expect(BUSINESS_QUESTION.test("can you speak urdu?")).toBe(false);
    expect(BUSINESS_QUESTION.test("are you a bot?")).toBe(false);
  });
});

describe("withCommonPhrasings for opening hours and payment", () => {
  it("adds the words an opening-hours page uses", () => {
    expect(withCommonPhrasings("Are you open on Sundays?")).toContain("opening hours");
    expect(withCommonPhrasings("what time do you close?")).toContain("office hours");
    expect(withCommonPhrasings("Can I have a lesson at 6am?")).toContain("opening hours");
  });

  it("adds hourly-rate words for pay as you go", () => {
    expect(withCommonPhrasings("Do you do pay as you go lessons?")).toContain("per hour");
    expect(withCommonPhrasings("is PAYG available")).toContain("hourly rate");
  });

  it("adds cancellation words for rescheduling", () => {
    expect(withCommonPhrasings("Can I reschedule my lesson?")).toContain("cancellation");
    expect(withCommonPhrasings("how do I move my booking")).toContain("notice");
  });
});
