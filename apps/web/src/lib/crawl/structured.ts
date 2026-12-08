import * as cheerio from "cheerio";

/**
 * Facts a page publishes in its markup rather than in its visible text.
 *
 * A reader sees a phone number on a contact card and a "White: out of stock"
 * label when they pick a colour. The crawler saw neither: the number was a
 * link on its own line, which Readability drops as navigation, and the stock
 * of each colour lives in a JSON attribute the shop software reads when the
 * visitor changes the dropdown. Gionee's contact page was indexed as "Phone
 * Email Address", and the assistant told a visitor the white A9 Pro was in
 * stock when the shop says it is not.
 *
 * Everything here reads what the site software publishes for machines
 * (schema.org data, WooCommerce and Shopify product JSON, tel:/mailto:/WhatsApp
 * links), so it does not depend on any theme and works the same on every shop
 * built on that software.
 */

export type ProductVariant = {
  /** "Colors: White", or the variant's own name. */
  label: string;
  price?: number;
  regularPrice?: number;
  inStock?: boolean;
  sku?: string;
};

export type ProductRecord = {
  name: string;
  currency?: string;
  /** The lowest price, or the only one. */
  price?: number;
  /** The highest price, when variants differ. */
  maxPrice?: number;
  regularPrice?: number;
  inStock?: boolean;
  sku?: string;
  categories: string[];
  variants: ProductVariant[];
};

export type ContactDetails = {
  phones: string[];
  emails: string[];
  whatsapp: string[];
};

type LdNode = Record<string, unknown>;

function nodes(value: unknown, out: LdNode[] = []): LdNode[] {
  if (Array.isArray(value)) {
    for (const item of value) nodes(item, out);
  } else if (value && typeof value === "object") {
    const node = value as LdNode;
    out.push(node);
    if (node["@graph"]) nodes(node["@graph"], out);
  }
  return out;
}

function typeIs(node: LdNode, pattern: RegExp) {
  const type = node["@type"];
  return Array.isArray(type) ? type.some((item) => pattern.test(String(item))) : pattern.test(String(type ?? ""));
}

function number(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/[^\d.]/g, ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function availability(value: unknown): boolean | undefined {
  const text = String(value ?? "");
  if (!text) return undefined;
  if (/InStock|LimitedAvailability|OnlineOnly|InStoreOnly|PreOrder|BackOrder/i.test(text)) return true;
  if (/OutOfStock|SoldOut|Discontinued/i.test(text)) return false;
  return undefined;
}

function clean(value: unknown) {
  return String(value ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function words(slug: string) {
  const text = slug.replace(/^attribute_(?:pa_)?/, "").replace(/[-_]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function jsonLd($: cheerio.CheerioAPI): LdNode[] {
  const out: LdNode[] = [];
  $("script[type='application/ld+json']").each((_, element) => {
    try {
      nodes(JSON.parse($(element).text()), out);
    } catch {
      // A broken block is the site's problem; the rest of the page still counts.
    }
  });
  return out;
}

/** Variants from WooCommerce's `data-product_variations`, labelled as the dropdown shows them. */
function wooVariants($: cheerio.CheerioAPI): ProductVariant[] {
  const raw = $("form.variations_form").attr("data-product_variations");
  if (!raw || raw === "false") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: ProductVariant[] = [];
  for (const item of parsed.slice(0, 60)) {
    if (!item || typeof item !== "object") continue;
    const variation = item as LdNode;
    if (variation.variation_is_visible === false) continue;
    const attributes = (variation.attributes ?? {}) as Record<string, unknown>;
    const parts = Object.entries(attributes).map(([key, value]) => {
      const slug = String(value ?? "");
      const option = slug
        ? $(`select[name='${key}'] option`).filter((_, el) => $(el).attr("value") === slug).first().text().trim()
        : "";
      const field = key.replace(/^attribute_/, "");
      const name =
        $(`label[for='${field}']`).first().text().trim() || words(key);
      return `${name}: ${option || (slug ? words(slug) : "any")}`;
    });
    if (!parts.length) continue;
    out.push({
      label: parts.join(", "),
      price: number(variation.display_price),
      regularPrice: number(variation.display_regular_price),
      inStock: typeof variation.is_in_stock === "boolean" ? variation.is_in_stock : undefined,
      sku: clean(variation.sku) || undefined,
    });
  }
  return out;
}

/**
 * Variants from a Shopify theme's product JSON (`{{ product | json }}`), whose
 * prices are in cents. Only trusted on pages that load from Shopify's CDN.
 */
function shopifyVariants($: cheerio.CheerioAPI, html: string): { variants: ProductVariant[]; type?: string } {
  if (!/cdn\.shopify\.com|Shopify\.theme/i.test(html)) return { variants: [] };
  let found: { variants: ProductVariant[]; type?: string } = { variants: [] };
  $("script[type='application/json']").each((_, element) => {
    if (found.variants.length) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse($(element).text());
    } catch {
      return;
    }
    const product = (parsed && typeof parsed === "object" && "product" in (parsed as LdNode)
      ? (parsed as LdNode).product
      : parsed) as LdNode | undefined;
    const list = product?.variants;
    if (!Array.isArray(list) || !list.length) return;
    const variants = list
      .slice(0, 60)
      .filter((item): item is LdNode => Boolean(item) && typeof item === "object" && "available" in item)
      .map((variant) => ({
        label: clean(variant.title ?? variant.name),
        price: number(variant.price) !== undefined ? Number(variant.price) / 100 : undefined,
        regularPrice:
          number(variant.compare_at_price) !== undefined ? Number(variant.compare_at_price) / 100 : undefined,
        inStock: typeof variant.available === "boolean" ? variant.available : undefined,
        sku: clean(variant.sku) || undefined,
      }))
      // Shopify names a product with no options "Default Title".
      .filter((variant) => variant.label && !/^default title$/i.test(variant.label));
    if (variants.length) found = { variants, type: clean(product?.type) || undefined };
  });
  return found;
}

/** A shop's product as one record, or null when the page is not a product. */
export function readProduct(html: string): ProductRecord | null {
  const $ = cheerio.load(html);
  const ld = jsonLd($);
  const product = ld.find((node) => typeIs(node, /^(?:Product|ProductGroup)$/i));
  const wooForm = $("form.cart, form.variations_form").length > 0 && /woocommerce/i.test(html);
  const ogType = $("meta[property='og:type']").attr("content") ?? "";
  const ogProduct = /^(?:og:)?product/i.test(ogType);
  // A category or collection page lists many products and sells none itself.
  const productNodes = ld.filter((node) => typeIs(node, /^(?:Product|ProductGroup)$/i));
  if (!wooForm && !ogProduct && (!product || productNodes.length > 1)) return null;

  // The shop's own product heading first: the schema name is often the SEO
  // title, "A9 Pro AirPods ... Price in Pakistan | Gionee.pk".
  const name =
    clean($("h1.product_title, h1.product__title, .product-single__title").first().text()) ||
    clean(product?.name ?? $("meta[property='og:title']").attr("content")).replace(/\s+[|–-]\s+[^|–-]+$/, "");
  if (!name) return null;

  const offers = product ? nodes(product.offers ?? []).filter((offer) => offer.price !== undefined || offer.lowPrice !== undefined || offer.priceSpecification) : [];
  const first = offers[0];
  const spec = first?.priceSpecification ? nodes(first.priceSpecification)[0] : undefined;
  const currency = clean(
    first?.priceCurrency ??
      spec?.priceCurrency ??
      $("meta[property='product:price:currency'], meta[property='og:price:currency']").attr("content") ??
      $(".woocommerce-Price-currencySymbol").first().text(),
  ) || undefined;

  let variants: ProductVariant[] = wooVariants($);
  let shopifyType: string | undefined;
  if (!variants.length) {
    const shopify = shopifyVariants($, html);
    variants = shopify.variants;
    shopifyType = shopify.type;
  }
  if (!variants.length && product) {
    // schema.org variants: a ProductGroup's hasVariant, or one offer per option.
    const members = nodes(product.hasVariant ?? []).filter((node) => typeIs(node, /^Product$/i));
    if (members.length) {
      variants = members.slice(0, 60).map((member) => {
        const offer = nodes(member.offers ?? [])[0];
        return {
          label: clean(member.name),
          price: number(offer?.price),
          inStock: availability(offer?.availability),
          sku: clean(member.sku) || undefined,
        };
      });
    } else if (offers.length > 1) {
      variants = offers.slice(0, 60).map((offer, index) => ({
        label: clean(offer.name ?? offer.sku) || `Option ${index + 1}`,
        price: number(offer.price),
        inStock: availability(offer.availability),
        sku: clean(offer.sku) || undefined,
      }));
    }
    variants = variants.filter((variant) => variant.label);
  }

  const prices = variants.map((variant) => variant.price).filter((value): value is number => value !== undefined);
  const price =
    (prices.length ? Math.min(...prices) : undefined) ??
    number(first?.lowPrice) ??
    number(first?.price ?? spec?.price) ??
    number($("meta[property='product:price:amount'], meta[property='og:price:amount']").attr("content"));
  const maxPrice = prices.length ? Math.max(...prices) : number(first?.highPrice);
  const variantStock = variants.map((variant) => variant.inStock).filter((value) => value !== undefined);
  const inStock = variantStock.length
    ? variantStock.some(Boolean)
    : (availability(first?.availability) ??
      ($(".stock.out-of-stock").length ? false : $(".stock.in-stock").length ? true : undefined));

  const categories = new Set<string>();
  $(".product_meta .posted_in a").each((_, element) => {
    const text = clean($(element).text());
    if (text) categories.add(text);
  });
  for (const value of [product?.category].flat()) {
    const text = clean(typeof value === "object" && value ? (value as LdNode).name : value);
    if (text && text.length < 60) categories.add(text.split(/\s*>\s*/).pop() ?? text);
  }
  if (shopifyType) categories.add(shopifyType);
  if (!categories.size) {
    const crumbs = ld.find((node) => typeIs(node, /^BreadcrumbList$/i));
    const items = nodes(crumbs?.itemListElement ?? []);
    const parent = items.length >= 3 ? items[items.length - 2] : undefined;
    const label = clean(parent?.name ?? (parent?.item as LdNode | undefined)?.name);
    if (label && !/^home$/i.test(label)) categories.add(label);
  }

  const regularPrices = variants.map((variant) => variant.regularPrice).filter((value): value is number => value !== undefined);
  return {
    name,
    currency,
    price,
    maxPrice: maxPrice !== undefined && price !== undefined && maxPrice > price ? maxPrice : undefined,
    regularPrice: regularPrices.length ? Math.max(...regularPrices) : undefined,
    inStock,
    sku: clean(product?.sku) || undefined,
    categories: [...categories].slice(0, 6),
    variants,
  };
}

export function formatMoney(amount: number | undefined, currency: string | undefined) {
  if (amount === undefined) return "";
  const shown = amount.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return currency ? `${currency} ${shown}` : shown;
}

/**
 * The product as lines of page text.
 *
 * The first line keeps the shape `productFacts` always wrote. Each variant gets
 * its own sentence naming the product, so a passage cut from the middle of a
 * long option list still says which product a colour belongs to.
 */
export function productFactsText(product: ProductRecord): string {
  const price =
    product.maxPrice !== undefined
      ? `${formatMoney(product.price, product.currency)} to ${formatMoney(product.maxPrice, product.currency)}`
      : formatMoney(product.price, product.currency);
  const head = [
    `Product: ${product.name}`,
    price ? `Price: ${price}` : "",
    product.inStock === undefined ? "" : `Availability: ${product.inStock ? "In Stock" : "Out Of Stock"}`,
    product.sku ? `SKU: ${product.sku}` : "",
  ].filter(Boolean);
  const lines = head.length > 1 ? [head.join(" | ")] : [];
  if (product.categories.length) lines.push(`Category: ${product.categories.join(", ")}`);
  for (const variant of product.variants) {
    const parts = [
      variant.inStock === undefined ? "" : variant.inStock ? "in stock" : "out of stock",
      variant.price !== undefined ? formatMoney(variant.price, product.currency) : "",
      variant.regularPrice !== undefined && variant.price !== undefined && variant.regularPrice > variant.price
        ? `regular price ${formatMoney(variant.regularPrice, product.currency)}`
        : "",
    ].filter(Boolean);
    if (parts.length) lines.push(`${product.name}, ${variant.label}: ${parts.join(", ")}.`);
  }
  return lines.join("\n");
}

function phoneFromHref(href: string) {
  return decodeURIComponent(href.replace(/^tel:/i, "")).replace(/[^\d+]/g, "");
}

function whatsappNumber(href: string) {
  try {
    const url = new URL(href);
    if (/(^|\.)wa\.me$/i.test(url.hostname)) return url.pathname.replace(/\D/g, "");
    if (/whatsapp\.com$/i.test(url.hostname) || url.protocol === "whatsapp:") {
      return (url.searchParams.get("phone") ?? "").replace(/\D/g, "");
    }
  } catch {
    return "";
  }
  return "";
}

/**
 * Phone numbers, email addresses and WhatsApp numbers from the links in a
 * piece of markup. The link text is kept when it shows the number the way the
 * site writes it.
 */
export function contactDetails(anchors: Array<{ href: string; text: string }>): ContactDetails {
  const phones = new Map<string, string>();
  const emails = new Set<string>();
  const whatsapp = new Map<string, string>();
  for (const { href, text } of anchors) {
    const shown = text.replace(/\s+/g, " ").trim();
    if (/^tel:/i.test(href)) {
      const digits = phoneFromHref(href);
      if (digits.replace(/\D/g, "").length < 6) continue;
      const key = digits.replace(/\D/g, "").slice(-9);
      if (!phones.has(key)) phones.set(key, /\d{3}/.test(shown) && shown.length <= 24 ? shown : digits);
    } else if (/^mailto:/i.test(href)) {
      const address = decodeURIComponent(href.replace(/^mailto:/i, "").split("?")[0]).trim().toLowerCase();
      if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(address)) emails.add(address);
    } else {
      const digits = whatsappNumber(href);
      if (digits.length >= 8) {
        const key = digits.slice(-9);
        if (!whatsapp.has(key)) whatsapp.set(key, `+${digits}`);
      }
    }
  }
  return {
    phones: [...phones.values()].slice(0, 5),
    emails: [...emails].slice(0, 5),
    whatsapp: [...whatsapp.values()].slice(0, 3),
  };
}

/**
 * Contact details as one line of page text, leaving out any the page text
 * already shows, so a contact page that reads fine is not repeated.
 */
export function contactFactsText(details: ContactDetails, pageText: string, prefix = "Contact details"): string {
  const digitsInText = pageText.replace(/\D/g, "");
  const lowerText = pageText.toLowerCase();
  const missingNumber = (value: string) => !digitsInText.includes(value.replace(/\D/g, "").slice(-9));
  const phones = details.phones.filter(missingNumber);
  const emails = details.emails.filter((email) => !lowerText.includes(email));
  const whatsapp = details.whatsapp.filter((value) => missingNumber(value) || !/whatsapp/i.test(pageText));
  const parts = [
    phones.length ? `Phone: ${phones.join(", ")}` : "",
    emails.length ? `Email: ${emails.join(", ")}` : "",
    whatsapp.length ? `WhatsApp: ${whatsapp.join(", ")}` : "",
  ].filter(Boolean);
  return parts.length ? `${prefix}: ${parts.join(" | ")}` : "";
}

/** The software a site is built on, from what it loads. Null when unknown. */
export function detectPlatform(html: string): string | null {
  if (/cdn\.shopify\.com|Shopify\.theme/i.test(html)) return "Shopify";
  if (/\/wp-content\/plugins\/woocommerce|woocommerce-page|wc-block-|class="[^"]*\bwoocommerce\b/i.test(html)) return "WooCommerce";
  if (/\/wp-content\/|\/wp-includes\/|<meta[^>]+generator[^>]+WordPress/i.test(html)) return "WordPress";
  if (/static\.wixstatic\.com|wix-warmup-data|_wixCIDX/i.test(html)) return "Wix";
  if (/static1\.squarespace\.com|Static\.SQUARESPACE_CONTEXT/i.test(html)) return "Squarespace";
  if (/data-wf-site|webflow\.js|assets\.website-files\.com/i.test(html)) return "Webflow";
  if (/Mage\.Cookies|\/static\/version\d+\/frontend\/|data-mage-init/i.test(html)) return "Magento";
  if (/cdn\d*\.bigcommerce\.com|BCData/i.test(html)) return "BigCommerce";
  if (/<meta[^>]+generator[^>]+Joomla/i.test(html)) return "Joomla";
  if (/<meta[^>]+generator[^>]+Drupal|\/sites\/default\/files\//i.test(html)) return "Drupal";
  if (/id="__NEXT_DATA__"|\/_next\/static\//i.test(html)) return "Next.js";
  return null;
}
