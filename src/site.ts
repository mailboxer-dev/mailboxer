import type { DocumentSlug } from "./auth-ui";
import { GUIDE_PATHS, guideAlternate } from "./guides";

/** Public pages, in the order they appear in the sitemap. */
export const DOCUMENT_SLUGS: readonly DocumentSlug[] = ["docs", "privacy", "terms", "support", "legal"];

export function robotsText(origin: string): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /authorize",
    "Disallow: /oauth/",
    "Disallow: /mcp",
    "",
    `Sitemap: ${new URL("/sitemap.xml", origin).toString()}`,
    "",
  ].join("\n");
}

function escapeXml(value: string): string {
  return value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
}

/** Home, documents, then provider guides, with hreflang links between translated guides. */
export function sitemapXml(origin: string, slugs: readonly DocumentSlug[]): string {
  const loc = (path: string) => escapeXml(new URL(path, origin).toString());
  const urls = ["/", ...slugs.map((slug) => `/${slug}`), ...GUIDE_PATHS]
    .map((path) => {
      const alternate = guideAlternate(path);
      if (!alternate) return `  <url><loc>${loc(path)}</loc></url>`;
      const lang = alternate.lang === "en" ? "fr" : "en";
      return [
        `  <url><loc>${loc(path)}</loc>`,
        `    <xhtml:link rel="alternate" hreflang="${lang}" href="${loc(path)}"/>`,
        `    <xhtml:link rel="alternate" hreflang="${alternate.lang}" href="${loc(alternate.path)}"/>`,
        "  </url>",
      ].join("\n");
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`;
}
