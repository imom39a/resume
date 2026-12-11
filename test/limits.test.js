// Tests for fitting a conversation into what the chat endpoint accepts.
import test from "node:test";
import assert from "node:assert/strict";
import { fitHistory, MAX_MESSAGES, MAX_CHARS, MAX_TOTAL } from "../public/limits.js";

const u = (content) => ({ role: "user", content });
const a = (content) => ({ role: "assistant", content });
const total = (ms) => ms.reduce((n, m) => n + m.content.length, 0);

test("a short conversation is sent whole", () => {
  const ms = [u("hi"), a("hello"), u("more?")];
  assert.deepEqual(fitHistory(ms), ms);
});

test("a long conversation drops its oldest turns instead of failing", () => {
  // The case that killed the chat: a pasted job post, a few long answers, then a question.
  const ms = [u("j".repeat(5700)), a("v".repeat(3060)), u("Explain point one."), a("d".repeat(4160)), u("Explain point two."), a("d".repeat(4160)), u("And what about Kafka?")];
  assert.ok(total(ms) > MAX_TOTAL);
  const out = fitHistory(ms);
  assert.ok(total(out) <= MAX_TOTAL);
  assert.deepEqual(out.at(-1), ms.at(-1));
  assert.deepEqual(out, ms.slice(-out.length), "keeps the newest turns, in order");
  assert.ok(out.length >= 3, "keeps as much recent context as fits");
});

test("never more than the allowed number of messages", () => {
  const ms = Array.from({ length: 40 }, (_, i) => (i % 2 ? a(`a${i}`) : u(`q${i}`))).concat(u("last"));
  const out = fitHistory(ms);
  assert.ok(out.length <= MAX_MESSAGES);
  assert.equal(out.at(-1).content, "last");
});

test("always starts with a visitor turn", () => {
  const ms = Array.from({ length: 13 }, (_, i) => (i % 2 ? a(`a${i}`) : u(`q${i}`)));
  const out = fitHistory(ms);
  assert.equal(out[0].role, "user");
  assert.equal(out.at(-1).role, "user");
});

test("an over-long message is cut to the per-message limit", () => {
  const out = fitHistory([u("x".repeat(MAX_CHARS + 500))]);
  assert.equal(out[0].content.length, MAX_CHARS);
});

test("the newest question is always sent, even when nothing else fits", () => {
  const ms = [u("x".repeat(MAX_CHARS)), a("y".repeat(MAX_CHARS)), u("z".repeat(MAX_CHARS)), a("w".repeat(MAX_CHARS)), u("q".repeat(MAX_CHARS))];
  const out = fitHistory(ms);
  assert.equal(out.at(-1).content, "q".repeat(MAX_CHARS));
  assert.ok(total(out) <= MAX_TOTAL);
  assert.equal(out[0].role, "user");
});

test("the input is not modified", () => {
  const ms = [u("x".repeat(MAX_CHARS + 1)), a("ok"), u("q")];
  const copy = structuredClone(ms);
  fitHistory(ms);
  assert.deepEqual(ms, copy);
});

// ---- pinning: the job post or problem a conversation is about is never trimmed away ----
const pin = (content) => ({ role: "user", content, pinned: true });
const long = (n, ch = "d") => ch.repeat(n);

test("a pinned message survives trimming, followed by the newest turns", () => {
  const post = pin(long(5700, "j"));
  const ms = [post, a(long(3000)), u("one"), a(long(4000)), u("two"), a(long(4000)), u("three"), a(long(4000)), u("And Kafka?")];
  const out = fitHistory(ms);
  assert.equal(out[0].content, post.content);
  assert.equal(out.at(-1).content, "And Kafka?");
  assert.ok(total(out) <= MAX_TOTAL);
  assert.ok(out.length <= MAX_MESSAGES);
  assert.ok(out.length > 3, "still carries recent turns");
});

test("where turns were left out, a short note marks the gap and roles still alternate", () => {
  const ms = [pin(long(5700, "j")), a(long(3000)), u("one"), a(long(4000)), u("two"), a(long(4000)), u("three"), a(long(4000)), u("last")];
  const out = fitHistory(ms);
  assert.equal(out[1].role, "assistant");
  assert.match(out[1].content, /left out/);
  for (let i = 1; i < out.length; i++) assert.notEqual(out[i].role, out[i - 1].role, `roles repeat at ${i}`);
  assert.equal(out[0].role, "user");
});

test("the pinned flag itself is never sent", () => {
  const out = fitHistory([pin("post"), a("verdict"), u("more?")]);
  assert.deepEqual(out, [u("post"), a("verdict"), u("more?")]);
});

test("a conversation that fits is sent whole, pinned or not, with no gap note", () => {
  const ms = [u("hi"), a("hello"), pin(long(3000, "j")), a("verdict"), u("more?")];
  const out = fitHistory(ms);
  assert.equal(out.length, 5);
  assert.ok(out.every((m) => !/left out/.test(m.content)));
});

test("the newest pinned message wins over an older one", () => {
  const ms = [pin(long(5000, "x")), a(long(3000)), pin(long(5000, "y")), a(long(4000)), u("one"), a(long(4000)), u("two"), a(long(4000)), u("last")];
  const out = fitHistory(ms);
  assert.equal(out[0].content, long(5000, "y"));
  assert.ok(!out.some((m) => m.content.startsWith("x")));
});

test("a pinned newest message needs no special handling", () => {
  const ms = [u("hi"), a("hello"), pin(long(5700, "j"))];
  assert.deepEqual(fitHistory(ms), [u("hi"), a("hello"), u(long(5700, "j"))]);
});

test("even with a full-size pin and full-size newest question, the limits hold", () => {
  const ms = [pin(long(MAX_CHARS, "j")), a(long(MAX_CHARS)), u(long(MAX_CHARS)), a(long(MAX_CHARS)), u(long(MAX_CHARS, "q"))];
  const out = fitHistory(ms);
  assert.equal(out[0].content[0], "j");
  assert.equal(out.at(-1).content[0], "q");
  assert.ok(total(out) <= MAX_TOTAL);
});

test("what the page sends passes through the Worker's own trim unchanged", () => {
  const ms = [pin(long(5700, "j")), a(long(3000)), u("one"), a(long(4000)), u("two"), a(long(4000)), u("three"), a(long(4000)), u("last")];
  const sent = fitHistory(ms);
  assert.deepEqual(fitHistory(sent), sent);
});
