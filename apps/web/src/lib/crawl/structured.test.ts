import { describe, expect, it } from "vitest";
import { extractPage } from "./extract";
import { contactDetails, contactFactsText, detectPlatform, productFactsText, readProduct } from "./structured";

const variations = JSON.stringify([
  {
    attributes: { attribute_pa_colors: "black" },
    display_price: 2500,
    display_regular_price: 4000,
    is_in_stock: true,
    sku: "A9 (Black)",
    variation_is_visible: true,
  },
  {
    attributes: { attribute_pa_colors: "white" },
    display_price: 2000,
    display_regular_price: 3500,
    is_in_stock: false,
    sku: "A9 (White)",
    variation_is_visible: true,
  },
]).replace(/"/g, "&quot;");

const wooProduct = `<html><head>
<link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css">
<meta property="og:type" content="product">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"A9 Pro AirPods Price in Pakistan | Shop.pk","sku":"A9","offers":[{"@type":"AggregateOffer","lowPrice":"2000","highPrice":"2500","priceCurrency":"PKR","availability":"http://schema.org/InStock"}]}]}</script>
</head><body class="woocommerce single-product"><main>
<h1 class="product_title">A9 Pro AirPods</h1>
<form class="variations_form cart" data-product_variations="${variations}">
<label for="pa_colors">Colors</label>
<select name="attribute_pa_colors"><option value="">Choose</option><option value="black">Black</option><option value="white">White</option></select>
</form>
<div class="product_meta"><span class="posted_in">Category: <a href="/c/earbuds">Earbuds</a></span></div>
<p>Touch controls, long battery life and clear calls for everyday listening.</p>
</main></body></html>`;

describe("readProduct", () => {
  it("reads each WooCommerce variation with its own stock and price", () => {
    const product = readProduct(wooProduct);
    expect(product).toMatchObject({
      name: "A9 Pro AirPods",
      currency: "PKR",
      price: 2000,
      maxPrice: 2500,
      inStock: true,
      categories: ["Earbuds"],
    });
    expect(product?.variants).toEqual([
      { label: "Colors: Black", price: 2500, regularPrice: 4000, inStock: true, sku: "A9 (Black)" },
      { label: "Colors: White", price: 2000, regularPrice: 3500, inStock: false, sku: "A9 (White)" },
    ]);
    const text = productFactsText(product!);
    expect(text).toContain("A9 Pro AirPods, Colors: White: out of stock, PKR 2,000");
    expect(text).toContain("Category: Earbuds");
  });

  it("reads Shopify variants, whose prices are in cents", () => {
    const html = `<html><head><script src="https://cdn.shopify.com/s/files/theme.js"></script>
<meta property="og:type" content="product"><meta property="og:title" content="Linen Shirt">
<script type="application/json" id="ProductJson-1">{"title":"Linen Shirt","type":"Shirts","variants":[{"title":"S / Blue","price":450000,"compare_at_price":null,"available":true,"sku":"LS-S"},{"title":"M / Blue","price":450000,"available":false,"sku":"LS-M"}]}</script>
</head><body><h1 class="product__title">Linen Shirt</h1></body></html>`;
    const product = readProduct(html);
    expect(product?.categories).toEqual(["Shirts"]);
    expect(product?.variants.map((variant) => [variant.label, variant.price, variant.inStock])).toEqual([
      ["S / Blue", 4500, true],
      ["M / Blue", 4500, false],
    ]);
  });

  it("does not take a category page's product list for one product", () => {
    const html = `<html><head><script type="application/ld+json">[{"@type":"Product","name":"One","offers":{"price":"10"}},{"@type":"Product","name":"Two","offers":{"price":"20"}}]</script></head><body><h1>Earbuds</h1></body></html>`;
    expect(readProduct(html)).toBeNull();
  });
});

describe("contact details", () => {
  it("finds numbers and addresses kept only in links", () => {
    const details = contactDetails([
      { href: "tel:+923036649400", text: "+92 3036649400" },
      { href: "tel:+92-303-6649400", text: "Call" },
      { href: "mailto:support@shop.pk?subject=Hi", text: "Email" },
      { href: "https://wa.me/923217354558", text: "" },
      { href: "https://api.whatsapp.com/send?phone=923217354558", text: "Chat" },
    ]);
    expect(details).toEqual({
      phones: ["+92 3036649400"],
      emails: ["support@shop.pk"],
      whatsapp: ["+923217354558"],
    });
    expect(contactFactsText(details, "Call us on 0303 6649400")).toBe(
      "Contact details: Email: support@shop.pk | WhatsApp: +923217354558",
    );
  });

  it("puts a contact card's linked number back into the page text", () => {
    const html = `<html><body><main><h1>Contact Us</h1>
<p>Send us a message and we will get back to you within a day, every day of the week.</p>
<div class="card"><h3>Phone</h3><p><a href="tel:+923036649400">+92 3036649400</a></p></div>
<div class="card"><h3>Email</h3><p><a href="mailto:support@shop.pk">support@shop.pk</a></p></div>
<div class="card"><h3>Address</h3><p>Mumtazabad, Multan.</p></div>
</main><footer><a href="https://wa.me/923000000000">WhatsApp</a></footer></body></html>`;
    const page = extractPage(html, new URL("https://shop.pk/contact/"));
    expect(page.text).toContain("+92 3036649400");
    expect(page.text).toContain("support@shop.pk");
    // The footer belongs to every page; only the home page reports it.
    expect(page.contacts?.whatsapp ?? []).toEqual([]);
    const home = extractPage(html, new URL("https://shop.pk/"));
    expect(home.contacts?.whatsapp).toEqual(["+923000000000"]);
  });
});

describe("detectPlatform", () => {
  it("names the shop software from what the page loads", () => {
    expect(detectPlatform(wooProduct)).toBe("WooCommerce");
    expect(detectPlatform('<script src="https://cdn.shopify.com/x.js"></script>')).toBe("Shopify");
    expect(detectPlatform('<link href="/wp-content/themes/x/style.css">')).toBe("WordPress");
    expect(detectPlatform("<html><body>Hi</body></html>")).toBeNull();
  });
});
