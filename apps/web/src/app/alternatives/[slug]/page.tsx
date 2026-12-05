import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { PrimaryButton, SecondaryButton, SitePage } from "@/components/site/site-page";
import { checkedOn, chatgrainGaps, competitorBySlug, competitors } from "@/lib/site/compare";
import { plans } from "@/lib/site/pricing";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return competitors.map((competitor) => ({ slug: competitor.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const competitor = competitorBySlug((await params).slug);
  if (!competitor) return {};
  return {
    title: `ChatGrain vs ${competitor.name}: ${competitor.name} alternative`,
    description: `Compare ChatGrain and ${competitor.name} on price, free plan, allowances, branding and website sync. ChatGrain starts at $15/mo with 3 months free.`,
    alternates: { canonical: `/alternatives/${competitor.slug}` },
  };
}

const starter = plans.find((plan) => plan.id === "starter")!;

export default async function CompetitorPage({ params }: Props) {
  const competitor = competitorBySlug((await params).slug);
  if (!competitor) notFound();

  const rows: Array<[string, string, string]> = [
    ["Entry paid plan", `Starter $${starter.monthly}/mo, or $${starter.yearly}/yr`, competitor.entryPrice],
    ["Free option", "Free plan, plus 3 months of every premium feature with no card", competitor.freeOption],
    ["Entry allowance", `${starter.replies.toLocaleString("en-US")} AI replies, ${starter.contentUnits.toLocaleString("en-US")} content units, ${starter.chatbots} chatbot, ${starter.members} members`, competitor.allowance],
    ["Remove branding", "Included in Scale ($99/mo), or $35/mo add-on", competitor.branding],
    ["Automatic website sync", "Every 30 days on Starter, weekly on Growth, daily on Scale", competitor.autoSync],
    ["Channels", "Website widget with voice calls", competitor.channels],
  ];

  return (
    <SitePage
      eyebrow="Compare"
      title={`ChatGrain vs ${competitor.name}`}
      intro={`Looking for a ${competitor.name} alternative? Here is how the two compare, using ${competitor.name}'s own pricing page as of ${checkedOn}.`}
      actions={
        <>
          <PrimaryButton href="/sign-up">Start 3 months free</PrimaryButton>
          <SecondaryButton href="/pricing">See ChatGrain pricing</SecondaryButton>
        </>
      }
      wide
    >
      <section className="home-shell site-section">
        <div className="site-table-wrap">
          <table className="site-table compare-table">
            <thead>
              <tr>
                <th scope="col">&nbsp;</th>
                <th scope="col">ChatGrain</th>
                <th scope="col">{competitor.name}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, ours, theirs]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{ours}</td>
                  <td>{theirs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="site-small">
          Source: <a href={competitor.url} target="_blank" rel="noreferrer noopener">{competitor.name} pricing</a>, checked {checkedOn}. Products count usage differently, so allowances are not exactly equal.
        </p>
      </section>

      <section className="home-shell site-section compare-columns">
        <div>
          <h2 className="site-h3">Why teams choose ChatGrain</h2>
          <ul className="site-checklist">
            {competitor.chatgrainEdge.map((item) => <li key={item}><Check size={15} aria-hidden /> {item}</li>)}
          </ul>
        </div>
        <div>
          <h2 className="site-h3">Where {competitor.name} does more</h2>
          <ul className="site-list">
            {competitor.strengths.map((item) => <li key={item}>{item}</li>)}
            {chatgrainGaps.map((gap) => <li key={gap}>{gap}</li>)}
          </ul>
        </div>
      </section>
    </SitePage>
  );
}
