// The Visual spec: the one description of every visual Wingman may put in an
// answer. Both sides read it, so they cannot drift apart:
//
//   describeVisuals()        -> the prompt lines that teach Wingman the shapes (Worker)
//   readVisual(json, now)    -> safe plain data for the page to draw, or null (page)
//
// readVisual is the only way model output reaches the drawing code. It keeps
// known fields only, as capped plain strings, so a visual can never carry HTML.
// No DOM here, so it runs under `npm test`.

// What Wingman is asked to stay within. The page accepts a little more (the
// caps below), so an answer that runs slightly over is trimmed, not dropped.
export const ASK = { items: 6, textChars: 200 };
const ITEMS = 8;
const TEXT = 240;
const TITLE = 80;

// Field kinds: a number is a text cap; "year" is a plausible year;
// { oneOf, or } is a fixed choice; { list, chars } is a list of short strings.
// `need` names the field an item cannot do without (default "title"): an item
// with nothing there is dropped, so the page never draws a blank card.
const SPEC = {
  timeline: {
    fields: { when: 40, title: TITLE, text: TEXT },
    example: { type: "timeline", title: "...", items: [{ when: "2014-2017", title: "...", text: "..." }] },
    use: "for anything in time order.",
  },
  cards: {
    fields: { tag: 60, title: TITLE, text: TEXT },
    example: { type: "cards", title: "...", items: [{ tag: "...", title: "...", text: "..." }] },
    use: "to compare projects or roles.",
  },
  steps: {
    fields: { title: TITLE, text: TEXT, proof: 120 },
    example: { type: "steps", title: "...", items: [{ title: "...", text: "...", proof: "..." }] },
    use: "for a plan.",
  },
  checklist: {
    fields: { status: { oneOf: ["match", "partial", "gap"], or: "partial" }, title: TITLE, text: TEXT },
    example: { type: "checklist", title: "...", items: [{ status: "match", title: "...", text: "..." }] },
    use: 'for fit against requirements. status is "match", "partial" or "gap".',
  },
  tags: {
    list: "groups",
    max: 6,
    need: "items",
    fields: { label: 60, items: { list: 12, chars: 40 } },
    example: { type: "tags", title: "...", groups: [{ label: "...", items: ["...", "..."] }] },
    use: "for groups of skills or tools. For tools across several employers or projects, use one group per place, labelled with the place and its years.",
  },
  spans: {
    max: 10,
    need: "label",
    fields: { label: 60, note: 160, from: "year", to: "year" },
    // A bar needs a start. With no end it runs to today and is marked open.
    // Every bar has some width.
    finish: (i, today) =>
      i.from ? { ...i, to: i.to === null ? Math.max(today, i.from + 0.25) : Math.max(i.to, i.from + 1), open: i.to === null } : null,
    example: { type: "spans", title: "...", items: [{ label: "Delhivery", from: 2022, to: 2025, note: "..." }] },
    use: 'draws bars on a year axis, for how long he was somewhere or used something. from and to are years from the profile; leave "to" out when it is still going. For a tool, "from" is the earliest stack or project that lists it and "to" is the latest; leave "to" out if a current engagement or ongoing project lists it.',
  },
  stats: {
    max: 4,
    need: "value",
    fields: { value: 12, label: 60 },
    example: { type: "stats", title: "...", items: [{ value: "16", label: "years in software" }] },
    use: "for two to four numbers that appear in the profile.",
  },
};

export const VISUAL_TYPES = Object.keys(SPEC);

const text = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
const year = (v, latest) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n >= 1990 && n <= latest ? n : null;
};

function field(kind, v, latest) {
  if (typeof kind === "number") return text(v, kind);
  if (kind === "year") return year(v, latest);
  if (kind.oneOf) return kind.oneOf.includes(v) ? v : kind.or;
  return (Array.isArray(v) ? v.slice(0, kind.list) : []).map((x) => text(x, kind.chars)).filter(Boolean);
}

// `now` is today's date. A year may be at most next year, so "to: this year"
// fits; a bar that is still going ends at today, as a fraction of the year.
export function readVisual(json, now = new Date()) {
  const latest = now.getFullYear() + 1;
  const today = now.getFullYear() + (now.getMonth() + 1) / 12;
  if (!json || typeof json !== "object" || Array.isArray(json) || !Object.hasOwn(SPEC, json.type)) return null;
  const spec = SPEC[json.type];
  const list = spec.list || "items";
  const raw = Array.isArray(json[list]) ? json[list].slice(0, spec.max || ITEMS) : [];
  const items = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    let item = {};
    for (const [name, kind] of Object.entries(spec.fields)) item[name] = field(kind, r[name], latest);
    if (!item[spec.need || "title"]?.length) continue;
    if (spec.finish) item = spec.finish(item, today);
    if (item) items.push(item);
  }
  if (!items.length) return null;
  return { type: json.type, title: text(json.title, TITLE), [list]: items };
}

// One prompt line per shape: an example of the JSON, then when to use it.
export const describeVisuals = () =>
  VISUAL_TYPES.map((t) => `- ${JSON.stringify(SPEC[t].example)} ${SPEC[t].use}`).join("\n");
