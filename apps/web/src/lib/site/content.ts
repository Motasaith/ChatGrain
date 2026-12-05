/**
 * Structured page content for the public site: docs, legal and comparison
 * pages are written as data and rendered by `components/site/prose.tsx`.
 *
 * Inline text supports **bold** and [label](href) links; nothing else, so the
 * content stays plain enough for anyone to edit.
 */
export type Block =
  | { p: string }
  | { h3: string }
  | { list: string[] }
  | { steps: string[] }
  | { table: { head: string[]; rows: string[][] } }
  | { note: string }
  | { code: string };

export type Section = { id: string; title: string; blocks: Block[] };

export type ContentPage = {
  slug: string;
  title: string;
  /** One sentence; used as the meta description and the page intro. */
  description: string;
  sections: Section[];
};
