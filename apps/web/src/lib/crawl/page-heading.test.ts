import { describe, expect, it } from "vitest";
import { withPageHeading } from "./extract";

describe("withPageHeading", () => {
  it("names pages that share one site-wide title", () => {
    expect(
      withPageHeading("Toolhive, 44+ Free Online Creative Tools", "Image Compressor"),
    ).toBe("Image Compressor | Toolhive, 44+ Free Online Creative Tools");
  });

  it("leaves a title that already names the page", () => {
    const title = "JBL M3 Mini Wireless Bluetooth Speaker Price in Pakistan | Gionee.pk";
    expect(withPageHeading(title, "JBL M3 Mini Wireless Bluetooth Speaker")).toBe(title);
  });

  it("ignores empty, generic and very long headings", () => {
    expect(withPageHeading("About us", "")).toBe("About us");
    expect(withPageHeading("About us", "Loading Toolhive")).toBe("About us");
    expect(withPageHeading("About us", "x".repeat(200))).toBe("About us");
  });
});
