import { describe, expect, it } from "vitest";
import {
  effectivePlan,
  monthStart,
  planAllowsBrandingRemoval,
  planById,
  showBrandingFor,
  trialEndDate,
} from "./plan";

const now = new Date("2026-12-06T12:00:00Z");
const future = new Date("2027-03-06T12:00:00Z");
const past = new Date("2026-11-01T00:00:00Z");

describe("effectivePlan", () => {
  it("gives Scale during the trial, whatever the stored plan", () => {
    const result = effectivePlan({ plan: "free", trialEndsAt: future }, now);
    expect(result.plan.id).toBe("scale");
    expect(result.basePlan.id).toBe("free");
    expect(result.trialActive).toBe(true);
  });

  it("falls back to the stored plan once the trial ends", () => {
    const result = effectivePlan({ plan: "growth", trialEndsAt: past }, now);
    expect(result.plan.id).toBe("growth");
    expect(result.trialActive).toBe(false);
  });

  it("treats the old label and anything unknown as Free", () => {
    expect(planById("community").id).toBe("free");
    expect(planById("platinum").id).toBe("free");
    expect(effectivePlan({ plan: "community", trialEndsAt: null }, now).plan.id).toBe("free");
  });
});

describe("dates", () => {
  it("ends the trial three months on", () => {
    expect(trialEndDate(new Date("2026-12-06T00:00:00Z")).toISOString()).toBe(
      "2027-03-06T00:00:00.000Z",
    );
  });

  it("resets allowances on the first of the month, UTC", () => {
    expect(monthStart(now).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
});

describe("branding", () => {
  it("brings the badge back when the trial that allowed hiding it ends", () => {
    expect(showBrandingFor(false, { plan: "starter", trialEndsAt: past })).toBe(true);
    expect(showBrandingFor(false, { plan: "scale", trialEndsAt: past })).toBe(false);
  });

  it("never forces it on for ChatGrain's own workspace", () => {
    expect(showBrandingFor(false, { plan: "system", trialEndsAt: null })).toBe(false);
    expect(planAllowsBrandingRemoval({ plan: "system", trialEndsAt: null })).toBe(true);
  });

  it("always shows it when the agent asks to", () => {
    expect(showBrandingFor(true, { plan: "scale", trialEndsAt: null })).toBe(true);
  });
});
