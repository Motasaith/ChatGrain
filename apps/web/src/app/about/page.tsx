import type { Metadata } from "next";
import { PrimaryButton, SecondaryButton, SitePage } from "@/components/site/site-page";
import { Prose } from "@/components/site/prose";
import { company } from "@/lib/site/company";

export const metadata: Metadata = {
  title: "About",
  description: `Why we built ${company.product}: AI support that answers from your own content, says when it does not know, and costs a fraction of the alternatives.`,
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <SitePage
      eyebrow="About"
      title="Support that answers from what you already know."
      intro={`${company.product} gives every business an AI support agent trained on its own website and documents, at a price small businesses can afford.`}
      actions={
        <>
          <PrimaryButton href="/sign-up">Start free</PrimaryButton>
          <SecondaryButton href="/contact">Contact us</SecondaryButton>
        </>
      }
    >
      <div className="home-shell site-hero-narrow site-section">
        <Prose
          sections={[
            {
              id: "why",
              title: "Why we built it",
              blocks: [
                { p: "Most businesses answer the same questions every day: prices, delivery, opening hours, how something works. The answers are already on their website. Customers just cannot find them quickly, and support teams are busy." },
                { p: `${company.product} reads that content and answers from it. When the answer is not there, it says so and brings in a person, because a confident wrong answer is worse than none.` },
              ],
            },
            {
              id: "principles",
              title: "What we care about",
              blocks: [
                { list: [
                  "**Grounded answers.** Every answer comes from your content and can show its source.",
                  "**Honesty over coverage.** \"I don't know\" plus a contact route beats a guess.",
                  "**Fair pricing.** Plans from $15 a month, a free plan, and 3 months of every premium feature free.",
                  "**Your data stays yours.** It answers your visitors and is never used to train AI models.",
                ] },
              ],
            },
            {
              id: "contact",
              title: "Talk to us",
              blocks: [
                { p: `Questions, partnerships or a demo for your team: email [${company.supportEmail}](mailto:${company.supportEmail}) or use the [contact page](/contact).` },
              ],
            },
          ]}
        />
      </div>
    </SitePage>
  );
}
