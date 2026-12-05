import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { SitePage } from "@/components/site/site-page";
import { Prose, Toc } from "@/components/site/prose";
import { docBySlug, docGroups, docs } from "@/lib/site/docs";
import { DocsSidebar } from "../layout-parts";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return docs.map((doc) => ({ slug: doc.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = docBySlug((await params).slug);
  if (!doc) return {};
  return {
    title: `${doc.title} - Docs`,
    description: doc.description,
    alternates: { canonical: `/docs/${doc.slug}` },
  };
}

const order = docGroups.flatMap(([, slugs]) => slugs);

export default async function DocPage({ params }: Props) {
  const { slug } = await params;
  const doc = docBySlug(slug);
  if (!doc) notFound();
  const index = order.indexOf(slug);
  const previous = index > 0 ? docBySlug(order[index - 1]) : undefined;
  const next = index >= 0 && index < order.length - 1 ? docBySlug(order[index + 1]) : undefined;

  return (
    <SitePage eyebrow="Documentation" title={doc.title} intro={doc.description} wide>
      <div className="home-shell docs-shell">
        <DocsSidebar current={slug} />
        <article className="docs-article-body">
          <Prose sections={doc.sections} />
          <nav className="docs-pager" aria-label="More documentation">
            {previous ? (
              <Link href={`/docs/${previous.slug}`}>
                <ArrowLeft size={15} aria-hidden /> <span><small>Previous</small>{previous.title}</span>
              </Link>
            ) : <span />}
            {next ? (
              <Link href={`/docs/${next.slug}`} className="is-next">
                <span><small>Next</small>{next.title}</span> <ArrowRight size={15} aria-hidden />
              </Link>
            ) : null}
          </nav>
        </article>
        {doc.sections.length > 1 ? <Toc sections={doc.sections} /> : <span />}
      </div>
    </SitePage>
  );
}
