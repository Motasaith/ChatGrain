import type { MetadataRoute } from "next";
import { company } from "@/lib/site/company";
import { docs } from "@/lib/site/docs";
import { legalPages } from "@/lib/site/legal";
import { competitors } from "@/lib/site/compare";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = company.url.replace(/\/+$/, "");
  const pages: Array<[string, number]> = [
    ["/", 1],
    ["/pricing", 0.9],
    ["/features", 0.8],
    ["/use-cases", 0.7],
    ["/docs", 0.8],
    ["/alternatives", 0.7],
    ["/about", 0.5],
    ["/contact", 0.5],
    ["/security", 0.5],
    ...docs.map((doc): [string, number] => [`/docs/${doc.slug}`, 0.6]),
    ...competitors.map((c): [string, number] => [`/alternatives/${c.slug}`, 0.6]),
    ...legalPages.map((page): [string, number] => [`/${page.slug}`, 0.3]),
  ];
  return pages.map(([path, priority]) => ({
    url: `${base}${path === "/" ? "" : path}`,
    changeFrequency: "weekly",
    priority,
  }));
}
