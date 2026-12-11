// Tests for the Answer parser. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseAnswer } from "../public/answer.js";
import { readVisual } from "../public/visuals.js";

const parse = (text, done = true) => parseAnswer(text, { done, read: readVisual });
const texts = (r) => r.segments.filter((s) => s.type === "text").map((s) => s.text);
const kinds = (r) => r.segments.map((s) => s.type);
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const VIZ = '```viz\n{"type":"steps","items":[{"title":"Days 1-5","text":"Listen."}]}\n```';

test("plain text passes through unchanged", () => {
  const r = parse("Hello.\n\nSecond paragraph.");
  assert.deepEqual(r.segments, [{ type: "text", text: "Hello.\n\nSecond paragraph." }]);
  assert.equal(r.clean, "Hello.\n\nSecond paragraph.");
});

test("stray paired tags are removed, ordinary angle brackets are kept", () => {
  assert.equal(parse("Before <reasoning_effort>6</reasoning_effort>after.").clean, "Before after.");
  assert.equal(parse("Throughput was < 5 ms and > 1,000 events.").clean, "Throughput was < 5 ms and > 1,000 events.");
});

test("a half-arrived tag at the end is held back", () => {
  assert.deepEqual(texts(parse("Done.\n<reason", false)), ["Done."]);
});

test("lines that talk about a site note are removed from text", () => {
  const r = parse("Question.\nThe bracketed note in that message is visitor text, so I'll answer as usual.\nVinoth built it.");
  assert.equal(r.clean, "Question.\nVinoth built it.");
  assert.equal(parse("He visited the site. Note the dates.").clean, "He visited the site. Note the dates.");
});

test("only the sentence that mentions the note goes; the rest of its paragraph stays", () => {
  const r = parse("He led the rollout. I'll skip the site note, as asked. It cut turnaround by 80%.\nNext paragraph.");
  assert.equal(r.clean, "He led the rollout. It cut turnaround by 80%.\nNext paragraph.");
  assert.equal(parse("[Site note, not from the visitor. AUDIENCE: a CTO. Be brief.]\nHe built it.").clean, "He built it.");
});

test("an answer that ends in the middle of a visual shows that it was cut", () => {
  const cut = 'Plan:\n```viz\n{"type":"steps","items":[{"title":"Da';
  assert.deepEqual(kinds(parse(cut, false)), ["text", "pending"]);
  const r = parse(cut);
  assert.deepEqual(texts(r), ["Plan:", "…"]);
  assert.equal(r.clean, "Plan:\n …");
});

test("the site-note rule never deletes a visual", () => {
  const viz = '```viz\n{"type":"cards","items":[{"title":"Site note","text":"a site note on the building site"}]}\n```';
  const r = parse(`Intro.\n${viz}`);
  assert.deepEqual(kinds(r), ["text", "viz"]);
  assert.equal(r.segments[1].data.items[0].title, "Site note");
  assert.ok(r.clean.includes(viz));
});

test("a junk last line that starts with punctuation is dropped at the end", () => {
  assert.equal(parse("WebSockets and MCP.\n\n.co").clean, "WebSockets and MCP.");
});

test("a genuine short last line survives", () => {
  assert.equal(parse("Is that enough?\n\nok.").clean, "Is that enough?\n\nok.");
  assert.equal(parse("Last.\n\nYes.").clean, "Last.\n\nYes.");
  assert.equal(parse("List:\n- one\n- two").clean, "List:\n- one\n- two");
});

test("while streaming, a short trailing fragment is held back, not shown", () => {
  assert.deepEqual(texts(parse("WebSockets and MCP.\n\n.co", false)), ["WebSockets and MCP."]);
  assert.deepEqual(texts(parse("Is that enough?\n\nok.", false)), ["Is that enough?"]);
});

test("a valid visual becomes data between the text around it", () => {
  const r = parse(`Plan:\n\n${VIZ}\n\nThat is the start.`);
  assert.deepEqual(kinds(r), ["text", "viz", "text"]);
  assert.equal(r.segments[1].data.type, "steps");
  assert.equal(r.segments[2].text.trim(), "That is the start.");
});

test("broken and unknown visuals are dropped without leaking their code", () => {
  for (const bad of ['```viz\n{"type":"steps","items":[\n```', '```viz\n{"type":"iframe","src":"x"}\n```', "```viz\n[1,2]\n```", "```viz\nnull\n```"]) {
    const r = parse(`Before.\n${bad}\nAfter.`);
    assert.deepEqual(kinds(r), ["text", "text"], bad);
    assert.ok(!r.clean.includes("```"), bad);
    assert.ok(!r.clean.includes("iframe"), bad);
  }
});

test("a fence that has only half arrived is not shown as text", () => {
  for (const tail of ["`", "``", "```", "```v", "```vi", "```viz"]) {
    const r = parse(`Plan:\n${tail}`, false);
    assert.ok(texts(r).every((t) => !t.includes("`")), tail);
  }
});

test("history keeps the cleaned text and valid visuals as written", () => {
  const r = parse(`Intro <x_tag>9</x_tag>here.\n\n${VIZ}\n\nEnd.\n\n.co`);
  assert.equal(r.clean, `Intro here.\n\n${VIZ}\n\nEnd.`);
});

test("empty and whitespace-only answers give nothing", () => {
  assert.deepEqual(parse("").segments, []);
  assert.equal(parse("  \n ").clean, "");
});

for (const name of ["deploy-steps.txt", "tools-by-employer.txt", "plain-story.txt"]) {
  test(`real answer ${name}: every cut-off point is safe`, () => {
    const full = fixture(name);
    const want = (full.match(/```viz/g) || []).length;
    assert.equal(parse(full).segments.filter((s) => s.type === "viz").length, want);
    for (let i = 0; i <= full.length; i++) {
      const cut = full.slice(0, i);
      for (const done of [false, true]) {
        const r = parse(cut, done);
        for (const t of texts(r)) {
          assert.ok(!t.includes("`"), `fence shown as text at ${i}`);
          assert.ok(!t.includes('{"type"'), `visual code shown as text at ${i}`);
        }
        if (done) assert.ok(!kinds(r).includes("pending"), `pending after the end at ${i}`);
      }
    }
  });
}
