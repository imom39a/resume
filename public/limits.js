// What the chat endpoint accepts, shared by the page and the Worker so the two
// can never disagree, and how to fit a conversation inside it.
export const MAX_MESSAGES = 12;
export const MAX_CHARS = 6000; // one message (a pasted job description fits)
export const MAX_TOTAL = 16000; // all messages together

// Stands in for turns left out between a pinned message and the newest ones.
export const GAP_NOTE =
  "(Some earlier turns were left out to save space. The first message is the job post or problem this conversation is about.)";

const send = (m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) });

// The newest messages after index `floor` that fit in `count` messages and
// `chars` characters, oldest first. `whole` says whether all of them fit.
function newest(messages, floor, count, chars) {
  const out = [];
  let i = messages.length - 1;
  for (; i > floor && out.length < count; i--) {
    const m = send(messages[i]);
    if (m.content.length > chars) break;
    chars -= m.content.length;
    out.unshift(m);
  }
  return { out, whole: i === floor };
}
const fromVisitor = (out) => {
  while (out.length > 1 && out[0].role !== "user") out.shift();
  return out;
};

// The part of a conversation to send: as many of the newest messages as fit,
// always including the newest one and always starting with a visitor turn.
// A message marked `pinned` (the job post or problem the conversation is about)
// is never trimmed away: the most recent one is kept at the front, with a short
// note where turns were left out. Returns a new array of { role, content }.
export function fitHistory(messages) {
  const plain = newest(messages, -1, MAX_MESSAGES, MAX_TOTAL);
  const pinAt = messages.findLastIndex((m) => m.pinned);
  // No pin, or the pin is already inside the window: nothing special to do.
  if (pinAt === -1 || pinAt >= messages.length - plain.out.length) return fromVisitor(plain.out);

  // The pin fell outside the window: keep it, then refill with what still fits.
  const pin = send(messages[pinAt]);
  const rest = newest(messages, pinAt, MAX_MESSAGES - 2, MAX_TOTAL - pin.content.length - GAP_NOTE.length);
  if (rest.whole) return [pin, ...rest.out];
  return [pin, { role: "assistant", content: GAP_NOTE }, ...fromVisitor(rest.out)];
}
