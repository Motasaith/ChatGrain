import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SitePage } from "@/components/site/site-page";
import { docBySlug, docGroups } from "@/lib/site/docs";
import { DocsSidebar } from "./layout-parts";

export const metadata: Metadata = {
  title: "Documentation",
  description:
    "Guides for training, customizing and installing your ChatGrain support agent, voice calls, handoff, analytics, billing and security.",
  alternates: { canonical: "/docs" },
};

export default function DocsIndex() {
  return (
    <SitePage
      eyebrow="Documentation"
      title="Everything you need to run your support agent."
      intro="From your first chatbot to voice calls and human handoff. Start with Getting started if you are new."
      wide
    >
      <div className="home-shell docs-shell">
        <DocsSidebar />
        <div className="docs-index">
          {docGroups.map(([group, slugs]) => (
            <section key={group} aria-labelledby={`group-${group}`}>
              <h2 id={`group-${group}`} className="site-h3">{group}</h2>
              <div className="docs-card-grid">
                {slugs.map((slug) => {
                  const doc = docBySlug(slug);
                  if (!doc) return null;
                  return (
                    <Link key={slug} href={`/docs/${slug}`} className="docs-card">
                      <b>{doc.title}</b>
                      <span>{doc.description}</span>
                      <ArrowRight size={15} aria-hidden />
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </SitePage>
  );
}
