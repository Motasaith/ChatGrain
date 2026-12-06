import { ExternalLink } from "lucide-react";

/**
 * The small markdown subset agent answers use: links, bare URLs, bold, code,
 * emphasis, lists and short headings.
 *
 * Shared by the text chat and the voice call transcript. The call used to
 * print answers as plain text, so a reply that said "here is the link" showed
 * "[Pricing](https://...)" or nothing clickable at all, and the caller could
 * fairly think the agent had promised a link it never sent.
 */

export function safeHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function InlineMarkdown({ content }: { content: string }) {
  const pattern =
    /\[([^\]\n]{1,240})\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`|\*([^*\n]+)\*/gi;
  const output: React.ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    if (match.index > cursor) {
      output.push(content.slice(cursor, match.index));
    }
    const rawUrl = match[2] || match[3] || "";
    const trailing =
      match[3]?.match(/[.,!?;:]+$/)?.[0] ?? "";
    const linkValue = trailing
      ? rawUrl.slice(0, -trailing.length)
      : rawUrl;
    const href = rawUrl ? safeHttpUrl(linkValue) : null;
    if (href) {
      output.push(
        <a
          href={href}
          key={`${match.index}-${href}`}
          rel="noopener noreferrer"
          target="_blank"
        >
          {match[1] || linkValue}
          <ExternalLink aria-hidden="true" size={10} />
        </a>,
      );
      if (trailing) output.push(trailing);
    } else if (match[4] || match[5]) {
      output.push(
        <strong key={`strong-${match.index}`}>
          {match[4] || match[5]}
        </strong>,
      );
    } else if (match[6]) {
      output.push(<code key={`code-${match.index}`}>{match[6]}</code>);
    } else if (match[7]) {
      output.push(<em key={`em-${match.index}`}>{match[7]}</em>);
    } else {
      output.push(match[0]);
    }
    cursor = pattern.lastIndex;
  }
  if (cursor < content.length) output.push(content.slice(cursor));
  return output;
}

export function MarkdownMessage({ content }: { content: string }) {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const unordered = line.match(/^\s*[-*]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      const items: string[] = [];
      const orderedList = Boolean(ordered);
      while (index < lines.length) {
        const match = orderedList
          ? lines[index].match(/^\s*\d+[.)]\s+(.+)$/)
          : lines[index].match(/^\s*[-*]\s+(.+)$/);
        if (!match) break;
        items.push(match[1]);
        index += 1;
      }
      const children = items.map((item, itemIndex) => (
        <li key={itemIndex}><InlineMarkdown content={item} /></li>
      ));
      blocks.push(
        orderedList
          ? <ol key={`ol-${index}`}>{children}</ol>
          : <ul key={`ul-${index}`}>{children}</ul>,
      );
      continue;
    }
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      blocks.push(
        <strong className="chat-markdown-heading" key={`h-${index}`}>
          <InlineMarkdown content={heading[1]} />
        </strong>,
      );
      index += 1;
      continue;
    }
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^\s*(?:[-*]\s+|\d+[.)]\s+|#{1,3}\s+)/.test(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(
      <p key={`p-${index}`}>
        {paragraph.map((item, lineIndex) => (
          <span key={lineIndex}>
            {lineIndex > 0 ? <br /> : null}
            <InlineMarkdown content={item} />
          </span>
        ))}
      </p>,
    );
  }
  return blocks;
}
