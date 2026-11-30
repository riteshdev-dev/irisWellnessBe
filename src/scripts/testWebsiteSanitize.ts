import { sanitizeHtml } from "../utils/htmlSanitize.js";

const dirty = `<p onclick="alert(1)">Hello <script>alert(1)</script><a href="javascript:alert(1)">x</a><a href="https://example.com">ok</a></p>`;
const clean = sanitizeHtml(dirty);
if (clean.includes("script") || clean.includes("onclick") || clean.includes("javascript:")) {
  throw new Error("sanitizeHtml failed to strip unsafe content");
}
if (!clean.includes('href="https://example.com"')) {
  throw new Error("sanitizeHtml dropped a safe link");
}
console.log("sanitizeHtml checks passed.");
