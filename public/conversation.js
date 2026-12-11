// The Conversation: everything said between a visitor and Wingman, and the
// one way to say something more. It owns the history, what is sent of it,
// whether Wingman is busy, and what happens when a send fails. No DOM, so it
// runs under `npm test` with a fake in place of the network.
//
//   const talk = createConversation({ post, onBusy })
//
//   talk.send(text, { mode, audience }, onAnswer) -> Promise<{ ok, busy?, error? }>
//       Asks Wingman. onAnswer(segments) is called each time the answer
//       grows, with the pieces to draw (see answer.js). On success the
//       question and the cleaned answer join the history. On failure nothing
//       is remembered; `error` is a sentence for the visitor when the site
//       sent one. While an answer is in flight a second send does nothing
//       and resolves { ok: false, busy: true }.
//   talk.record(question, answer)
//       Remembers an exchange that happened without Wingman (a section).
//       One recorded while an answer is in flight is remembered after it,
//       so the history stays in the order the visitor saw things.
//   talk.busy
//       True while an answer is in flight. onBusy(true|false) fires on change.
//
//   post(payload) -> async iterable of text chunks. The adapter: viaFetch(url)
//   on the page, a fake in tests. To give the visitor a reason, it throws an
//   error carrying `visitorMessage`. viaFetch gives up, and says so, when
//   nothing arrives for `idleMs`, so a stalled answer never leaves Wingman
//   busy for good.
import { parseAnswer } from "./answer.js";
import { fitHistory } from "./limits.js";
import { readVisual } from "./visuals.js";

// A job post or a problem is what the rest of the conversation is about, so
// it is pinned: history trimming never drops it (see limits.js).
const PINNED_MODES = ["fit", "deploy"];

export function createConversation({ post, onBusy = () => {} }) {
  const history = [];
  const waiting = []; // exchanges recorded while an answer is in flight
  let busy = false;
  const setBusy = (now) => { busy = now; onBusy(now); };

  return {
    get busy() { return busy; },

    record(question, answer) {
      (busy ? waiting : history).push({ role: "user", content: question }, { role: "assistant", content: answer });
    },

    async send(text, { mode = "chat", audience } = {}, onAnswer = () => {}) {
      if (busy) return { ok: false, busy: true };
      const question = { role: "user", content: text, pinned: PINNED_MODES.includes(mode) };
      let answer = "";
      const parsed = (done) => parseAnswer(answer, { done, read: readVisual });
      setBusy(true);
      try {
        for await (const chunk of post({ messages: fitHistory([...history, question]), mode, audience })) {
          answer += chunk;
          onAnswer(parsed(false).segments);
        }
        const { segments, clean } = parsed(true);
        if (!clean) return { ok: false, error: "" };
        onAnswer(segments);
        history.push(question, { role: "assistant", content: clean });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: typeof e?.visitorMessage === "string" ? e.visitorMessage : "" };
      } finally {
        history.push(...waiting.splice(0));
        setBusy(false);
      }
    },
  };
}

const STALLED = "Wingman went quiet. Please ask again.";

// The real adapter: POSTs to the chat endpoint and yields the answer as it
// streams. If nothing arrives for `idleMs` (no reply, or a gap mid-answer),
// the request is dropped and the visitor is told.
export const viaFetch = (url, fetchFn = (...a) => fetch(...a), { idleMs = 30_000 } = {}) =>
  async function* post(payload) {
    const stop = new AbortController();
    let timer;
    const within = (promise) =>
      Promise.race([
        promise,
        new Promise((_, fail) => {
          timer = setTimeout(() => {
            fail(Object.assign(new Error("chat stalled"), { visitorMessage: STALLED }));
            stop.abort();
          }, idleMs);
        }),
      ]).finally(() => clearTimeout(timer));

    const res = await within(
      fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: stop.signal,
      }),
    );
    if (!res.ok || !res.body) {
      // Only "slow down" (429) carries a sentence written for the visitor.
      const said = res.status === 429 ? (await res.json().catch(() => ({}))).error : "";
      throw Object.assign(new Error(`chat ${res.status}`), { visitorMessage: said });
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await within(reader.read());
      if (done) return;
      yield dec.decode(value, { stream: true });
    }
  };
