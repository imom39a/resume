// The Answer parser: turns the text of a Wingman answer (possibly still
// streaming) into pieces the page can draw, plus the cleaned text to remember.
// Plain text in, plain data out: no DOM, so it runs under `npm test`.
//
//   parseAnswer(text, { done, read }) -> { segments, clean }
//
//   segments  [{ type: "text", text } | { type: "viz", data } | { type: "pending" }]
//             "pending" is a visual whose closing fence has not arrived yet.
//             An answer that ends inside a visual gets a final "…" instead.
//   clean     the answer as it should be kept in history: cleaned text, with
//             valid visuals exactly as written and everything else dropped.
//   done      true once the stream has finished. Until then, fragments that
//             might still turn into something are held back rather than shown.
//   read      turns a visual's parsed JSON into the data to draw, or null to
//             drop it (readVisual in visuals.js). Without it, any object
//             that names a type is passed through as written.

import { withoutNoteSlips } from "./site-note.js"; // sentences that talk about its own instructions

const OPEN = /```viz[^\n]*\n?/;
const CLOSE = "```";
const CUT = "…"; // shown where an answer was cut short

// Slips the model sometimes makes, removed from text only (never from a visual).
const PAIRED_TAG = /<([a-z_]{3,40})>[^<]{0,200}<\/\1>/g; // <some_tag>6</some_tag>

// Fragments at the very end of the answer.
const HALF_TAG = /<\/?[a-z_]{0,40}$/;
const HALF_FENCE = /`{1,3}(v(iz?)?)?$/;
const SHORT_LAST_LINE = /\n[ \t]*(?=\S)[.,;:!?)\-–]*[a-z]{0,4}[.,;:!?)\-–]*[ \t]*$/; // might still grow
const JUNK_LAST_LINE = /\n[ \t]*[.,;:!?)\-–]+[a-z]{0,4}[.,;:!?)\-–]*[ \t]*$/; // e.g. ".co"

const cleanText = (text) => withoutNoteSlips(text.replace(PAIRED_TAG, ""));
const cleanTail = (text, done) =>
  text.replace(HALF_TAG, "").replace(HALF_FENCE, "").replace(done ? JUNK_LAST_LINE : SHORT_LAST_LINE, "");

const asWritten = (data) =>
  data && typeof data === "object" && !Array.isArray(data) && typeof data.type === "string" ? data : null;
function parseVisual(json, read) {
  try { return read(JSON.parse(json)); } catch { return null; }
}

export function parseAnswer(text, { done = false, read = asWritten } = {}) {
  const segments = [];
  let clean = "";
  const addText = (raw, isTail) => {
    let t = cleanText(raw);
    if (isTail) t = cleanTail(t, done);
    clean += t;
    if (t.trim()) segments.push({ type: "text", text: t.trim() });
  };

  const parts = String(text ?? "").split(OPEN);
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    if (i === 0) return addText(part, last);
    const end = part.indexOf(CLOSE);
    if (end === -1) {
      // The visual is still arriving. If the stream ended in the middle of
      // it, the half-drawn visual is dropped and the cut is marked.
      if (!done) segments.push({ type: "pending" });
      else {
        segments.push({ type: "text", text: CUT });
        clean += ` ${CUT}`;
      }
      return;
    }
    const data = parseVisual(part.slice(0, end), read);
    if (data) {
      segments.push({ type: "viz", data });
      clean += `\`\`\`viz\n${part.slice(0, end)}${CLOSE}`;
    }
    addText(part.slice(end + CLOSE.length), last);
  });

  return { segments, clean: clean.trim() };
}
