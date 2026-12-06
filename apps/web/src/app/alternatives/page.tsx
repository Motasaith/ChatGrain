import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SitePage } from "@/components/site/site-page";
import { checkedOn, chatgrainGaps, competitors } from "@/lib/site/compare";
import { plans } from "@/lib/site/pricing";

export const metadata: Metadata = {
  title: "ChatGrain vs Chatbase, SiteGPT, DocsBot and more",
  description:
    "An honest comparison of ChatGrain with its competitors Chatbase, SiteGPT, DocsBot AI, Chatling, CustomGPT.ai and Wonderchat: prices, free plans, allowances, branding and sync.",
  alternates: { canonical: "/alternatives" },
};

const starter = plans.find((plan) => plan.id === "starter")!;

export default function ComparePage() {
  return (
    <SitePage
      eyebrow="Compare"
      title="How ChatGrain compares."
      intro={`ChatGrain's main competitors and alternatives: ${competitors.map((competitor) => competitor.name).join(", ")}. Prices and allowances come from each product's own pricing page, checked on ${checkedOn}. We show where others do more, too.`}
      wide
    >
      <section className="home-shell site-section">
        <div className="site-table-wrap">
          <table className="site-table compare-table">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Entry price</th>
                <th scope="col">Free option</th>
                <th scope="col">Entry allowance</th>
                <th scope="col">Remove branding</th>
              </tr>
            </thead>
            <tbody>
              <tr className="is-us">
                <th scope="row">ChatGrain</th>
                <td>Starter ${starter.monthly}/mo, or ${starter.yearly}/yr</td>
                <td>Free plan, plus 3 months of every premium feature with no card</td>
                <td>Starter: {starter.replies.toLocaleString("en-US")} AI replies, {starter.contentUnits.toLocaleString("en-US")} content units, voice calls</td>
                <td>Included in Scale ($99), or $35/mo add-on</td>
              </tr>
              {competitors.map((competitor) => (
                <tr key={competitor.slug}>
                  <th scope="row">
                    <Link href={`/alternatives/${competitor.slug}`}>{competitor.name}</Link>
                  </th>
                  <td>{competitor.entryPrice}</td>
                  <td>{competitor.freeOption}</td>
                  <td>{competitor.allowance}</td>
                  <td>{competitor.branding}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="site-small">
          Each product counts messages, credits and content differently, so allowances are not exactly equal. Follow the links for detail.
        </p>
      </section>

      <section className="home-shell site-section">
        <h2 className="site-h2">Detailed comparisons</h2>
        <div className="docs-card-grid">
          {competitors.map((competitor) => (
            <Link key={competitor.slug} href={`/alternatives/${competitor.slug}`} className="docs-card">
              <b>ChatGrain vs {competitor.name}</b>
              <span>{competitor.entryPrice}</span>
              <ArrowRight size={15} aria-hidden />
            </Link>
          ))}
        </div>
      </section>

      <section className="home-shell site-section">
        <h2 className="site-h2">Where ChatGrain is behind today</h2>
        <ul className="site-list">
          {chatgrainGaps.map((gap) => <li key={gap}>{gap}</li>)}
        </ul>
      </section>
    </SitePage>
  );
}
