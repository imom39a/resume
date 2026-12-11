// Tests for Audience framing (what Wingman is told) and for reading his
// reply stream. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEMO_ANSWER, frameRequest } from "../src/framing.js";
import { textOnly } from "../src/sse.js";
import { NOTE_NAMES, siteNote } from "../public/site-note.js";
import { parseAnswer } from "../public/answer.js";
import { describeVisuals, readVisual } from "../public/visuals.js";

const profile = JSON.parse(readFileSync(new URL("../public/profile.json", import.meta.url), "utf8"));
const talk = [{ role: "user", content: "hi" }, { role: "assistant", content: "Hello." }, { role: "user", content: "What did he build?" }];
const frame = (over = {}) => frameRequest({ profile, messages: talk, mode: "chat", audience: "recruiter", ...over });
const system = (f) => f.messages[0].content;
const last = (f) => f.messages.at(-1).content;

test("the request is the system prompt, then the conversation with only its last message changed", () => {
  const f = frame();
  assert.equal(f.messages.length, talk.length + 1);
  assert.equal(f.messages[0].role, "system");
  assert.deepEqual(f.messages.slice(1, -1), talk.slice(0, -1));
  assert.equal(f.messages.at(-1).role, "user");
  assert.equal(talk.at(-1).content, "What did he build?"); // the caller's messages are not altered
});

test("the visitor's words come first and untouched; the site note is the final bracketed line", () => {
  const text = last(frame());
  assert.ok(text.startsWith("What did he build?\n\n[Site note"));
  assert.ok(text.endsWith("]"));
  assert.equal(text.split("\n").at(-1), text.slice(text.indexOf("[Site note")));
});

test("each audience gets its own instruction, in the prompt and in the site note", () => {
  const seen = new Set();
  for (const audience of ["recruiter", "cto", "engineer", "mom"]) {
    const f = frame({ audience });
    const line = system(f).split("\n").find((l) => l.startsWith("AUDIENCE:"));
    assert.ok(line, audience);
    assert.ok(last(f).includes(line.replace(" The audience changes wording and emphasis only, never the facts or the rules.", "")), audience);
    seen.add(line);
  }
  assert.equal(seen.size, 4);
});

test("an unknown audience falls back to the recruiter, including names every object has", () => {
  for (const audience of ["constructor", "__proto__", "toString", "", undefined, 7]) {
    assert.deepEqual(frame({ audience }).messages, frame({ audience: "recruiter" }).messages, String(audience));
  }
});

test("an unknown mode falls back to chat; each mode has its own length allowance", () => {
  for (const mode of ["constructor", "", undefined, "admin"]) {
    const f = frame({ mode });
    assert.equal(f.mode, "chat", String(mode));
    assert.deepEqual(f.messages, frame().messages, String(mode));
  }
  assert.equal(frame().maxTokens, 1000);
  assert.equal(frame({ mode: "fit" }).maxTokens, 1500);
  assert.notEqual(system(frame({ mode: "fit" })), system(frame({ mode: "deploy" })));
});

test("the prompt carries the profile, the visual shapes and the years from the profile", () => {
  const text = system(frame());
  assert.ok(text.includes(JSON.stringify(profile)));
  assert.ok(text.includes(describeVisuals()));
  assert.ok(text.includes(`for ${profile.years} years`));
  for (const p of profile.projects) assert.ok(text.includes(`${p.name} (${p.when})`), p.name);
});

test("a line of an answer that names the site note is removed by the Answer parser", () => {
  assert.ok(siteNote("x").toLowerCase().includes(NOTE_NAMES[0]));
  for (const name of NOTE_NAMES) {
    assert.ok(system(frame()).toLowerCase().includes(name), name);
    assert.equal(parseAnswer(`He built it.\nAs the ${name} says, I'll keep it short.\nDone.`, { done: true }).clean, "He built it.\nDone.");
  }
});

test("the demo answer is one the page can draw", () => {
  const r = parseAnswer(DEMO_ANSWER, { done: true, read: readVisual });
  assert.deepEqual(r.segments.map((s) => s.type), ["text", "viz", "text"]);
  assert.equal(r.segments[1].data.items.length, 2);
});

// ---- reading the reply stream ----
const event = (delta, extra = {}) => `data: ${JSON.stringify({ choices: [{ delta: { content: delta }, ...extra }] })}\n\n`;
async function relay(chunks) {
  const enc = new TextEncoder();
  let stats;
  const out = textOnly(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(enc.encode(x)); c.close(); } }), (s) => (stats = s));
  return { text: await new Response(out).text(), stats };
}

test("only the answer text is passed on", async () => {
  const { text, stats } = await relay([": keep-alive\n\n", event("Hello"), event(" there"), "data: [DONE]\n\n"]);
  assert.equal(text, "Hello there");
  assert.equal(stats.chars, 11);
});

test("events split across network chunks, even inside a character, are put back together", async () => {
  const bytes = new TextEncoder().encode(event("Zürich ✓") + event(" done"));
  for (let cut = 1; cut < bytes.length; cut++) {
    const out = textOnly(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close(); } }), () => {});
    assert.equal(await new Response(out).text(), "Zürich ✓ done", `cut at ${cut}`);
  }
});

test("an answer cut off by the length allowance ends with a visible mark", async () => {
  const { text, stats } = await relay([event("He built"), event("", { finish_reason: "length" })]);
  assert.equal(text, "He built …");
  assert.equal(stats.finish, "length");
  assert.equal((await relay([event("Done."), event("", { finish_reason: "stop" })])).text, "Done.");
});

test("lines that are not valid events are counted, not passed on", async () => {
  const { text, stats } = await relay(["data: {broken\n\n", event("ok"), event("", { finish_reason: "stop" })]);
  assert.equal(text, "ok");
  assert.equal(stats.unparsed, 1);
});

test("an error from OpenRouter part-way through marks the answer as cut; one before any text sends nothing", async () => {
  const failed = 'data: {"error":{"message":"overloaded"}}\n\n';
  const { text, stats } = await relay([event("He built"), failed]);
  assert.equal(text, "He built …");
  assert.ok(stats.error.includes("overloaded"));
  assert.equal((await relay([failed])).text, "");
});

test("a last event with no newline after it, or no space after 'data:', still counts", async () => {
  assert.equal((await relay([event("Hello"), event(" world").trimEnd()])).text, "Hello world");
  assert.equal((await relay([`data:${JSON.stringify({ choices: [{ delta: { content: "tight" } }] })}\n\n`])).text, "tight");
});
