// Tests for the Visual spec. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ASK, VISUAL_TYPES, describeVisuals, readVisual } from "../public/visuals.js";
import { parseAnswer } from "../public/answer.js";

// The last day of 2026: years up to 2027 are allowed, and "today" is 2027.0.
const NOW = 2027;
const TODAY = new Date(2026, 11, 31);
const read = (json) => readVisual(json, TODAY);
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
// The example JSON on each prompt line.
const examples = describeVisuals().split("\n").map((line) => JSON.parse(line.slice(2, line.indexOf("} ") + 1)));

test("the prompt shows one example per visual type, and the page can read each one", () => {
  assert.deepEqual(examples.map((e) => e.type), VISUAL_TYPES);
  for (const e of examples) {
    const got = read(e);
    assert.ok(got, e.type);
    const list = e.groups ? "groups" : "items";
    assert.equal(got[list].length, e[list].length, e.type);
    // Every field the prompt teaches is a field the page keeps.
    for (const name of Object.keys(e[list][0])) assert.ok(name in got[list][0], `${e.type}.${name}`);
  }
});

test("what Wingman is asked for always fits what the page accepts", () => {
  const item = { title: "t", text: "x".repeat(ASK.textChars), when: "2020", tag: "a", proof: "p", status: "match" };
  for (const type of ["timeline", "cards", "steps", "checklist"]) {
    const got = read({ type, items: Array(ASK.items).fill(item) });
    assert.equal(got.items.length, ASK.items, type);
    assert.equal(got.items[0].text.length, ASK.textChars, type);
  }
});

test("unknown types and non-objects are dropped", () => {
  for (const bad of [null, 7, "steps", [1, 2], {}, { type: "iframe", src: "x" }, { type: "constructor", items: [{}] }, { type: "steps" }, { type: "steps", items: "no" }]) {
    assert.equal(read(bad), null, JSON.stringify(bad));
  }
});

test("only known fields survive, as capped plain strings", () => {
  const got = read({
    type: "cards",
    title: "T".repeat(500),
    onclick: "alert(1)",
    items: [{ title: "<b>bold</b>", text: "y".repeat(999), html: "<script>", tag: { nested: true } }, "not an object", null],
  });
  assert.deepEqual(Object.keys(got), ["type", "title", "items"]);
  assert.equal(got.title.length, 80);
  assert.equal(got.items.length, 1);
  assert.deepEqual(Object.keys(got.items[0]), ["tag", "title", "text"]);
  assert.equal(got.items[0].title, "<b>bold</b>"); // kept as text; the page only ever makes text nodes
  assert.equal(got.items[0].text.length, 240);
  assert.equal(got.items[0].tag, "");
});

test("lists are capped: 8 items, 4 stats, 10 bars, 6 groups of 12 tags", () => {
  const many = (n, item) => Array(n).fill(item);
  assert.equal(read({ type: "steps", items: many(30, { title: "a" }) }).items.length, 8);
  assert.equal(read({ type: "stats", items: many(30, { value: "1", label: "a" }) }).items.length, 4);
  assert.equal(read({ type: "spans", items: many(30, { label: "a", from: 2020 }) }).items.length, 10);
  const tags = read({ type: "tags", groups: many(30, { label: "g", items: many(30, "tool") }) });
  assert.equal(tags.groups.length, 6);
  assert.equal(tags.groups[0].items.length, 12);
});

test("a checklist status outside the three allowed becomes 'partial'", () => {
  const got = read({ type: "checklist", items: [{ status: "match", title: "a" }, { status: "gap", title: "b" }, { status: "javascript:x", title: "c" }, { title: "d" }] });
  assert.deepEqual(got.items.map((i) => i.status), ["match", "gap", "partial", "partial"]);
});

test("tag groups keep only short strings and drop empty groups", () => {
  const got = read({ type: "tags", groups: [{ label: "A", items: ["Java", 17, { x: 1 }, "", "k".repeat(99)] }, { label: "Empty", items: [] }, { label: "Bad", items: "Java" }] });
  assert.equal(got.groups.length, 1);
  assert.deepEqual(got.groups[0].items, ["Java", "17", "k".repeat(40)]);
});

test("career bars need a believable start year and always have some width", () => {
  const got = read({ type: "spans", items: [
    { label: "Closed", from: 2014, to: 2017 },
    { label: "Open", from: 2025 },
    { label: "Same year", from: 2020, to: 2020 },
    { label: "No start", to: 2020 },
    { label: "Year 3000", from: 3000 },
    { label: "Text years", from: "2019", to: "soon" },
  ] });
  assert.deepEqual(got.items.map((i) => [i.label, i.from, i.to, i.open]), [
    ["Closed", 2014, 2017, false],
    ["Open", 2025, NOW, true],
    ["Same year", 2020, 2021, false],
    ["Text years", 2019, NOW, true],
  ]);
});

test("a bar that is still going ends today, not at the end of next year", () => {
  const june = new Date(2026, 5, 15);
  const [old, fresh] = readVisual({ type: "spans", items: [{ label: "Since 2022", from: 2022 }, { label: "Just started", from: 2026 }] }, june).items;
  assert.equal(old.to, 2026.5);
  assert.equal(fresh.to, 2026.5);
  assert.ok(readVisual({ type: "spans", items: [{ label: "This month", from: 2026 }] }, new Date(2026, 0, 3)).items[0].to > 2026.2);
});

test("an item with nothing in its main field is dropped, so no blank card is drawn", () => {
  assert.equal(read({ type: "steps", items: [{}] }), null);
  assert.equal(read({ type: "stats", items: [{ label: "no number" }] }), null);
  assert.equal(read({ type: "spans", items: [{ from: 2020 }] }), null);
  assert.deepEqual(read({ type: "cards", items: [{ text: "untitled" }, { title: "Real" }] }).items.map((i) => i.title), ["Real"]);
});

test("a visual with nothing drawable is dropped, so it is not kept in history either", () => {
  assert.equal(read({ type: "spans", items: [{ label: "No start" }] }), null);
  const r = parseAnswer('Intro.\n```viz\n{"type":"spans","items":[{"label":"No start"}]}\n```\nEnd.', { done: true, read });
  assert.deepEqual(r.segments.map((s) => s.type), ["text", "text"]);
  assert.ok(!r.clean.includes("```"));
});

test("visuals from real answers read cleanly", () => {
  for (const name of ["deploy-steps.txt", "tools-by-employer.txt"]) {
    const visuals = parseAnswer(fixture(name), { done: true, read }).segments.filter((s) => s.type === "viz");
    assert.ok(visuals.length > 0, name);
    for (const v of visuals) assert.ok((v.data.items || v.data.groups).length > 0, name);
  }
});
