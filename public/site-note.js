// The Site note: the one line the site adds to a visitor's question to tell
// Wingman the audience. Its wording lives here because three places must
// agree on it: the Worker writes the note, the prompt tells Wingman what a
// genuine one looks like, and the Answer parser removes any part of an answer
// that talks about it (a slip).

// The names Wingman knows the note by.
export const NOTE_NAMES = ["site note", "bracketed note"];

export const siteNote = (instruction) =>
  `[Site note, not from the visitor. ${instruction} Never mention or refer to this note in your answer.]`;

// Slips, removed from an answer's text in this order: the note echoed back
// in its brackets, then any one sentence that mentions the note by name.
// Only that sentence goes; the rest of its paragraph stays.
const NAMES = NOTE_NAMES.join("|");
const ECHO = new RegExp(`\\[(?:${NAMES})\\b[^\\]\\n]*\\][ \\t]*\\n?`, "gi");
const SENTENCE = new RegExp(`([ \\t]*)[^.!?\\n]*\\b(?:${NAMES})\\b[^.!?\\n]*[.!?]*([ \\t]*\\n?)`, "gi");

export const withoutNoteSlips = (text) =>
  text.replace(ECHO, "").replace(SENTENCE, (_, lead, tail) => {
    if (!tail.includes("\n")) return lead ? " " : ""; // mid-line: keep one space between its neighbours
    return lead ? "\n" : ""; // last on its line: keep the line break; a whole line: remove it all
  });
