import Link from "next/link";
import { docBySlug, docGroups } from "@/lib/site/docs";

/** Left-hand docs navigation, grouped. */
export function DocsSidebar({ current }: { current?: string }) {
  return (
    <nav className="docs-sidebar" aria-label="Documentation">
      <Link href="/docs" className={!current ? "is-current" : undefined}>
        Overview
      </Link>
      {docGroups.map(([group, slugs]) => (
        <div key={group}>
          <b>{group}</b>
          {slugs.map((slug) => {
            const doc = docBySlug(slug);
            if (!doc) return null;
            return (
              <Link
                key={slug}
                href={`/docs/${slug}`}
                aria-current={current === slug ? "page" : undefined}
                className={current === slug ? "is-current" : undefined}
              >
                {doc.title}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
