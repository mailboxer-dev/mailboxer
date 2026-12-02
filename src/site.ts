import type { DocumentSlug } from "./auth-ui";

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

export function sitemapXml(origin: string, slugs: readonly DocumentSlug[]): string {
  const urls = ["/", ...slugs.map((slug) => `/${slug}`)]
    .map((path) => `  <url><loc>${escapeXml(new URL(path, origin).toString())}</loc></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
