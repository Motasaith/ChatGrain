import Link from "next/link";
import { ArrowRight, BookOpen } from "lucide-react";
import { docBySlug, docGroups } from "@/lib/site/docs";

/**
 * In-dashboard pointer to the public documentation. The guides live at /docs
 * so customers, search engines and the site's own support agent all read the
 * same pages.
 */
export default function DocsPage() {
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="page-eyebrow">Documentation</span>
          <h1>Guides for running your support agent</h1>
          <p>Training, installing, voice calls, handoff, billing and more.</p>
        </div>
      </div>
      <div className="docs-card-grid dashboard-docs-grid">
        {docGroups.flatMap(([, slugs]) => slugs).map((slug) => {
          const doc = docBySlug(slug);
          if (!doc) return null;
          return (
            <Link key={slug} href={`/docs/${slug}`} className="docs-card" target="_blank">
              <b><BookOpen size={14} aria-hidden /> {doc.title}</b>
              <span>{doc.description}</span>
              <ArrowRight size={15} aria-hidden />
            </Link>
          );
        })}
      </div>
    </>
  );
}
