import { describe, expect, it } from "vitest";
import { placeholderReason } from "./placeholder";

describe("placeholderReason", () => {
  it("skips the WooCommerce sample refund page", () => {
    expect(
      placeholderReason(
        "This is a sample page. Overview Our refund and returns policy lasts 30 days. If 30 days have passed since your purchase, we can't offer you a full refund or exchange.",
      ),
    ).toMatch(/sample text/);
  });

  it("skips a page that is mostly lorem ipsum", () => {
    const filler =
      "Grursus mal suada faci lisis Lorem ipsum dolarorit more a ametion consectetur elit. Vesti at bulum nec odio aea the dumm ipsumm ipsum that dolocons rsus suada fadolorit to the consectetur elit dummy text ready. ";
    expect(placeholderReason(filler.repeat(5))).toMatch(/placeholder/);
  });

  it("keeps an article about lorem ipsum", () => {
    const article =
      "Lorem ipsum dolor sit amet is the classic placeholder. Lorem ipsum comes from Cicero. Our lorem ipsum generator makes paragraphs of it. ".repeat(4);
    expect(
      placeholderReason(article, "Lorem Ipsum Generator Explained https://toolhive.me/blog/lorem-ipsum-generator-explained"),
    ).toBeNull();
  });

  it("keeps a real page with a stray lorem block", () => {
    const real =
      "We repair phones in Rahim Yar Khan and offer a 6 month warranty on every screen replacement. Visit our shop on Shahi Road from 10am to 9pm, Monday to Saturday. Bring the phone and its box so we can check the IMEI. ".repeat(3);
    expect(placeholderReason(`${real} Lorem ipsum dolor sit amet.`)).toBeNull();
  });

  it("keeps ordinary pages", () => {
    expect(
      placeholderReason("Our refund policy: unused courses can be refunded within 14 days of purchase."),
    ).toBeNull();
  });
});
