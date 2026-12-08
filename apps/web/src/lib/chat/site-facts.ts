import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import type { ContactDetails, ProductRecord } from "@/lib/crawl/structured";
import { formatMoney } from "@/lib/crawl/structured";
import type { RetrievalHit } from "@/lib/rag/retrieve";

/**
 * Evidence that search alone cannot be trusted to find.
 *
 * Passage search ranks a handful of passages by how well they match the
 * question. Two kinds of question defeat it on every site, not just one:
 *
 * - Questions about the whole shop. "What is your most expensive product?" has
 *   no passage that answers it; the answer is a comparison across every
 *   product page. Search returned two earbuds at Rs 4,500 and the assistant
 *   called them the most expensive, while a Rs 6,500 drive sat unread.
 * - Questions about policies. Gionee's refund page says exactly what to do
 *   with a damaged item, and search ranked product pages above it; its
 *   delivery time is stated only in one watch's FAQ, and search returned an
 *   earbuds page that says "fast delivery". The assistant said it had no
 *   details, both times.
 *
 * Both are answered here from what the crawl stored: a catalogue built from the
 * product records, and the site's policy pages chosen by what they are. The
 * passages join the search results ahead of the model's evidence selection, so
 * the model still decides whether they answer the question.
 */

const EXTRA_HIT_DEFAULTS = {
  vectorScore: 0,
  keywordScore: 0,
  score: 0.5,
  position: 0,
  lexicalScore: 0,
  titleScore: 0,
  titlePrecision: 0,
  rankScore: 0.5,
};

/** Most passages added to one question, so search results still get a say. */
export const EXTRA_EVIDENCE_LIMIT = 8;

// ---------------------------------------------------------------------------
// Catalogue

type CatalogueQuestion =
  | { kind: "expensive" }
  | { kind: "cheap" }
  | { kind: "budget"; max: number; min?: number }
  | { kind: "overview" };

function amount(value: string) {
  const match = value.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k|thousand|hazar|hazaar)?/i);
  if (!match) return undefined;
  const number = Number(match[1]);
  return match[2] ? number * 1000 : number;
}

/** What a question asks of the whole catalogue, or null when it is about something else. */
export function catalogueQuestion(question: string): CatalogueQuestion | null {
  const text = question.toLowerCase();
  if (
    /\b(?:most|more) (?:expensive|costly|premium)\b|\b(?:costliest|priciest|highest[- ]priced?|highest price|top[- ]end)\b|\b(?:sab se|sabse) (?:mehng[aie]|mahang[aie])\b/.test(text)
  ) {
    return { kind: "expensive" };
  }
  if (
    /\b(?:cheapest|least expensive|lowest[- ]priced?|lowest price|most affordable|budget[- ]friendly|cheap(?:er)? (?:option|one|product)s?)\b|\b(?:sab se|sabse) (?:sast[aie])\b/.test(text)
  ) {
    return { kind: "cheap" };
  }
  const between = text.match(/\bbetween\s+(?:rs\.?|pkr|₨|\$|£|€)?\s*([\d,.]+\s*k?)\s+(?:and|to|-)\s+(?:rs\.?|pkr|₨|\$|£|€)?\s*([\d,.]+\s*k?)/);
  if (between) {
    const min = amount(between[1]);
    const max = amount(between[2]);
    if (min !== undefined && max !== undefined && max > min) return { kind: "budget", min, max };
  }
  const budget = text.match(
    /\b(?:under|below|less than|within|up ?to|max(?:imum)?|not more than|budget(?: of| is)?|for|around|in)\s+(?:rs\.?|pkr|₨|\$|£|€)?\s*([\d,.]+\s*(?:k|thousand)?)\b(?!\s*(?:gb|tb|mah|w|mm|hours?|days?|%))/,
  );
  if (budget && /\b(?:under|below|less than|within|up ?to|max|budget|not more than)\b/.test(text)) {
    const max = amount(budget[1]);
    if (max !== undefined && max >= 10) return { kind: "budget", max };
  }
  if (
    /\b(?:what|which)\b.{0,25}\b(?:categories|kinds|types|range|products|items|brands)\b.{0,30}\b(?:sell|have|offer|stock|carry|available)\b/.test(text) ||
    /\b(?:list|show|all)\b.{0,20}\b(?:products|items|categories)\b/.test(text) ||
    /\bhow many (?:products|items)\b/.test(text) ||
    /\bwhat do you (?:sell|offer|stock)\b/.test(text)
  ) {
    return { kind: "overview" };
  }
  return null;
}

type CatalogueRow = { title: string; url: string | null; product: ProductRecord };

function priceText(product: ProductRecord) {
  if (product.price === undefined) return "price not listed";
  return product.maxPrice !== undefined
    ? `${formatMoney(product.price, product.currency)} to ${formatMoney(product.maxPrice, product.currency)}`
    : formatMoney(product.price, product.currency);
}

function productLine({ product, url }: CatalogueRow) {
  const stock = product.inStock === undefined ? "" : product.inStock ? ", in stock" : ", out of stock";
  const category = product.categories.length ? ` [${product.categories[0]}]` : "";
  return `- ${product.name}: ${priceText(product)}${stock}${category}${url ? ` ${url}` : ""}`;
}

/**
 * The catalogue as one passage written for the question: sorted for "most
 * expensive", filtered for "under Rs 3,000", summarised by category for "what
 * do you sell". Pure, for testing.
 */
export function cataloguePassage(rows: CatalogueRow[], asked: CatalogueQuestion): string {
  const priced = rows.filter((row) => row.product.price !== undefined);
  const categories = new Map<string, number>();
  for (const row of rows) {
    for (const category of row.product.categories) categories.set(category, (categories.get(category) ?? 0) + 1);
  }
  const header = [
    `Product catalogue of this website: ${rows.length} products, read from the shop's own product pages.`,
    categories.size
      ? `Categories: ${[...categories.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([name, count]) => `${name} (${count} ${count === 1 ? "product" : "products"})`)
          .join(", ")}.`
      : "",
  ].filter(Boolean);
  const top = (value: CatalogueRow) => value.product.maxPrice ?? value.product.price ?? 0;
  if (asked.kind === "expensive") {
    const list = [...priced].sort((a, b) => top(b) - top(a)).slice(0, 12);
    return [...header, "Products from the highest price down:", ...list.map(productLine)].join("\n");
  }
  if (asked.kind === "cheap") {
    const list = [...priced].sort((a, b) => (a.product.price ?? 0) - (b.product.price ?? 0)).slice(0, 12);
    return [...header, "Products from the lowest price up:", ...list.map(productLine)].join("\n");
  }
  if (asked.kind === "budget") {
    const list = priced
      .filter((row) => (row.product.price ?? 0) <= asked.max && (asked.min === undefined || top(row) >= asked.min))
      .sort((a, b) => Number(b.product.inStock !== false) - Number(a.product.inStock !== false) || top(b) - top(a))
      .slice(0, 20);
    const range = asked.min !== undefined ? `between ${asked.min} and ${asked.max}` : `at or under ${asked.max}`;
    return [
      ...header,
      list.length ? `Products priced ${range}, in stock first:` : `No product is priced ${range}.`,
      ...list.map(productLine),
    ].join("\n");
  }
  // Overview: a few names per category, so "what do you sell" has the range.
  const byCategory = new Map<string, CatalogueRow[]>();
  for (const row of rows) {
    const key = row.product.categories[0] ?? "Other";
    byCategory.set(key, [...(byCategory.get(key) ?? []), row]);
  }
  const lines = [...byCategory.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 12)
    .map(([category, items]) => `${category}: ${items.slice(0, 6).map((item) => item.product.name).join("; ")}${items.length > 6 ? `; and ${items.length - 6} more` : ""}`);
  return [...header, ...lines].join("\n");
}

async function catalogueRows(agentId: string): Promise<CatalogueRow[]> {
  const rows = await db.execute<{ title: string; url: string | null; product: ProductRecord }>(sql`
    select d.title, d.canonical_url as url, d.metadata->'product' as product
    from documents d join sources s on s.id = d.source_id
    where s.agent_id = ${agentId} and d.metadata ? 'product'
    limit 3000
  `);
  return [...rows].filter((row) => row.product && typeof row.product.name === "string");
}

async function catalogueHit(agentId: string, question: string): Promise<RetrievalHit | null> {
  const asked = catalogueQuestion(question);
  if (!asked) return null;
  const rows = await catalogueRows(agentId);
  // A handful of products is not a catalogue worth summarising, and a site
  // with none has nothing to say here.
  if (rows.length < 3) return null;
  return {
    ...EXTRA_HIT_DEFAULTS,
    chunkId: `catalogue:${agentId}`,
    documentId: `catalogue:${agentId}`,
    title: "Product catalogue",
    content: cataloguePassage(rows, asked).slice(0, 6_000),
  };
}

// ---------------------------------------------------------------------------
// Policy and contact pages

type Topic = {
  key: string;
  question: RegExp;
  /** The page's path or title. */
  page: RegExp;
  /** A Postgres regex for a passage that states the fact, wherever it sits. */
  fact?: string;
};

const TOPICS: Topic[] = [
  {
    key: "delivery",
    question:
      /\b(?:deliver\w*|shipping|ship|ships|shipped|courier|dispatch\w*|arriv\w*|international\w*|abroad|overseas|cash on delivery|cod)\b|\bhow (?:long|many days)\b.{0,40}\b(?:take|get|reach|come|receive)\b/i,
    page: /shipping|deliver|dispatch|faq|terms/i,
    fact: "(deliver|dispatch|ship)[^.]{0,80}[0-9]+ ?(to|-|–) ?[0-9]+ ?(working |business )?(days|hours)|[0-9]+ ?(to|-|–) ?[0-9]+ ?(working |business )?days[^.]{0,60}(deliver|receive|dispatch)",
  },
  {
    key: "returns",
    question:
      /\b(?:refund\w*|return\w*|exchang\w*|replac\w*|warrant\w*|guarantee\w*|damaged|broken|defective|faulty|not working|wrong (?:item|product|size|colou?r)|money back)\b/i,
    page: /refund|return|exchange|warrant|guarantee|faq|terms/i,
    fact: "(refund|return|exchange|warrant)[^.]{0,80}[0-9]+ ?(working |business )?(days|weeks|months|year)",
  },
  {
    key: "payment",
    question: /\b(?:pay|paying|payment\w*|bank transfer|credit card|debit card|jazz ?cash|easy ?paisa|installments?|advance)\b/i,
    page: /payment|faq|terms|how-to-order|checkout/i,
  },
  {
    key: "contact",
    question:
      /\b(?:contact|phone|call|e-?mail|whats ?app|address|located|location|visit|showroom|physical (?:shop|store)|where are you|based|reach you)\b/i,
    page: /contact|about|location|store-?locator|find-us/i,
  },
  {
    key: "orders",
    question: /\b(?:place an order|how (?:do|can) i (?:order|buy)|track\w*|cancel\w*|order status)\b/i,
    page: /order|track|faq|terms|shipping/i,
  },
];

/** The policy topics a question is about. Pure, for testing. */
export function policyTopics(question: string) {
  return TOPICS.filter((topic) => topic.question.test(question)).map((topic) => topic.key);
}

type PageChunk = { chunk_id: string; document_id: string; title: string; url: string | null; content: string };

async function policyHits(agentId: string, question: string): Promise<RetrievalHit[]> {
  const topics = TOPICS.filter((topic) => topic.question.test(question));
  if (!topics.length) return [];
  const pagePattern = topics.map((topic) => topic.page.source).join("|");
  // Pages chosen by what they are, from the path or title. Shorter paths first:
  // /refund-policy/ is the policy, /blog/our-refund-story/ is not.
  const pages = await db.execute<PageChunk>(sql`
    select c.id as chunk_id, d.id as document_id, d.title, d.canonical_url as url, c.content
    from documents d
    join sources s on s.id = d.source_id
    join lateral (
      select id, content from chunks where document_id = d.id order by position limit 3
    ) c on true
    where s.agent_id = ${agentId}
      and (coalesce(d.canonical_url, '') ~* ${pagePattern} or d.title ~* ${pagePattern})
      and not d.metadata ? 'product'
    order by length(coalesce(d.canonical_url, d.title)), d.id
    limit 9
  `);
  const facts = topics.filter((topic) => topic.fact).map((topic) => topic.fact!);
  // The fact itself, wherever the site happened to write it: a delivery time
  // in one product's FAQ answers "how long does delivery take" for all of them.
  const stated = facts.length
    ? await db.execute<PageChunk>(sql`
        select c.id as chunk_id, d.id as document_id, d.title, d.canonical_url as url, c.content
        from chunks c join documents d on d.id = c.document_id
        where c.agent_id = ${agentId} and c.content ~* ${facts.join("|")}
        order by length(c.content)
        limit 3
      `)
    : [];
  const seen = new Set<string>();
  const out: RetrievalHit[] = [];
  for (const row of [...stated, ...pages]) {
    if (seen.has(row.chunk_id)) continue;
    seen.add(row.chunk_id);
    out.push({
      ...EXTRA_HIT_DEFAULTS,
      chunkId: row.chunk_id,
      documentId: row.document_id,
      title: row.title,
      url: row.url ?? undefined,
      content: row.content,
    });
  }
  return out;
}

/**
 * Catalogue and policy passages for a question, to sit ahead of the search
 * results. Never throws: on any failure the question is answered from search
 * alone, as before.
 */
export async function structuredEvidence(agentId: string, question: string): Promise<RetrievalHit[]> {
  try {
    const [catalogue, policies] = await Promise.all([
      catalogueHit(agentId, question),
      policyHits(agentId, question),
    ]);
    return [...(catalogue ? [catalogue] : []), ...policies].slice(0, EXTRA_EVIDENCE_LIMIT);
  } catch {
    return [];
  }
}

/** Search results with the added passages first and no passage twice. */
export function withStructuredEvidence(extra: RetrievalHit[], hits: RetrievalHit[]) {
  if (!extra.length) return hits;
  const ids = new Set(extra.map((hit) => hit.chunkId));
  return [...extra, ...hits.filter((hit) => !ids.has(hit.chunkId))];
}

// ---------------------------------------------------------------------------
// Site size

const SMALL_SITE_CHUNKS = 400;
const sizeCache = new Map<string, { small: boolean; at: number }>();

/**
 * Whether the agent's whole index is small enough to show the evidence
 * selector a wider slice of it. On a site of a few dozen pages the usual 18
 * passages are a narrow keyhole, and the cost of 30 is one longer prompt.
 */
export async function isSmallSite(agentId: string) {
  const cached = sizeCache.get(agentId);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.small;
  try {
    const [row] = await db.execute<{ total: number }>(sql`
      select count(*)::int as total from (
        select 1 from chunks where agent_id = ${agentId} limit ${SMALL_SITE_CHUNKS + 1}
      ) c
    `);
    const small = Number(row?.total ?? SMALL_SITE_CHUNKS + 1) <= SMALL_SITE_CHUNKS;
    sizeCache.set(agentId, { small, at: Date.now() });
    return small;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Contacts

/**
 * The contact details the crawl read from the site's links: the contact page's
 * first, then the home page's header and footer, then any other page's.
 */
export async function siteContacts(agentId: string): Promise<ContactDetails> {
  const rows = await db
    .execute<{ contacts: ContactDetails; url: string | null }>(sql`
      select d.metadata->'contacts' as contacts, d.canonical_url as url
      from documents d join sources s on s.id = d.source_id
      where s.agent_id = ${agentId} and d.metadata ? 'contacts'
      order by (coalesce(d.canonical_url, '') ~* 'contact') desc, length(coalesce(d.canonical_url, '')), d.id
      limit 20
    `)
    .catch(() => []);
  const merged: ContactDetails = { phones: [], emails: [], whatsapp: [] };
  const add = (list: string[], value: string, key: (item: string) => string) => {
    if (!list.some((item) => key(item) === key(value))) list.push(value);
  };
  const digits = (value: string) => value.replace(/\D/g, "").slice(-9);
  for (const row of rows) {
    for (const value of row.contacts?.phones ?? []) add(merged.phones, value, digits);
    for (const value of row.contacts?.emails ?? []) add(merged.emails, value, (item) => item.toLowerCase());
    for (const value of row.contacts?.whatsapp ?? []) add(merged.whatsapp, value, digits);
  }
  return {
    phones: merged.phones.slice(0, 3),
    emails: merged.emails.slice(0, 3),
    whatsapp: merged.whatsapp.slice(0, 2),
  };
}
