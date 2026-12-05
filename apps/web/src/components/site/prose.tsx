import Link from "next/link";
import { Info } from "lucide-react";
import type { Block, Section } from "@/lib/site/content";

/** Renders **bold** and [label](href) inside a content string. */
export function Inline({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  const pattern = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    if (match[1]) {
      parts.push(<strong key={key++}>{match[1]}</strong>);
    } else {
      const href = match[3];
      parts.push(
        href.startsWith("/") ? (
          <Link key={key++} href={href}>{match[2]}</Link>
        ) : (
          <a key={key++} href={href} target="_blank" rel="noreferrer noopener">
            {match[2]}
          </a>
        ),
      );
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

function BlockView({ block }: { block: Block }) {
  if ("p" in block) return <p><Inline text={block.p} /></p>;
  if ("h3" in block) return <h3>{block.h3}</h3>;
  if ("list" in block) {
    return (
      <ul>
        {block.list.map((item) => <li key={item}><Inline text={item} /></li>)}
      </ul>
    );
  }
  if ("steps" in block) {
    return (
      <ol className="site-steps">
        {block.steps.map((item) => <li key={item}><Inline text={item} /></li>)}
      </ol>
    );
  }
  if ("table" in block) {
    return (
      <div className="site-table-wrap">
        <table className="site-table">
          <thead>
            <tr>{block.table.head.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr>
          </thead>
          <tbody>
            {block.table.rows.map((row) => (
              <tr key={row.join("|")}>
                {row.map((cell, index) =>
                  index === 0 ? (
                    <th key={index} scope="row"><Inline text={cell} /></th>
                  ) : (
                    <td key={index}><Inline text={cell} /></td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if ("note" in block) {
    return (
      <p className="site-note">
        <Info size={16} aria-hidden />
        <span><Inline text={block.note} /></span>
      </p>
    );
  }
  return <pre className="site-code"><code>{block.code}</code></pre>;
}

export function Prose({ sections }: { sections: Section[] }) {
  return (
    <div className="site-prose">
      {sections.map((section) => (
        <section key={section.id} id={section.id}>
          <h2>{section.title}</h2>
          {section.blocks.map((block, index) => <BlockView key={index} block={block} />)}
        </section>
      ))}
    </div>
  );
}

/** "On this page" links for a long page. */
export function Toc({ sections }: { sections: Section[] }) {
  return (
    <nav className="site-toc" aria-label="On this page">
      <b>On this page</b>
      {sections.map((section) => (
        <a key={section.id} href={`#${section.id}`}>{section.title}</a>
      ))}
    </nav>
  );
}
