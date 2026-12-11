// Tests for the Conversation, with a fake in place of the network.
// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createConversation, viaFetch } from "../public/conversation.js";
import { GAP_NOTE, MAX_TOTAL } from "../public/limits.js";

// A fake Wingman: answers each request with the next scripted reply, given
// as a string, a list of chunks, or an error to throw.
function fake(...replies) {
  const sent = [];
  async function* post(payload) {
    sent.push(structuredClone(payload));
    const reply = replies.shift() ?? "Fine.";
    if (reply instanceof Error) throw reply;
    for (const chunk of [].concat(reply)) yield chunk;
  }
  return { post, sent };
}
const texts = (segments) => segments.filter((s) => s.type === "text").map((s) => s.text);

test("a question is sent with its mode and audience, and the answer is drawn as it grows", async () => {
  const net = fake(["He built ", "a live ", "flight board."]);
  const talk = createConversation({ post: net.post });
  const drawn = [];
  const r = await talk.send("What did he build?", { mode: "chat", audience: "cto" }, (segments) => drawn.push(texts(segments).join("|")));
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(net.sent, [{ messages: [{ role: "user", content: "What did he build?" }], mode: "chat", audience: "cto" }]);
  assert.equal(drawn.at(-1), "He built a live flight board.");
  assert.ok(drawn.length >= 3);
});

test("each answer is remembered and sent along with the next question", async () => {
  const net = fake("First answer.", "Second answer.");
  const talk = createConversation({ post: net.post });
  await talk.send("One?");
  await talk.send("Two?");
  assert.deepEqual(net.sent[1].messages, [
    { role: "user", content: "One?" },
    { role: "assistant", content: "First answer." },
    { role: "user", content: "Two?" },
  ]);
});

test("what is remembered is the cleaned answer, with slips removed and visuals kept", async () => {
  const viz = '```viz\n{"type":"steps","items":[{"title":"Days 1-5","text":"Listen."}]}\n```';
  const net = fake(`The bracketed note says recruiter.\nHe ships. <x_tag>9</x_tag>\n\n${viz}\n\nDone.\n\n.co`);
  const talk = createConversation({ post: net.post });
  let last;
  await talk.send("Plan?", {}, (segments) => (last = segments));
  assert.deepEqual(last.map((s) => s.type), ["text", "viz", "text"]);
  await talk.send("Next?");
  assert.equal(net.sent[1].messages[1].content, `He ships. \n\n${viz}\n\nDone.`);
});

test("a section shown without Wingman is remembered too", async () => {
  const net = fake();
  const talk = createConversation({ post: net.post });
  talk.record("Walk me through his experience.", "(The page showed the experience section.)");
  await talk.send("Which was hardest?");
  assert.deepEqual(net.sent[0].messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.equal(net.sent[0].messages[1].content, "(The page showed the experience section.)");
});

test("a failed send leaves no trace, and the next one works", async () => {
  const net = fake(new Error("socket hang up"), "Back again.");
  const talk = createConversation({ post: net.post });
  assert.deepEqual(await talk.send("Lost?"), { ok: false, error: "" }); // raw error text is never shown
  assert.equal(talk.busy, false);
  assert.deepEqual(await talk.send("Still there?"), { ok: true });
  assert.deepEqual(net.sent[1].messages, [{ role: "user", content: "Still there?" }]);
});

test("a failure with a sentence for the visitor passes that sentence on", async () => {
  const net = fake(Object.assign(new Error("chat 429"), { visitorMessage: "Slow down a little." }));
  assert.deepEqual(await createConversation({ post: net.post }).send("Hi"), { ok: false, error: "Slow down a little." });
});

test("an answer that is empty, or only slips, counts as a failure", async () => {
  for (const reply of ["", "  \n", "<x_tag>9</x_tag>", '```viz\n{"type":"iframe"}\n```']) {
    const net = fake(reply, "ok");
    const talk = createConversation({ post: net.post });
    assert.equal((await talk.send("Q")).ok, false, JSON.stringify(reply));
    await talk.send("Again");
    assert.equal(net.sent[1].messages.length, 1);
  }
});

test("an answer that breaks off midway is not remembered", async () => {
  async function* post() { yield "He started to"; throw new Error("reset"); }
  const net = fake("ok");
  let first = true;
  const talk = createConversation({ post: (p) => (first ? ((first = false), post()) : net.post(p)) });
  assert.equal((await talk.send("Q")).ok, false);
  await talk.send("Again");
  assert.deepEqual(net.sent[0].messages, [{ role: "user", content: "Again" }]);
});

test("while Wingman is answering, a second question is turned away untouched", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const sent = [];
  async function* post(payload) { sent.push(payload); await gate; yield "Slow answer."; }
  const busy = [];
  const talk = createConversation({ post, onBusy: (b) => busy.push(b) });
  const first = talk.send("First?");
  assert.equal(talk.busy, true);
  assert.deepEqual(await talk.send("Second?"), { ok: false, busy: true });
  release();
  assert.deepEqual(await first, { ok: true });
  assert.equal(talk.busy, false);
  assert.deepEqual(busy, [true, false]);
  assert.equal(sent.length, 1);
  await talk.send("Third?");
  assert.deepEqual(sent[1].messages.map((m) => m.content), ["First?", "Slow answer.", "Third?"]);
});

test("a job post or a problem stays in view however long the conversation gets", async () => {
  for (const mode of ["fit", "deploy"]) {
    const long = "x".repeat(4500);
    const net = fake(long, long, long, long, long);
    const talk = createConversation({ post: net.post });
    await talk.send("JOB POST: COBOL in Reykjavik", { mode });
    for (const q of ["a?", "b?", "c?", "d?"]) await talk.send(q);
    await talk.send("Where is the role based?");
    const messages = net.sent.at(-1).messages;
    assert.equal(messages[0].content, "JOB POST: COBOL in Reykjavik", mode);
    assert.equal(messages[1].content, GAP_NOTE, mode);
    assert.equal(messages.at(-1).content, "Where is the role based?", mode);
    assert.ok(messages.reduce((n, m) => n + m.content.length, 0) <= MAX_TOTAL, mode);
    assert.ok(messages.every((m) => !("pinned" in m)), mode); // the pin is the page's own bookkeeping
  }
});

test("an ordinary first question is not pinned", async () => {
  const long = "x".repeat(4500);
  const net = fake(long, long, long, long, long);
  const talk = createConversation({ post: net.post });
  await talk.send("An ordinary opener");
  for (const q of ["a?", "b?", "c?", "d?"]) await talk.send(q);
  await talk.send("Last?");
  assert.ok(net.sent.at(-1).messages.every((m) => m.content !== "An ordinary opener"));
});

// ---- the real adapter, with a stand-in for fetch ----
const body = (...chunks) => new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close(); } });
async function collect(iterable) { let out = ""; for await (const x of iterable) out += x; return out; }

test("viaFetch posts the payload as JSON and yields the streamed text", async () => {
  const calls = [];
  const post = viaFetch("/api/chat", async (url, init) => { calls.push([url, init]); return new Response(body("Zür", "ich."), { status: 200 }); });
  assert.equal(await collect(post({ messages: [], mode: "chat" })), "Zürich.");
  assert.equal(calls[0][0], "/api/chat");
  assert.equal(calls[0][1].method, "POST");
  assert.deepEqual(JSON.parse(calls[0][1].body), { messages: [], mode: "chat" });
});

test("viaFetch gives the visitor a reason only when the site says to slow down", async () => {
  const reply = (status, payload) => viaFetch("/x", async () => new Response(JSON.stringify(payload), { status }))({});
  await assert.rejects(collect(reply(429, { error: "Slow down a little." })), (e) => e.visitorMessage === "Slow down a little.");
  await assert.rejects(collect(reply(502, { error: "upstream stack trace" })), (e) => e.visitorMessage === "");
  await assert.rejects(collect(reply(400, { error: "Bad request." })), (e) => e.visitorMessage === "");
});

test("a section shown while Wingman is answering is remembered after that answer, not before the question", async () => {
  let release;
  const sent = [];
  async function* post(payload) {
    sent.push(structuredClone(payload));
    yield "He ";
    if (sent.length === 1) await new Promise((r) => (release = r));
    yield "ships.";
  }
  const talk = createConversation({ post });
  const asking = talk.send("First?");
  await new Promise((r) => setTimeout(r));
  talk.record("Show me his projects.", "(section)");
  release();
  await asking;
  await talk.send("Second?");
  assert.deepEqual(sent[1].messages.map((m) => m.content), ["First?", "He ships.", "Show me his projects.", "(section)", "Second?"]);
});

test("when the site never answers, the visitor is told and Wingman is free again", async () => {
  const never = (_url, { signal }) => new Promise((_, fail) => signal.addEventListener("abort", () => fail(new Error("aborted"))));
  const talk = createConversation({ post: viaFetch("/api/chat", never, { idleMs: 10 }) });
  const r = await talk.send("Anyone there?");
  assert.equal(r.ok, false);
  assert.match(r.error, /went quiet/);
  assert.equal(talk.busy, false);
});

test("an answer that stops arriving part-way is given up on, even if the network ignores the cancel", async () => {
  const enc = new TextEncoder();
  let first = true;
  const stalls = async () => ({
    ok: true,
    body: { getReader: () => ({ read: () => (first ? ((first = false), Promise.resolve({ value: enc.encode("He built") })) : new Promise(() => {})) }) },
  });
  const talk = createConversation({ post: viaFetch("/api/chat", stalls, { idleMs: 10 }) });
  const drawn = [];
  const r = await talk.send("Go on?", {}, (s) => drawn.push(s));
  assert.equal(drawn.length, 1);
  assert.match(r.error, /went quiet/);
  assert.equal(talk.busy, false);
});
