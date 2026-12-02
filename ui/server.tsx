/**
 * Server-side rendering for the public pages, imported by the Worker.
 *
 * The landing page is rendered to HTML so search engines and agents can read it
 * without JavaScript, then hydrated by the client bundle. Documents (docs,
 * privacy, terms, support) are plain HTML with no script at all.
 */
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { DocumentPageModel, DocumentSlug, InstanceOperator, LandingPageModel } from "../src/auth-ui";
import { renderUiPage } from "../src/auth-ui";
import { DOCUMENTS, DocumentPage } from "@/documents";
import { LandingPage } from "@/landing";

export { DOCUMENTS };

export function isDocumentSlug(value: string): value is DocumentSlug {
  return Object.hasOwn(DOCUMENTS, value);
}

export function renderLandingHtml(page: LandingPageModel): string {
  return renderUiPage(page, {
    markup: renderToString(<LandingPage page={page} />),
    canonicalUrl: new URL("/", page.origin).toString(),
  });
}

export function documentPageModel(slug: DocumentSlug, origin: string, operator: InstanceOperator): DocumentPageModel {
  return {
    version: 1,
    kind: "document",
    slug,
    ...DOCUMENTS[slug],
    origin,
    mcpUrl: new URL("/mcp", origin).toString(),
    operator,
  };
}

export function renderDocumentHtml(page: DocumentPageModel): string {
  return renderUiPage(page, {
    markup: renderToStaticMarkup(<DocumentPage page={page} />),
    canonicalUrl: new URL(`/${page.slug}`, page.origin).toString(),
  });
}
