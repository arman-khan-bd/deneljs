const ALLOWED_RICH_TAGS = new Set([
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "del",
  "code",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "hr",
  "a",
  "img",
]);

const DROP_TAG_AND_CONTENT = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
  "template",
  "form",
  "input",
  "textarea",
  "select",
  "button",
]);

function isSafeRichUrl(rawUrl: string, allowMailto: boolean): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith("//")) {
    return false;
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return true;
    }
    if (allowMailto && parsed.protocol === "mailto:") {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Sanitize rich-text HTML (e.g. from Tiptap) with a strict tag and attribute allowlist.
 * Preserves safe formatting, links, headings, lists, code blocks, and images while stripping scripts/handlers.
 */
export function sanitizeRichHtml(input: string): string {
  if (!input) {
    return "";
  }

  const rewriter = new HTMLRewriter()
    .onDocument({
      comments(comment) {
        comment.remove();
      },
    })
    .on("*", {
      element(el) {
        const tag = el.tagName.toLowerCase();
        if (DROP_TAG_AND_CONTENT.has(tag)) {
          el.remove();
          return;
        }

        if (!ALLOWED_RICH_TAGS.has(tag)) {
          el.removeAndKeepContent();
          return;
        }

        const rawAttrs = Array.from(el.attributes);
        const origAttrs = new Map<string, string>();
        for (const [key, value] of rawAttrs) {
          origAttrs.set(key.toLowerCase(), value);
          el.removeAttribute(key);
        }

        if (tag === "a") {
          const href = origAttrs.get("href");
          if (href && isSafeRichUrl(href, true)) {
            el.setAttribute("href", href.trim());
            if (origAttrs.get("target") === "_blank") {
              el.setAttribute("target", "_blank");
              el.setAttribute("rel", "noopener noreferrer");
            }
          }
        } else if (tag === "img") {
          const src = origAttrs.get("src");
          if (!src || !isSafeRichUrl(src, false)) {
            el.remove();
            return;
          }
          el.setAttribute("src", src.trim());
          const alt = origAttrs.get("alt");
          if (alt !== undefined) {
            el.setAttribute("alt", alt);
          }
          const title = origAttrs.get("title");
          if (title !== undefined) {
            el.setAttribute("title", title);
          }
        } else if (tag === "code" || tag === "pre") {
          const cls = origAttrs.get("class");
          if (cls) {
            const safeTokens = cls
              .split(/\s+/)
              .filter((token) => /^language-[a-zA-Z0-9_-]+$/.test(token));
            if (safeTokens.length > 0) {
              el.setAttribute("class", safeTokens.join(" "));
            }
          }
        }
      },
    });

  return rewriter.transform(input).trim();
}
