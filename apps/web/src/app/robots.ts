import type { MetadataRoute } from "next";
import { company } from "@/lib/site/company";

export default function robots(): MetadataRoute.Robots {
  const base = company.url.replace(/\/+$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // Account areas and the widget frame are not pages for search results.
        disallow: ["/dashboard", "/api/", "/widget/", "/sign-in", "/sign-up", "/sso-callback"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
