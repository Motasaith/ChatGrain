import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SitePage } from "@/components/site/site-page";
import { Prose, Toc } from "@/components/site/prose";
import { legalBySlug } from "@/lib/site/legal";
import { company } from "@/lib/site/company";

export function legalMetadata(slug: string): Metadata {
  const page = legalBySlug(slug);
  if (!page) return {};
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: `/${slug}` },
  };
}

export function LegalPage({ slug }: { slug: string }) {
  const page = legalBySlug(slug);
  if (!page) notFound();
  return (
    <SitePage eyebrow="Legal" title={page.title} intro={`${page.description} Last updated ${company.legalUpdated}.`} wide>
      <div className="home-shell legal-shell">
        <article className="docs-article-body">
          <Prose sections={page.sections} />
        </article>
        {page.sections.length > 2 ? <Toc sections={page.sections} /> : <span />}
      </div>
    </SitePage>
  );
}
