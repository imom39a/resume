// Small, safe markdown: paragraphs, "- " bullets, **bold** and links.
// Text in, plain data out; the page draws it with text nodes only, so model
// output can never inject HTML. No DOM here, so it runs under `npm test`.
//
//   readMarkdown(text, { allowLink }) -> blocks
//
//   blocks     [{ type: "p", parts } | { type: "ul", items: [parts, ...] }]
//   parts      [{ text } | { bold } | { link, href }]
//   allowLink  (url) => true for a URL the page is willing to link to. Any
//              other [label](url) is shown as its label, as plain text.
//              Only https:// URLs are ever considered. Default: none.

const BOLD = /(\*\*[^*]+\*\*)/;
const LINK = /(\[[^\]]+\]\(https:\/\/[^\s)]+\))/;
const LINK_PARTS = /^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/;

function inline(text, allowLink) {
  const parts = [];
  for (const piece of text.split(BOLD)) {
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) {
      parts.push({ bold: piece.slice(2, -2) });
      continue;
    }
    for (const bit of piece.split(LINK)) {
      const m = bit.match(LINK_PARTS);
      if (m && allowLink(m[2])) parts.push({ link: m[1], href: m[2] });
      else if (m) parts.push({ text: m[1] });
      else if (bit) parts.push({ text: bit });
    }
  }
  return parts;
}

export function readMarkdown(text, { allowLink = () => false } = {}) {
  const blocks = [];
  let list = null;
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    // A blank line ends a list. A code-fence line is never shown.
    if (!line || line.startsWith("```")) { list = null; continue; }
    const bullet = line.match(/^[-*•]\s+(.*)/);
    if (bullet) {
      if (!list) blocks.push((list = { type: "ul", items: [] }));
      list.items.push(inline(bullet[1], allowLink));
    } else {
      list = null;
      blocks.push({ type: "p", parts: inline(line.replace(/^#+\s*/, ""), allowLink) });
    }
  }
  return blocks;
}

// allowLink for a fixed set of sites: true for a URL on the same host as one
// of `urls`.
export function sameHostAs(urls) {
  const hosts = new Set(urls.map((u) => new URL(u).host));
  return (url) => {
    try { return hosts.has(new URL(url).host); } catch { return false; }
  };
}
