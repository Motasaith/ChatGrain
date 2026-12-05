"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { formatNumber, monthlyEquivalent, plans, type Plan } from "@/lib/site/pricing";

type Billing = "monthly" | "yearly";

function PriceLine({ plan, billing }: { plan: Plan; billing: Billing }) {
  if (plan.monthly === 0) {
    return (
      <div className="pricing-price">
        <strong>$0</strong>
        <span>/ month</span>
        <small>Free forever</small>
      </div>
    );
  }
  if (billing === "yearly") {
    return (
      <div className="pricing-price">
        <strong>${monthlyEquivalent(plan).toFixed(2).replace(/\.00$/, "")}</strong>
        <span>/ month</span>
        <small>${formatNumber(plan.yearly)} billed yearly, 2 months free</small>
      </div>
    );
  }
  return (
    <div className="pricing-price">
      <strong>${plan.monthly}</strong>
      <span>/ month</span>
      <small>Billed monthly</small>
    </div>
  );
}

export function PricingTable() {
  const [billing, setBilling] = useState<Billing>("monthly");

  return (
    <div className="pricing">
      <div className="pricing-toggle" role="group" aria-label="Billing period">
        <button
          type="button"
          aria-pressed={billing === "monthly"}
          className={billing === "monthly" ? "is-active" : undefined}
          onClick={() => setBilling("monthly")}
        >
          Monthly
        </button>
        <button
          type="button"
          aria-pressed={billing === "yearly"}
          className={billing === "yearly" ? "is-active" : undefined}
          onClick={() => setBilling("yearly")}
        >
          Yearly <em>2 months free</em>
        </button>
      </div>

      <div className="pricing-grid">
        {plans.map((plan) => (
          <article
            key={plan.id}
            className={`pricing-card${plan.popular ? " is-popular" : ""}`}
            aria-label={`${plan.name} plan`}
          >
            {plan.popular ? <span className="pricing-badge">Most popular</span> : null}
            <h3>{plan.name}</h3>
            <p className="pricing-tagline">{plan.tagline}</p>
            <PriceLine plan={plan} billing={billing} />
            <Link href="/sign-up" className={`site-button ${plan.popular ? "site-button-primary" : "site-button-secondary"}`}>
              {plan.monthly === 0 ? "Start free" : "Start 3 months free"}
            </Link>
            <p className="pricing-trial-note">
              {plan.monthly === 0
                ? "All premium features for your first 3 months."
                : "Choose it when your 3 free months end."}
            </p>
            <ul className="pricing-features">
              <li><Check size={15} aria-hidden /> <b>{formatNumber(plan.replies)}</b> AI replies / month</li>
              <li><Check size={15} aria-hidden /> <b>{formatNumber(plan.contentUnits)}</b> content units</li>
              <li><Check size={15} aria-hidden /> <b>{plan.chatbots}</b> chatbot{plan.chatbots > 1 ? "s" : ""}</li>
              <li><Check size={15} aria-hidden /> <b>{plan.members}</b> team member{plan.members > 1 ? "s" : ""}</li>
              <li>
                {plan.autoSync === "None" ? <Minus size={15} aria-hidden /> : <Check size={15} aria-hidden />}
                Automatic sync: {plan.autoSync.toLowerCase()}
              </li>
              <li><Check size={15} aria-hidden /> Support: {plan.support.toLowerCase()}</li>
              <li>
                {plan.removeBranding ? <Check size={15} aria-hidden /> : <Minus size={15} aria-hidden />}
                {plan.removeBranding ? "No \"Powered by ChatGrain\"" : "\"Powered by ChatGrain\" shown"}
              </li>
            </ul>
          </article>
        ))}
      </div>
    </div>
  );
}
