import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { SitePage } from "@/components/site/site-page";
import { PricingTable } from "@/components/site/pricing-table";
import { FaqList } from "@/components/landing/home-interactions";
import { addOns, formatNumber, plans, pricingFaqs, TRIAL_MONTHS } from "@/lib/site/pricing";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Simple ChatGrain plans from $0 to $99 a month. Every new account gets all premium features free for 3 months, no card needed. Yearly billing gives 2 months free.",
  alternates: { canonical: "/pricing" },
};

const rows: Array<[string, (plan: (typeof plans)[number]) => React.ReactNode]> = [
  ["Monthly price", (p) => (p.monthly ? `$${p.monthly}` : "$0")],
  ["Yearly price", (p) => (p.yearly ? `$${formatNumber(p.yearly)}` : "$0")],
  ["AI replies / month", (p) => formatNumber(p.replies)],
  ["Content units", (p) => formatNumber(p.contentUnits)],
  ["Chatbots", (p) => p.chatbots],
  ["Team members (coming soon)", (p) => p.members],
  ["Automatic sync", (p) => p.autoSync],
  ["Manual sync", (p) => p.manualSync],
  ["Known-page verification", (p) => p.verification],
  ["Citations, lead capture, human handoff", () => <Check size={16} aria-label="Included" />],
  ["Voice calls in the widget", () => <Check size={16} aria-label="Included" />],
  ["Remove \"Powered by ChatGrain\"", (p) => (p.removeBranding ? <Check size={16} aria-label="Included" /> : "Add-on, $35/mo")],
  ["Support", (p) => p.support],
];

export default function PricingPage() {
  return (
    <SitePage
      eyebrow="Pricing"
      title="Simple plans for every website."
      intro="Train a support agent on your own content and pick the plan that fits your site and traffic. Every new account gets all premium features free for its first 3 months."
      wide
    >
      <section className="home-shell site-section">
        <div className="trial-banner">
          <div>
            <b>{TRIAL_MONTHS} months free for every new account</b>
            <span>No card needed. You get the Scale plan&apos;s features and limits from day one.</span>
          </div>
          <ol>
            <li><b>Create your account.</b> Your trial starts the same day.</li>
            <li><b>Use everything for {TRIAL_MONTHS} months.</b> All Scale features and limits, at no cost.</li>
            <li><b>Then choose.</b> Pick a paid plan or continue on Free. Nothing is deleted.</li>
          </ol>
        </div>
        <PricingTable />
      </section>

      <section className="home-shell site-section" aria-labelledby="compare-plans">
        <h2 id="compare-plans" className="site-h2">Compare plans</h2>
        <div className="site-table-wrap">
          <table className="site-table pricing-compare">
            <thead>
              <tr>
                <th scope="col">Feature</th>
                {plans.map((plan) => <th key={plan.id} scope="col">{plan.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {plans.map((plan) => <td key={plan.id}>{value(plan)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="site-small">
          Allowances are shared across your whole workspace. A content unit is up to 2,500 cleaned characters; a typical page is one unit.
          Full rules are in <Link href="/docs/billing-and-limits">Billing and limits</Link>.
        </p>
      </section>

      <section className="home-shell site-section" aria-labelledby="add-ons">
        <h2 id="add-ons" className="site-h2">Add-ons</h2>
        <div className="addon-grid">
          {addOns.map((addOn) => (
            <div key={addOn.name} className="addon-card">
              <div>
                <b>{addOn.name}</b>
                <span>{addOn.detail}</span>
              </div>
              <strong>{addOn.price}</strong>
            </div>
          ))}
        </div>
        <p className="site-small">
          Add-ons are never turned on automatically. You are warned at 80% of an allowance, and nothing is charged without your approval.
        </p>
      </section>

      <section className="home-shell site-section site-faq" aria-labelledby="pricing-faq">
        <h2 id="pricing-faq" className="site-h2">Pricing questions</h2>
        <FaqList items={pricingFaqs} />
      </section>
    </SitePage>
  );
}
