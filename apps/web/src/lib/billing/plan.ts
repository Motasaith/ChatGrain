import { plans, TRIAL_MONTHS, type Plan, type PlanId } from "@/lib/site/pricing";

/**
 * Which plan a workspace is on right now.
 *
 * The stored `plan` is what the customer has chosen or been given; during the
 * trial they get Scale whatever it says. "community" was the label every
 * workspace got before plans existed, and it and anything unrecognised mean
 * Free, so a typo in an administrator's edit can never hand out a bigger plan.
 */
export type EffectivePlan = {
  plan: Plan;
  /** The plan the workspace is on underneath the trial. */
  basePlan: Plan;
  trialActive: boolean;
  trialEndsAt: Date | null;
};

const SCALE = plans.find((plan) => plan.id === "scale")!;
const FREE = plans.find((plan) => plan.id === "free")!;

export function planById(id: string | null | undefined): Plan {
  return plans.find((plan) => plan.id === (id as PlanId)) ?? FREE;
}

export function trialEndDate(from = new Date()) {
  const end = new Date(from);
  end.setUTCMonth(end.getUTCMonth() + TRIAL_MONTHS);
  return end;
}

export function effectivePlan(
  workspace: { plan: string; trialEndsAt: Date | null },
  now = new Date(),
): EffectivePlan {
  const basePlan = planById(workspace.plan);
  const trialActive = Boolean(
    workspace.trialEndsAt && workspace.trialEndsAt.getTime() > now.getTime(),
  );
  // A trial never lowers a plan: a paying Scale customer is just on Scale.
  const plan = trialActive && basePlan.id !== "scale" ? SCALE : basePlan;
  return { plan, basePlan, trialActive, trialEndsAt: workspace.trialEndsAt };
}

/** First instant of the current calendar month, UTC. Allowances reset here. */
export function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Share of an allowance used, from 0 to 1 (capped). */
export function usageShare(used: number, limit: number) {
  if (limit <= 0) return 1;
  return Math.min(1, used / limit);
}

/** At or past this share the customer is warned. */
export const WARNING_SHARE = 0.8;

/**
 * Whether "Powered by ChatGrain" shows, whatever the agent setting says.
 *
 * Hiding it is a Scale feature (and so a trial one). An agent switched off
 * during the trial gets the badge back when the trial ends, instead of
 * keeping a paid feature for free. ChatGrain's own "system" workspace is
 * never forced.
 */
export function showBrandingFor(
  agentShowsBranding: boolean,
  workspace: { plan: string; trialEndsAt: Date | null },
) {
  if (agentShowsBranding) return true;
  if (workspace.plan === "system") return false;
  return !effectivePlan(workspace).plan.removeBranding;
}

export function planAllowsBrandingRemoval(workspace: {
  plan: string;
  trialEndsAt: Date | null;
}) {
  return (
    workspace.plan === "system" ||
    effectivePlan(workspace).plan.removeBranding
  );
}
