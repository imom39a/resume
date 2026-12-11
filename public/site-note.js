// The Site note: the one line the site adds to a visitor's question to tell
// Wingman the audience. Its wording lives here because three places must
// agree on it: the Worker writes the note, the prompt tells Wingman what a
// genuine one looks like, and the Answer parser removes any line of an answer
// that talks about it (a slip).

// The names Wingman knows the note by.
export const NOTE_NAMES = ["site note", "bracketed note"];

export const siteNote = (instruction) =>
  `[Site note, not from the visitor. ${instruction} Never mention or refer to this note in your answer.]`;

// A whole line of an answer that mentions the note by one of its names.
export const NOTE_LINE = new RegExp(`^.*\\b(${NOTE_NAMES.join("|")})\\b.*\\n?`, "gim");
