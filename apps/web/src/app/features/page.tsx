import type { Metadata } from "next";
import Link from "next/link";
import {
  BarChart3,
  BookOpenCheck,
  FileText,
  Globe,
  Headphones,
  Inbox,
  Mic,
  Palette,
  Pin,
  RefreshCw,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { PrimaryButton, SecondaryButton, SitePage } from "@/components/site/site-page";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Train on your website and files, answer with citations, take voice calls, capture leads, hand off to your team and keep content in sync. Fully hosted.",
  alternates: { canonical: "/features" },
};

const features = [
  { icon: Globe, title: "Trains on your website", text: "Enter your address and ChatGrain reads your sitemap and pages, removes menus and clutter, skips cart and account pages, and reads product prices from shop pages.", href: "/docs/train-on-your-website" },
  { icon: FileText, title: "Files and text too", text: "Add PDFs, spreadsheets, CSV, Markdown, JSON and HTML alongside your site, for price lists, manuals and policies.", href: "/docs/upload-files" },
  { icon: BookOpenCheck, title: "Answers with sources", text: "Every answer is built from passages in your content and can show the pages it came from. Weak evidence gets an honest \"I don't know\" and a contact route, not a guess.", href: "/docs/faq" },
  { icon: Pin, title: "Pinned answers", text: "Fix the exact wording for refunds, delivery or prices. Matched by meaning, and they never use your AI reply allowance.", href: "/docs/pinned-answers" },
  { icon: Mic, title: "Voice calls", text: "Visitors can talk to your chatbot and hear the answer, usually within about two seconds. Understands English and Urdu. Included on every plan.", href: "/docs/voice-calls" },
  { icon: Inbox, title: "Conversation inbox", text: "Read every conversation with its sources, reply as a person in the same chat, and see which questions went unanswered.", href: "/docs/conversations-and-handoff" },
  { icon: Headphones, title: "Leads and human handoff", text: "When a visitor wants a person, or the chatbot cannot help, it collects their details and passes the full transcript to your team.", href: "/docs/conversations-and-handoff" },
  { icon: Zap, title: "Actions", text: "Lead forms, handoff, links to the right page, signed webhooks to your CRM, and custom API calls such as order lookups.", href: "/docs/actions" },
  { icon: Palette, title: "Your brand", text: "Picks up your site's name, logo and color automatically. Change the name, color, launcher, welcome message and suggested questions any time.", href: "/docs/customize-the-widget" },
  { icon: RefreshCw, title: "Stays up to date", text: "Automatic sync checks for new, changed and removed pages on your plan's schedule and re-reads only what changed.", href: "/docs/billing-and-limits" },
  { icon: BarChart3, title: "Analytics", text: "Conversations over time, grounded and declined answers, visitor feedback and the gaps in your content.", href: "/docs/analytics" },
  { icon: ShieldCheck, title: "Secure and hosted", text: "Nothing to install. Encrypted traffic, separate workspaces, domain restrictions and nightly off-site backups.", href: "/security" },
];

export default function FeaturesPage() {
  return (
    <SitePage
      eyebrow="Features"
      title="A support agent that knows your business."
      intro="Everything you need to answer customers from your own content, by chat or by voice, and to step in when a person is needed. Fully hosted, nothing to install."
      actions={
        <>
          <PrimaryButton href="/sign-up">Start 3 months free</PrimaryButton>
          <SecondaryButton href="/pricing">See pricing</SecondaryButton>
        </>
      }
      wide
    >
      <section className="home-shell site-section">
        <div className="feature-grid">
          {features.map(({ icon: Icon, title, text, href }) => (
            <article key={title} className="feature-card">
              <span className="feature-icon"><Icon size={19} aria-hidden /></span>
              <h2>{title}</h2>
              <p>{text}</p>
              <Link href={href}>Learn more</Link>
            </article>
          ))}
        </div>
      </section>
    </SitePage>
  );
}
