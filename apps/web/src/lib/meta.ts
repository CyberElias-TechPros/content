import { useEffect } from "react";

/**
 * Per-page document metadata.
 *
 * A single-page app has one static `<title>` unless something sets it, which shows up in the browser tab, in
 * history, in bookmarks and in every link preview. Search engines and chat clients read the initial HTML, so this
 * is not a substitute for server-side rendering of public pages — it is the honest minimum while the app is a
 * client-rendered SPA, and it fixes the case that matters most: the title you see after navigating.
 *
 * Open Graph tags are written here too, because link previews are how a community grows: someone shares
 * `createSphere/post/abc` in a group and the preview has to say something true about that post.
 */

const SITE_NAME = "CreateSphere";
const DEFAULT_DESCRIPTION =
  "Learn, create, connect and play with people who care about the same things.";

/** Ignores content that is missing, empty, or obviously not ready to be shared. */
function clean(value?: string | null): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length < 2) return null;
  return trimmed.length > 200 ? `${trimmed.slice(0, 197)}…` : trimmed;
}

function setMeta(selector: string, attr: "name" | "property", key: string, content: string) {
  let tag = document.head.querySelector<HTMLMetaElement>(selector);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attr, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", content);
}

export function usePageMeta(title?: string | null, description?: string | null) {
  const safeTitle = clean(title);
  const safeDescription = clean(description) ?? DEFAULT_DESCRIPTION;
  const fullTitle = safeTitle ? `${safeTitle} · ${SITE_NAME}` : SITE_NAME;

  useEffect(() => {
    document.title = fullTitle;
    setMeta('meta[name="description"]', "name", "description", safeDescription);
    setMeta('meta[property="og:title"]', "property", "og:title", fullTitle);
    setMeta('meta[property="og:description"]', "property", "og:description", safeDescription);
    setMeta('meta[property="og:type"]', "property", "og:type", "website");
    setMeta('meta[name="twitter:card"]', "name", "twitter:card", "summary_large_image");
    setMeta('meta[name="twitter:title"]', "name", "twitter:title", fullTitle);
    setMeta('meta[name="twitter:description"]', "name", "twitter:description", safeDescription);
  }, [fullTitle, safeDescription]);
}
