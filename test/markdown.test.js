// Tests for the markdown reader. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readMarkdown, sameHostAs } from "../public/markdown.js";

const allowLink = sameHostAs(["https://www.linkedin.com/in/someone", "https://github.com/someone"]);
const read = (text) => readMarkdown(text, { allowLink });

test("paragraphs, bullets and bold become plain data", () => {
  assert.deepEqual(read("He **shipped** it.\n\n- one\n- **two**\n\nDone."), [
    { type: "p", parts: [{ text: "He " }, { bold: "shipped" }, { text: " it." }] },
    { type: "ul", items: [[{ text: "one" }], [{ bold: "two" }]] },
    { type: "p", parts: [{ text: "Done." }] },
  ]);
});

test("a blank line or a paragraph ends a list", () => {
  assert.deepEqual(read("- a\n\n- b\ntext\n* c").map((b) => b.type), ["ul", "ul", "p", "ul"]);
});

test("heading marks are dropped and the words kept", () => {
  assert.deepEqual(read("## His work"), [{ type: "p", parts: [{ text: "His work" }] }]);
});

test("a link to a site in the profile becomes a link", () => {
  assert.deepEqual(read("See [his LinkedIn](https://www.linkedin.com/in/someone/details).")[0].parts, [
    { text: "See " },
    { link: "his LinkedIn", href: "https://www.linkedin.com/in/someone/details" },
    { text: "." },
  ]);
});

test("a link to any other site is shown as its label only", () => {
  const urls = [
    "https://evil.example/login",
    "https://www.linkedin.com.evil.example/in/someone",
    "https://github.com@evil.example/",
  ];
  for (const url of urls) assert.deepEqual(read(`[his LinkedIn](${url})`)[0].parts, [{ text: "his LinkedIn" }], url);
  assert.deepEqual(readMarkdown("[x](https://github.com/someone)")[0].parts, [{ text: "x" }]); // nothing is allowed by default
});

test("only https links are recognised; anything else stays as typed text", () => {
  for (const raw of ["[x](javascript:alert(1))", "[x](http://github.com/someone)", "[x](data:text/html,hi)"]) {
    const parts = read(raw)[0].parts;
    assert.ok(parts.every((p) => "text" in p), raw);
    assert.equal(parts.map((p) => p.text).join(""), raw);
  }
});

test("HTML in an answer is kept as text, never as markup", () => {
  assert.deepEqual(read('<img src=x onerror="alert(1)">')[0].parts, [{ text: '<img src=x onerror="alert(1)">' }]);
});

test("code-fence lines are not shown", () => {
  assert.deepEqual(read('```json\n{"a":1}\n```').map((b) => b.parts[0].text), ['{"a":1}']);
});
