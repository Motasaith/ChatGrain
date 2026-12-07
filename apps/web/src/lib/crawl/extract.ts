import { createHash } from "node:crypto";
import { Readability } from "@mozilla/readability";
import * as cheerio from "cheerio";
import { decodeHTML } from "entities";
import { JSDOM } from "jsdom";

/**
 * Removes entities that survive HTML parsing.
 *
 * Extraction already decodes once, so anything left is double-encoded in the
 * source (`&amp;amp;`), which is common on sites that escape user content on
 * the way in and again on the way out. Left alone it reaches the index and the
 * model verbatim, and answers end up containing literal "&amp;".
 */
function decodeResidualEntities(value: string) {
  return /&(?:[a-z][a-z0-9]{1,31}|#\d{1,7}|#x[\da-f]{1,6});/i.test(value)
    ? decodeHTML(value)
    : value;
}

export type ExtractedPage = {
  url: string;
  title: string;
  text: string;
  contentHash: string;
  links: string[];
  description?: string;
  publishedAt?: string;
};

export type SiteBrand = {
  name: string;
  logoUrl?: string;
  iconUrl?: string;
  primaryColor: string;
};

export function isSoftNotFound(html: string) {
  const $ = cheerio.load(html);
  const title =
    $("meta[property='og:title']").attr("content")?.trim() ||
    $("title").text().trim();
  return /^(?:404(?:\s+error)?|not found|page not found)(?:\s*[|—–-]|$)/i.test(
    title,
  );
}

/**
 * A not-found page recognised from its text rather than its title.
 *
 * Single-page apps answer every URL with HTTP 200 and the site's normal
 * title, then draw "404 Page not found" in script. The title check above
 * cannot see that, so once rendering worked, deleted blog posts were indexed
 * as pages whose whole content was the error message. Only short pages
 * qualify: a long article that mentions a 404 is still an article.
 */
export function isSoftNotFoundText(text: string) {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length > 600) return false;
  return /\b404\b[^.]{0,40}(?:not found|error)|\bpage not found\b|\bpage (?:you(?:'|’)re|you are) looking for (?:does(?:n(?:'|’)t| not) exist|(?:could|can)(?:n(?:'|’)t| not) be found|was not found|has been (?:moved|removed|deleted))/i.test(
    compact,
  );
}

function absoluteUrl(value: string | undefined, base: URL) {
  if (!value) return undefined;
  try {
    const url = new URL(value, base);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function colorDistance(hex: string) {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)
    ?.map((part) => Number.parseInt(part, 16));
  return channels?.length === 3
    ? Math.max(...channels) - Math.min(...channels)
    : 0;
}

function normalizedHex(value: string) {
  const match = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return undefined;
  const hex =
    match[1].length === 3
      ? [...match[1]].map((channel) => channel.repeat(2)).join("")
      : match[1];
  return `#${hex.toLowerCase()}`;
}

function inlineSvgLogo(
  $: cheerio.CheerioAPI,
  siteName: string | undefined,
) {
  const nameTerms =
    siteName?.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  const candidates = $("svg")
    .toArray()
    .map((element) => {
      const item = $(element);
      const parent = item.closest("a, header, nav, [class*='brand'], [class*='logo']");
      const label = [
        item.attr("aria-label"),
        item.attr("title"),
        item.attr("id"),
        item.attr("class"),
        parent.attr("aria-label"),
        parent.attr("class"),
        parent.attr("id"),
        parent.text().slice(0, 120),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      let score = /logo|brand/.test(label) ? 10 : 0;
      if (nameTerms.some((term) => label.includes(term))) score += 6;
      if (item.parents("header, nav").length) score += 3;
      if (item.parents("a").length) score += 1;
      return { element, score };
    })
    .filter((candidate) => candidate.score >= 6)
    .sort((a, b) => b.score - a.score);
  const candidate = candidates[0]?.element;
  if (!candidate) return undefined;

  const source = $.html(candidate);
  if (!source || source.length > 40_000) return undefined;
  const sanitized = cheerio.load(source, { xmlMode: true });
  sanitized("script, foreignObject, iframe, object, embed").remove();
  sanitized("*").each((_, element) => {
    if (!("attribs" in element)) return;
    for (const [name, value] of Object.entries(element.attribs)) {
      if (/^on/i.test(name)) sanitized(element).removeAttr(name);
      if (
        /^(?:href|xlink:href)$/i.test(name) &&
        value &&
        !value.startsWith("#")
      ) {
        sanitized(element).removeAttr(name);
      }
    }
  });
  const svg = sanitized("svg").first();
  svg.attr("xmlns", "http://www.w3.org/2000/svg");
  const output = sanitized.xml(svg);
  if (!output || output.length > 40_000) return undefined;
  return `data:image/svg+xml;base64,${Buffer.from(output).toString("base64")}`;
}

export function extractBrand(html: string, pageUrl: URL): SiteBrand {
  const $ = cheerio.load(html);
  const title = $("meta[property='og:site_name']").attr("content")?.trim();
  const fallbackTitle = $("title")
    .text()
    .split(/[|–—-]/)[0]
    .trim();
  const siteName =
    title ||
    fallbackTitle ||
    pageUrl.hostname.replace(/^www\./, "");
  const logo = $("img")
    .toArray()
    .find((element) => {
      const item = $(element);
      return /logo|brand/i.test(
        `${item.attr("class")} ${item.attr("id")} ${item.attr("alt")} ${item.attr("data-testid")}`,
      );
    });
  const logoSource = logo
    ? $(logo).attr("src") ||
      $(logo).attr("data-src") ||
      $(logo).attr("srcset")?.split(",")[0]?.trim().split(/\s+/)[0]
    : undefined;
  const icon =
    $("link[rel='apple-touch-icon']").first().attr("href") ??
    $("link[rel~='icon'][type='image/svg+xml']").first().attr("href") ??
    $("link[rel~='icon'][href$='.svg']").first().attr("href") ??
    $("link[rel~='icon']").first().attr("href");
  const logoUrl =
    absoluteUrl(logoSource, pageUrl) ??
    inlineSvgLogo($, siteName);
  const iconUrl =
    absoluteUrl(icon, pageUrl) ??
    absoluteUrl("/favicon.ico", pageUrl);

  const theme = normalizedHex(
    $("meta[name='theme-color']").attr("content") ?? "",
  );
  const colors = html.match(/#[0-9a-f]{3}(?:[0-9a-f]{3})?\b/gi) ?? [];
  const counts = new Map<string, number>();
  for (const raw of colors) {
    const color = normalizedHex(raw);
    if (!color) continue;
    if (
      colorDistance(color) > 35 &&
      !["#ffffff", "#000000", "#f5f5f5"].includes(color)
    ) {
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
  }
  const frequent = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  return {
    name: siteName,
    logoUrl,
    iconUrl,
    primaryColor:
      theme ?? frequent ?? "#177e51",
  };
}

/**
 * Elements that end a line of prose. `textContent` ignores layout entirely, so
 * a step card renders as "2See it instantlyOur client-side parser reads..." -
 * three separate blocks welded into one unsearchable string. That text is what
 * gets embedded, keyword-indexed and shown to the model, so the damage is not
 * cosmetic: "EML" inside `<li>EML</li><li>MSG</li>` becomes the token
 * "EMLMSGMBOX", which no query for "EML" can ever match.
 */
const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "details", "dd", "div", "dl",
  "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3",
  "h4", "h5", "h6", "header", "hgroup", "hr", "li", "main", "nav", "ol", "p",
  "pre", "section", "summary", "table", "tbody", "tfoot", "thead", "tr", "ul",
]);

/** Cells sit side by side, so they need a separator that is not a line break. */
const CELL_TAGS = new Set(["td", "th"]);

/** Never contributes visible text, and its contents are not prose. */
const SKIPPED_TAGS = new Set(["script", "style", "noscript", "template"]);

function cardShape(element: Element) {
  return `${element.tagName}>${[...element.children]
    .slice(0, 8)
    .map((child) => child.tagName)
    .join(",")}`;
}

/** Card lines are labels and figures, not sentences. */
const CARD_MAX_LINE = 100;
const CARD_MAX_LINES = 10;

/**
 * The lines of a card in a grid of look-alike cards, or null when the element
 * is not one.
 *
 * A pricing grid read as one line per label put each price between two course
 * names: "... 5 HOURS PACKAGE (Manual) ... Available as Regular Course £470 /
 * Course 10 HOURS COURSE (Manual) ...", and the model told a visitor the
 * 5-hour package cost £470. Cards are recognised by shape rather than class,
 * because Readability strips classes: three or more siblings with the same
 * tag and child tags, each holding a few short lines.
 */
const siblingShapes = new WeakMap<Element, Map<string, number>>();

function cardLines(element: Element): string[] | null {
  const parent = element.parentElement;
  if (!parent || parent.children.length < 3) return null;
  let shapes = siblingShapes.get(parent);
  if (!shapes) {
    shapes = new Map();
    for (const sibling of parent.children) {
      const shape = cardShape(sibling);
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
    }
    siblingShapes.set(parent, shapes);
  }
  if ((shapes.get(cardShape(element)) ?? 0) < 3) return null;
  const lines = blockText(element, { asCard: true })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (
    lines.length < 2 ||
    lines.length > CARD_MAX_LINES ||
    lines.some((line) => line.length > CARD_MAX_LINE)
  ) {
    return null;
  }
  return lines;
}

/**
 * Serialises an element the way a reader sees it rather than the way the DOM
 * stores it. jsdom implements no `innerText`, so the block boundaries have to
 * be reinstated by hand. A card in a grid comes out as one line, its parts
 * separated by " | ", so its price stays with its name.
 */
export function blockText(
  root: Element,
  { asCard = false }: { asCard?: boolean } = {},
): string {
  let out = "";
  const append = (value: string) => {
    if (!value) return;
    // Nested blocks emit a newline per level, so separators are collapsed
    // rather than stacked. Two survive, because `chunkText` splits on the blank
    // line; a third would only ever be a nesting artefact.
    if (value === "\n" && /\n[ \t]*\n[ \t]*$/.test(out)) return;
    if (value === " | " && (!out || /[\n|]\s*$/.test(out))) return;
    out += value;
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out += node.nodeValue ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (SKIPPED_TAGS.has(tag)) return;
    if (tag === "br") {
      append("\n");
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block && !(asCard && element === root)) {
      const card = cardLines(element);
      if (card) {
        append("\n");
        append("\n");
        out += card.join(" | ");
        append("\n");
        append("\n");
        return;
      }
    }
    if (block) append("\n");
    else if (CELL_TAGS.has(tag)) append(" | ");
    for (const child of element.childNodes) walk(child);
    if (block) append("\n");
  };
  walk(root);
  return out;
}

/**
 * Share of the page Readability must keep before its result is trusted.
 *
 * Readability is tuned for prose articles. On pages built from cards, grids or
 * tabbed panels - product specs, calculator explainers, documentation - it
 * keeps the single largest block and discards the rest, so a rich page indexes
 * at a fraction of its real content and the agent cannot answer from sections
 * that are plainly on screen.
 */
const READABILITY_MIN_SHARE = 0.55;

/**
 * Picks between Readability's article text and a whole-page reading.
 *
 * The whole-page text comes from a document that already had scripts, nav,
 * footers, asides and forms removed, so falling back to it costs a little
 * boilerplate and recovers whole sections that would otherwise be missing.
 */
export function chooseExtraction(readable: string, wholePage: string) {
  if (!readable) return wholePage;
  if (!wholePage) return readable;
  return readable.length >= wholePage.length * READABILITY_MIN_SHARE
    ? readable
    : wholePage;
}

type JsonLdNode = Record<string, unknown>;

function jsonLdNodes(value: unknown, out: JsonLdNode[] = []): JsonLdNode[] {
  if (Array.isArray(value)) {
    for (const item of value) jsonLdNodes(item, out);
  } else if (value && typeof value === "object") {
    const node = value as JsonLdNode;
    out.push(node);
    if (node["@graph"]) jsonLdNodes(node["@graph"], out);
  }
  return out;
}

function isProduct(node: JsonLdNode) {
  const type = node["@type"];
  return Array.isArray(type)
    ? type.some((item) => /^(?:Product|ProductGroup)$/i.test(String(item)))
    : /^(?:Product|ProductGroup)$/i.test(String(type ?? ""));
}

function money(amount: unknown, currency: unknown) {
  if (amount === undefined || amount === null || amount === "") return "";
  const number = Number(amount);
  const shown = Number.isFinite(number) ? number.toLocaleString("en-US") : String(amount);
  return `${currency ? `${String(currency)} ` : ""}${shown}`;
}

/**
 * Price, stock and SKU from the page's schema.org Product data, as one line.
 *
 * Shop platforms put these in a summary block beside the gallery, while the
 * long description sits in a tab below. Readability keeps the description and
 * drops the summary, so a product page indexed as a fine article with no price
 * - and the assistant answered "the price is not in the information I have"
 * about a product whose page shows it in large type. The structured data is
 * published for search engines on WooCommerce, Shopify and most other shop
 * software, so reading it costs nothing and does not depend on any theme.
 */
export function productFacts(html: string): string {
  const $ = cheerio.load(html);
  const lines: string[] = [];
  $("script[type='application/ld+json']").each((_, element) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse($(element).text());
    } catch {
      return;
    }
    for (const node of jsonLdNodes(parsed).filter(isProduct).slice(0, 3)) {
      const offers = jsonLdNodes(node.offers ?? []).filter(
        (offer) => offer.price !== undefined || offer.lowPrice !== undefined || offer.priceSpecification,
      );
      const offer = offers[0];
      const spec = offer?.priceSpecification
        ? jsonLdNodes(offer.priceSpecification)[0]
        : undefined;
      const currency = offer?.priceCurrency ?? spec?.priceCurrency;
      const price =
        offer?.lowPrice !== undefined && offer?.highPrice !== undefined && offer.lowPrice !== offer.highPrice
          ? `${money(offer.lowPrice, currency)} to ${money(offer.highPrice, currency)}`
          : money(offer?.price ?? spec?.price ?? offer?.lowPrice, currency);
      const availability = String(offer?.availability ?? "")
        .replace(/^https?:\/\/schema\.org\//i, "")
        .replace(/([a-z])([A-Z])/g, "$1 $2");
      const parts = [
        node.name ? `Product: ${String(node.name)}` : "",
        price ? `Price: ${price}` : "",
        availability ? `Availability: ${availability}` : "",
        node.sku ? `SKU: ${String(node.sku)}` : "",
      ].filter(Boolean);
      if (parts.length > 1) lines.push(parts.join(" | "));
    }
  });
  if (!lines.length) {
    const amount = $("meta[property='product:price:amount']").attr("content");
    const currency = $("meta[property='product:price:currency']").attr("content");
    if (amount) lines.push(`Price: ${money(amount, currency)}`);
  }
  return [...new Set(lines)].join("\n");
}

/**
 * Whether the HTML is a single product's page in a shop.
 *
 * Signals the shop software itself publishes, not theme markup: the Open Graph
 * product type, schema.org Product data, WooCommerce's single-product body
 * class and add-to-cart button, or a /product(s)/ URL that carries a cart form.
 */
export function looksLikeProductPage(html: string, pageUrl: URL): boolean {
  if (/<meta[^>]+property=["']og:type["'][^>]+content=["'](?:og:)?product["']/i.test(html)) return true;
  if (/<meta[^>]+content=["'](?:og:)?product["'][^>]+property=["']og:type["']/i.test(html)) return true;
  if (/["']@type["']\s*:\s*(?:\[[^\]]*)?["'](?:Product|ProductGroup)["']/i.test(html)) return true;
  if (/<body[^>]+class=["'][^"']*\bsingle-product\b/i.test(html)) return true;
  if (/single_add_to_cart_button/i.test(html)) return true;
  return (
    /\/products?\/[^/]+\/?$/i.test(pageUrl.pathname) &&
    /add[-_ ]?to[-_ ]?cart|addtocart|product-form/i.test(html)
  );
}

/**
 * Whether extracted text states a price anywhere.
 *
 * Deliberately broad: a currency symbol or code next to a number, in either
 * order, or the "Price:" line `productFacts` writes. A false positive only
 * skips one extra browser render; a false negative costs one.
 */
export function hasVisiblePrice(text: string): boolean {
  return new RegExp(PRICE_PATTERN_SOURCE, "i").test(text);
}

const currencyCodes = "Rs\\.?|PKR|USD|EUR|GBP|INR|AED|SAR|CAD|AUD|NZD|SGD|MYR|BDT|LKR|NPR";
/** Source of the price pattern, shared with the browser renderer's wait. */
export const PRICE_PATTERN_SOURCE =
  `(?:[$€£₹¥₨]|\\b(?:${currencyCodes}))\\s?\\d|\\d[\\d,.]*\\s?(?:[$€£₹¥₨]|(?:${currencyCodes})\\b)|\\bPrice:\\s*\\S*\\d`;

/**
 * The page's own heading in front of a title that does not mention it.
 *
 * Single-page apps and some themes give every page the same <title>: all 44
 * Toolhive tools were "Toolhive, 44+ Free Online Creative Tools", so citations,
 * "here is what we cover" lists and title matching could not tell the image
 * compressor from the QR generator. The <h1> still names the page.
 */
export function withPageHeading(title: string, heading: string | undefined) {
  const h1 = decodeResidualEntities((heading ?? "").replace(/\s+/g, " ").trim());
  if (h1.length < 3 || h1.length > 120) return title;
  const normalise = (value: string) =>
    value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (normalise(title).includes(normalise(h1))) return title;
  // A heading that is a loading message or a generic greeting says less than
  // the title it would sit in front of.
  if (/^(?:loading|welcome|home|menu)\b/i.test(h1)) return title;
  return `${h1} | ${title}`;
}

const RELATED_HEADING =
  /^(?:related|similar|other|more|recommended)\s+(?:courses?|products?|posts?|articles?|items?|services?|listings?|packages?|stories|reads|tools?)\b|^you (?:may|might) also (?:like|be interested in)\b|^customers also (?:bought|viewed)\b/i;

/**
 * Removes "Related products" style listings: other pages' names and prices.
 *
 * Each of thirty course pages ended with "Related Courses: 10 HOURS COURSE
 * (Manual) £470, 15 HOURS COURSE (Manual) £705 ...", so the passage about one
 * course carried three other courses' prices, and answers paired prices with
 * the wrong course. Those pages are indexed in their own right; the listing
 * only adds confusion. Matched by heading text or by the class names shop and
 * blog themes give the block.
 */
export function removeRelatedListings(document: Document) {
  for (const element of document.querySelectorAll(
    "section.related, .related.products, .related-products, .related-posts, .upsells, .cross-sells, [class*='related-courses'], [class*='related-items']",
  )) {
    element.remove();
  }
  for (const heading of document.querySelectorAll("h2, h3, h4, h5")) {
    if (!heading.isConnected) continue;
    const text = heading.textContent?.replace(/\s+/g, " ").trim() ?? "";
    if (!RELATED_HEADING.test(text)) continue;
    const parent = heading.parentElement;
    // The usual shape is a wrapper holding the heading and its grid. Remove
    // the wrapper when the heading opens it and it is not the page itself.
    if (
      parent &&
      parent.firstElementChild === heading &&
      !/^(?:body|main|article)$/i.test(parent.tagName) &&
      (parent.textContent?.length ?? 0) < 4_000
    ) {
      parent.remove();
      continue;
    }
    let sibling = heading.nextElementSibling;
    while (sibling && !/^H[1-5]$/.test(sibling.tagName)) {
      const next = sibling.nextElementSibling;
      sibling.remove();
      sibling = next;
    }
    heading.remove();
  }
}

/**
 * Removes elements whose only text is a stylesheet.
 *
 * Some plugins keep CSS in a hidden <div> rather than a <style> tag, for an
 * iframe to copy later; it was indexed as page text, so passages ended
 * "body::-webkit-scrollbar { width: 7px; }". Code samples in <pre> and <code>
 * are left alone.
 */
export function removeCssText(document: Document) {
  for (const element of document.querySelectorAll("div, span, p")) {
    if (element.children.length || element.closest("pre, code")) continue;
    const text = element.textContent?.trim() ?? "";
    if (
      text.length > 20 &&
      /^(?:[^{}]+\{[^{}]*\}\s*)+$/.test(text) &&
      /[-a-z]+\s*:\s*[^;{}]+;/i.test(text)
    ) {
      element.remove();
    }
  }
}

/**
 * Puts emoji that a CMS drew as images back as the characters they are.
 *
 * WordPress swaps each emoji for `<img class="emoji" alt="✔️">`. Readability
 * drops a block that holds several images and no paragraph as a gallery, so a
 * driving school's bank details, a list of four ticked lines, never reached
 * the index and the assistant could not say how to pay.
 */
export function replaceEmojiImages(document: Document) {
  for (const image of document.querySelectorAll("img")) {
    const alt = image.getAttribute("alt")?.trim() ?? "";
    const src = image.getAttribute("src") ?? "";
    const emoji =
      image.classList.contains("emoji") ||
      image.classList.contains("wp-smiley") ||
      /\/images\/core\/emoji\//.test(src);
    if (!emoji || !alt || alt.length > 16 || /[\p{L}\p{N}]/u.test(alt)) continue;
    image.replaceWith(document.createTextNode(alt));
  }
}

export function extractPage(html: string, pageUrl: URL): ExtractedPage {
  const dom = new JSDOM(html, { url: pageUrl.href });
  const document = dom.window.document;
  document
    .querySelectorAll(
      [
        "script",
        "style",
        "noscript",
        "nav",
        "footer",
        "form",
        "aside",
        "sup.reference",
        ".mw-editsection",
        ".mw-references-wrap",
        ".reflist",
        ".references",
        ".navbox",
        ".catlinks",
        "[role='navigation']",
        // Site chrome that is not inside <nav>: the banner, accessibility skip
        // links, screen-reader-only labels and mini-cart widgets. Left in, every
        // page of a shop began "Skip to main content ... My Account Rs 0 0
        // Cart", which was then quoted back to visitors as an answer, and a
        // sitewide banner edit marked every page as changed.
        "[role='banner']",
        "#masthead",
        ".site-header",
        ".skip-link",
        ".screen-reader-text",
        ".widget_shopping_cart",
        ".woocommerce-mini-cart",
        ".mini-cart",
      ].join(","),
    )
    .forEach((element) => element.remove());
  // A page-level <header> is site chrome; one inside an article or <main> is
  // the entry's own heading block and stays.
  for (const header of document.querySelectorAll("header")) {
    if (!header.closest("article, main, [role='main']")) header.remove();
  }
  for (const link of document.querySelectorAll("a")) {
    if (/^\s*skip to (?:main )?content\s*$/i.test(link.textContent ?? "")) {
      link.remove();
    }
  }
  for (const heading of document.querySelectorAll("h2, h3")) {
    if (
      /^(references|bibliography|external links|further reading|notes|citations)$/i.test(
        heading.textContent?.replace(/\[.*?]/g, "").trim() ?? "",
      )
    ) {
      let sibling = heading.nextElementSibling;
      while (sibling && sibling.tagName !== heading.tagName) {
        const next = sibling.nextElementSibling;
        sibling.remove();
        sibling = next;
      }
      heading.remove();
    }
  }
  replaceEmojiImages(document);
  removeRelatedListings(document);
  removeCssText(document);
  // Read before Readability runs. `parse()` is destructive: it rewrites the
  // document down to the article it chose, so anything read from `document`
  // afterwards is Readability's own output wearing the whole page's name.
  // That made `chooseExtraction` compare a value against itself and always
  // keep the article - on a card grid or a category hub, around a fifth of the
  // page. The fallback that exists to recover those sections could never fire.
  //
  // Taken from the stripped document rather than the raw HTML, so the fuller
  // reading is already free of nav, footer, aside, form and script text.
  const wholePage = document.body ? blockText(document.body).trim() : "";
  const reader = new Readability(dom.window.document, {
    charThreshold: 120,
    keepClasses: false,
  });
  const article = reader.parse();
  const $ = cheerio.load(html);
  // Readability returns `textContent` too, so its output needs the same repair.
  const readable = article?.content
    ? blockText(
        new JSDOM(`<body>${article.content}</body>`).window.document.body,
      ).trim()
    : (article?.textContent?.trim() ?? "");
  const facts = productFacts(html);
  const chosen = chooseExtraction(readable, wholePage);
  const text = decodeResidualEntities(facts ? `${facts}\n\n${chosen}` : chosen)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    // Trims each line without eating the blank line between paragraphs: `\s`
    // matches `\n`, so the old `\n\s+` collapsed every paragraph break and left
    // the chunker with a single undifferentiated block.
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const links = new Set<string>();
  $("a[href]").each((_, element) => {
    const value = absoluteUrl($(element).attr("href"), pageUrl);
    if (!value) return;
    const url = new URL(value);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$)/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    links.add(url.href);
  });

  // Titles are surfaced directly in citations and answers, so they need the
  // same treatment as the body text.
  const title = withPageHeading(
    decodeResidualEntities(
      article?.title?.trim() ||
        $("meta[property='og:title']").attr("content")?.trim() ||
        $("title").text().trim() ||
        pageUrl.pathname,
    ),
    $("h1").first().text(),
  );
  const publishedValue =
    $("meta[property='article:published_time']").attr("content") ??
    $("meta[name='date']").attr("content") ??
    $("meta[name='publish-date']").attr("content") ??
    $("time[datetime]").first().attr("datetime");
  const publishedDate = publishedValue
    ? new Date(publishedValue)
    : undefined;

  return {
    url: pageUrl.href,
    title: title.slice(0, 300),
    text,
    contentHash: createHash("sha256").update(text).digest("hex"),
    links: [...links],
    description: decodeResidualEntities(
      article?.excerpt ??
        $("meta[name='description']").attr("content")?.trim() ??
        "",
    ) || undefined,
    publishedAt:
      publishedDate && !Number.isNaN(publishedDate.getTime())
        ? publishedDate.toISOString()
        : undefined,
  };
}
