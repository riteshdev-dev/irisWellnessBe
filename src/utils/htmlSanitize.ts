const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "u", "ul", "ol", "li", "h2", "h3", "h4",
  "blockquote", "a", "span",
]);

const ALLOWED_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "title", "rel", "target"]),
};

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&");
}

function sanitizeAttribute(tag: string, name: string, rawValue: string): string | null {
  const allowed = ALLOWED_ATTRS[tag];
  if (!allowed?.has(name)) {
    return null;
  }
  const value = decodeEntities(rawValue).trim();
  if (name === "href") {
    const lower = value.toLowerCase();
    if (lower.startsWith("javascript:") || lower.startsWith("data:") || lower.startsWith("vbscript:")) {
      return null;
    }
    if (!(lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("mailto:") || lower.startsWith("/"))) {
      return null;
    }
  }
  if (name === "target" && value !== "_blank") {
    return null;
  }
  return value.replace(/"/g, "&quot;");
}

export function sanitizeHtml(input: string): string {
  if (!input) {
    return "";
  }
  const stripped = input
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  return stripped.replace(/<\/?([a-z0-9]+)([^>]*)\/?>/gi, (full, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    const isClose = full.startsWith("</");
    if (!ALLOWED_TAGS.has(tag)) {
      return "";
    }
    if (isClose) {
      return `</${tag}>`;
    }
    if (tag === "br") {
      return "<br />";
    }
    let attrs = "";
    const attrPattern = /([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let match: RegExpExecArray | null;
    while ((match = attrPattern.exec(rawAttrs))) {
      const name = match[1].toLowerCase();
      if (name.startsWith("on")) {
        continue;
      }
      const value = match[3] ?? match[4] ?? match[5] ?? "";
      const safe = sanitizeAttribute(tag, name, value);
      if (safe !== null) {
        attrs += ` ${name}="${safe}"`;
      }
    }
    if (tag === "a") {
      attrs += ' rel="noopener noreferrer"';
    }
    return `<${tag}${attrs}>`;
  });
}

export function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
