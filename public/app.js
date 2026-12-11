// The resume that talks back. Sidebar buttons and some chips answer from
// profile.json with no AI call; typed questions go to /api/chat.
import { parseAnswer } from "/answer.js";
import { MAX_CHARS } from "/limits.js";
import { readMarkdown, sameHostAs } from "/markdown.js";
import { createConversation, viaFetch } from "/conversation.js";
import { readVisual } from "/visuals.js";
import { baseSkill, careerSpans, usedIn } from "/queries.js";

const $ = (id) => document.getElementById(id);
const thread = $("thread");
const input = $("input");
const form = $("form");
const send = $("send");
const modetag = $("modetag");

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

// Everything on the page comes from the profile. If it cannot be loaded, say
// so instead of leaving a page of buttons that do nothing.
const profile = await fetch("/profile.json")
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);
if (!profile) {
  thread.append(el("div", "msg answer error", "This page could not load Vinoth's profile. Please refresh to try again."));
  form.hidden = true;
  throw new Error("profile.json could not be loaded");
}

let audience = "recruiter";
let mode = "chat";
// History, trimming and "is Wingman busy" live in conversation.js.
const talk = createConversation({
  post: viaFetch("/api/chat"),
  onBusy(now) {
    send.disabled = now;
    document.body.classList.toggle("busy", now);
    // Screen readers hear that an answer started and finished, not every word as it streams.
    $("live").textContent = now ? "Wingman is answering." : "Wingman has answered.";
  },
});

const MODES = {
  deploy: { label: "Give him your problem", hint: "Describe a customer problem in a few sentences…" },
  fit: { label: "Fit report", hint: "Paste the job description here…" },
};

// Links in an answer may only go where the profile's own links go.
const allowLink = sameHostAs([...profile.links.map((l) => l.url), ...profile.projects.map((p) => p.url).filter(Boolean)]);

// Scrolls a node into view, smoothly unless the visitor asked for less motion.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const show = (node, block = "start") => node.scrollIntoView({ block, behavior: calm.matches ? "auto" : "smooth" });

// ---------- sidebar ----------
$("avatar").textContent = profile.initials;
if (profile.photo) {
  const img = new Image();
  img.alt = profile.name;
  img.onload = () => $("avatar").replaceChildren(img);
  img.src = profile.photo;
}
$("name").textContent = profile.name;
$("tagline").textContent = profile.tagline;
$("badge").textContent = profile.badge;
$("projectCount").textContent = profile.projects.length;
$("stopCount").textContent = `${profile.experience.length} stops`;
for (const l of profile.links) {
  const a = el("a", "", `${l.label} ↗`);
  a.href = l.url;
  a.target = "_blank";
  a.rel = "noopener";
  $("links").append(a);
}

// ---------- thread ----------
// A spacer at the end of the thread leaves room for the newest question to
// sit at the top of the view while its answer streams in below it.
const spacer = el("div", "spacer");
thread.append(spacer);
const phone = matchMedia("(max-width: 860px)");
let latest = null;
function room() {
  if (!phone.matches) return thread.clientHeight - 24;
  return innerHeight - $("bar").offsetHeight - document.querySelector(".composer").offsetHeight - 8;
}
function fit() {
  if (!latest) return;
  const used = latest.reduce((h, n) => h + n.offsetHeight + 14, 0);
  spacer.style.height = `${Math.max(0, room() - used)}px`;
}
function focusOn(q, a) {
  latest = [q, a];
  fit();
  show(q);
}
function add(node) {
  document.querySelector(".main").classList.add("started");
  thread.insertBefore(node, spacer);
  return node;
}
// Shown when a tap cannot be handled yet.
let toastTimer;
function nudge(text = "One moment, Wingman is still answering…") {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 1800);
}
function addUser(text) {
  const n = el("div", "msg user", text);
  // A long message (a pasted job post) is folded; tap it to read it all.
  if (text.length > 400) {
    n.classList.add("long");
    press(n, () => n.setAttribute("aria-expanded", String(!n.classList.toggle("long"))));
    n.setAttribute("aria-expanded", "false");
    n.title = "Show all of it";
  }
  return add(n);
}
function addAnswer(lead) {
  const n = el("div", "msg answer");
  if (lead) n.append(el("p", "lead", lead));
  return add(n);
}

// Draws markdown (see markdown.js) with DOM nodes only.
function appendMarkdown(node, text) {
  const fill = (parent, parts) => {
    for (const p of parts) {
      if ("bold" in p) parent.append(el("strong", "", p.bold));
      else if ("link" in p) {
        const a = el("a", "", p.link);
        a.href = p.href; a.target = "_blank"; a.rel = "noopener";
        parent.append(a);
      } else parent.append(p.text);
    }
  };
  for (const block of readMarkdown(text, { allowLink })) {
    if (block.type === "p") fill(node.appendChild(el("p")), block.parts);
    else {
      const ul = node.appendChild(el("ul"));
      for (const item of block.items) fill(ul.appendChild(el("li")), item);
    }
  }
}

// ---------- visuals ----------
// Wingman may include a visual in an answer (a ```viz block holding JSON).
// visuals.js turns it into plain, capped data (or drops it); the fixed
// layouts below draw that data with text nodes only, so a visual can never
// carry HTML or scripts.

// Makes any node work as a button, by mouse and by keyboard.
function press(node, go) {
  node.tabIndex = 0;
  node.setAttribute("role", "button");
  node.onclick = go;
  node.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
  return node;
}
// Every item in a visual can be tapped to ask a follow-up about it.
function tap(node, question, pick) {
  node.classList.add("tap");
  return press(node, () => {
    if (pick) return pick();
    const slot = slotNear(node);
    return slot ? slot.ask(question) : ask(question, "chat");
  });
}
const LAYOUTS = {
  cards(d) {
    const box = el("div", "cards");
    for (const i of d.items) {
      const c = el("div", "card");
      if (i.tag) c.append(el("div", "proof", i.tag));
      c.append(el("h3", "", i.title), el("p", "", i.text));
      box.append(tap(c, `Tell me more about ${i.title}.`));
    }
    return box;
  },
  timeline(d) {
    const box = el("div", "tl");
    for (const i of d.items) {
      const row = el("div", "tl-item");
      row.append(el("div", "when", i.when), el("h3", "", i.title), el("p", "", i.text));
      box.append(tap(row, `Tell me more about ${i.title} (${i.when}).`));
    }
    return box;
  },
  steps(d) {
    const box = el("ol", "steps");
    for (const i of d.items) {
      // The list item stays a list item; the button is the box inside it.
      const step = el("div", "step");
      step.append(el("h3", "", i.title), el("p", "", i.text));
      if (i.proof) step.append(el("div", "proofline", i.proof));
      tap(step, `Go deeper on "${i.title}". What exactly would he do, and where has he done it before?`);
      box.appendChild(el("li")).append(step);
    }
    return box;
  },
  checklist(d) {
    const box = el("ul", "check");
    for (const i of d.items) {
      const point = el("div", `point ${i.status}`);
      const body = el("div");
      body.append(el("strong", "", i.title), el("p", "", i.text));
      const mark = el("span", "mark", { match: "✓", partial: "~", gap: "!" }[i.status]);
      mark.setAttribute("role", "img");
      mark.setAttribute("aria-label", { match: "Match:", partial: "Partial match:", gap: "Gap:" }[i.status]);
      point.append(mark, body);
      tap(point, `Explain this point in more detail: ${i.title}.`);
      box.appendChild(el("li")).append(point);
    }
    return box;
  },
  tags(d) {
    const box = el("div", "groups");
    for (const g of d.groups) {
      const card = el("div", "group");
      card.append(el("h4", "", g.label));
      const row = el("div", "tags");
      for (const t of g.items) row.append(tap(el("span", "tag", t), `Where and how has he used ${t}?`));
      card.append(row);
      box.append(card);
    }
    return box;
  },
  stats(d) {
    const box = el("div", "stats");
    for (const i of d.items) {
      const s = el("div", "stat");
      s.append(el("div", "value", i.value), el("div", "label", i.label));
      box.append(tap(s, `What is behind the number "${i.value} ${i.label}"?`));
    }
    return box;
  },
  // Bars on a shared year axis: who, from when, to when.
  spans(d, pick) {
    const items = d.items;
    const box = el("div", "spans");
    const min = Math.min(...items.map((i) => i.from));
    const max = Math.max(...items.map((i) => i.to));
    const pct = (y) => `${((y - min) / (max - min)) * 100}%`;
    const step = max - min > 12 ? 5 : max - min > 6 ? 2 : 1;
    items.forEach((i, n) => {
      const row = el("div", "span-row");
      const head = el("div", "span-head");
      head.append(el("strong", "", i.label), el("span", "", `${i.from} – ${i.open ? "now" : i.to}`));
      const track = el("div", "track");
      const bar = el("div", `bar c${n % 5}`);
      bar.style.left = pct(i.from);
      bar.style.width = `calc(${pct(i.to)} - ${pct(i.from)})`;
      track.append(bar);
      row.append(head, track);
      if (i.note) row.append(el("p", "span-note", i.note));
      box.append(tap(row, `Tell me more about ${i.label} (${i.from} – ${i.open ? "now" : i.to}).`, pick && (() => pick(n))));
    });
    const axis = el("div", "axis");
    for (let y = Math.ceil(min / step) * step; y <= max; y += step) {
      const t = el("span", "", String(y));
      t.style.left = pct(y);
      axis.append(t);
    }
    box.append(axis);
    return box;
  },
};
// Draws one visual from data that readVisual has already checked.
function drawVisual(d) {
  const wrap = el("div", "visual");
  if (d.title) wrap.append(el("div", "visual-title", d.title));
  wrap.append(LAYOUTS[d.type](d), el("div", "visual-hint", "Tap anything to dig in"));
  return wrap;
}
// Draws the pieces of an answer (see answer.js), which may still be streaming.
// Each piece has its own box, and only the pieces that changed since the last
// call are redrawn: text the visitor has selected, or a visual they are
// tabbing through, stays put while the end of the answer keeps growing.
const drawn = new WeakMap();
function draw(node, segments) {
  const before = drawn.get(node) || [];
  const now = segments.map((s) => JSON.stringify(s));
  if (!before.length) node.replaceChildren();
  segments.forEach((s, i) => {
    if (before[i] === now[i]) return;
    const box = el("div", "piece");
    if (s.type === "text") appendMarkdown(box, s.text);
    else if (s.type === "pending") box.append(el("div", "visual-wait", "Drawing…"));
    else box.append(drawVisual(s.data));
    if (node.children[i]) node.children[i].replaceWith(box);
    else node.append(box);
  });
  while (node.children.length > now.length) node.lastChild.remove();
  drawn.set(node, now);
}

// ---------- answers that need no AI ----------
const SECTIONS = {
  why: {
    q: "Why would he be a good forward deployed engineer?",
    render(n) {
      n.append(el("p", "lead", profile.fde.summary));
      const cards = el("div", "cards");
      for (const p of profile.fde.pitch) {
        const c = el("div", "card");
        c.append(el("div", "proof", p.proof), el("h3", "", p.title), el("p", "", p.text));
        cards.append(c);
      }
      n.append(cards);
    },
  },
  experience: {
    q: "Walk me through his experience.",
    render(n) {
      const jobs = [];
      const chart = LAYOUTS.spans(
        readVisual({ type: "spans", items: careerSpans(profile) }),
        (i) => show(jobs[i]),
      );
      const wrap = el("div", "visual");
      wrap.append(chart, el("div", "visual-hint", "Tap a bar to jump to that job"));
      n.append(wrap);
      for (const j of profile.experience) {
        const b = el("div", "job");
        jobs.push(b);
        // One line here; the detail comes from Wingman. If he is unavailable, the resume bullets stand in.
        const bullets = () => {
          const ul = el("ul");
          j.highlights.forEach((h) => ul.append(el("li", "", h)));
          return ul;
        };
        b.append(
          el("div", "when", j.period), el("h3", "", `${j.org} · ${j.client}`), el("div", "role", `${j.role} · ${j.place}`),
          el("p", "", j.summary), storyButton("Get the story →", `Tell me more about his work at ${j.org} (${j.client}).`, bullets, j.org),
        );
        n.append(b);
      }
    },
  },
  projects: {
    q: "Show me his AI projects.",
    render(n) {
      n.append(el("p", "lead", profile.projects_note));
      const cards = el("div", "cards");
      for (const p of profile.projects) {
        const c = el("div", "card");
        c.append(el("div", "proof", p.tag), el("h3", "", p.name), el("div", "date", p.when), el("p", "", p.text));
        if (p.url) {
          const a = el("a", "", "Take a look ↗");
          a.href = p.url; a.target = "_blank"; a.rel = "noopener";
          c.append(a);
        }
        c.append(storyButton("Get the story →", `Tell me more about ${p.name}: what it does and how he built it.`, null, p.name));
        cards.append(c);
      }
      n.append(cards);
    },
  },
  skills: {
    q: "What's in his toolbox?",
    render(n) {
      n.append(el("p", "lead", "Tap a skill to see where he used it."));
      const groups = el("div", "groups");
      const detail = el("div", "skill-detail has-story");
      detail.hidden = true;

      const open = (skill, found, chipNode) => {
        chipNode.closest(".group").after(detail);
        detail.hidden = false;
        detail.replaceChildren(el("h4", "", skill));
        if (found.length) {
          const tl = el("div", "tl");
          for (const f of found) {
            const r = el("div", "tl-item");
            r.append(el("div", "when", f.when), el("h3", "", f.title), el("p", "", f.what));
            tl.append(tap(r, `How did he use ${baseSkill(skill)} at ${f.title}?`));
          }
          detail.append(tl);
        } else detail.append(el("p", "", "Listed on his resume as something he knows and practises, without a single project named."));
        const more = el("button", "askmore", `How did he use ${baseSkill(skill)}? →`);
        more.type = "button";
        const slot = storySlot(baseSkill(skill));
        more.onclick = () => slot.ask(`Where and how has he used ${baseSkill(skill)}?`);
        detail.append(more, slot.node);
        show(detail, "nearest");
      };
      const chip = (skill) => {
        const found = usedIn(profile, skill);
        const b = el("button", "tag", skill);
        b.type = "button";
        if (found.length) b.append(el("span", "count", String(found.length)));
        b.setAttribute("aria-pressed", "false");
        b.onclick = () => {
          // Picking another skill would throw away a story that is still arriving.
          if (talk.busy && detail.querySelector(".typing")) return nudge();
          groups.querySelectorAll(".tag.on").forEach((x) => { x.classList.remove("on"); x.setAttribute("aria-pressed", "false"); });
          b.classList.add("on");
          b.setAttribute("aria-pressed", "true");
          open(skill, found, b);
        };
        return b;
      };
      Object.entries(profile.skills).forEach(([label, g], gi) => {
        const card = el("div", `group g${gi % 7}`);
        card.append(el("h4", "", label));
        const row = el("div", "tags");
        g.top.forEach((sk) => row.append(chip(sk)));
        if (g.more?.length) {
          const more = el("button", "tag more", `+${g.more.length} more`);
          more.type = "button";
          more.onclick = () => { more.remove(); g.more.forEach((sk) => row.append(chip(sk))); };
          row.append(more);
        }
        card.append(row);
        groups.append(card);
      });

      groups.append(detail);
      n.append(groups);
    },
  },
};

// A section is shown once; asking for it again scrolls back to it.
const shown = {};
function showSection(key) {
  if (shown[key]?.isConnected) {
    const n = shown[key];
    show(n);
    n.classList.remove("flash");
    void n.offsetWidth;
    n.classList.add("flash");
    return;
  }
  const item = SECTIONS[key];
  const q = addUser(item.q);
  const a = addAnswer();
  item.render(a);
  shown[key] = q;
  focusOn(q, a);
  talk.record(item.q, `(The page showed the visitor the "${key}" section of the profile.)`);
}

// ---------- AI ----------
// Streams one answer into `target`. Returns true when an answer arrived.
async function stream(text, target, useMode, onGrow) {
  target.classList.add("typing");
  target.setAttribute("aria-busy", "true");
  const sent = await talk.send(text, { mode: useMode, audience }, (segments) => {
    draw(target, segments);
    onGrow?.();
  });
  target.classList.remove("typing");
  target.removeAttribute("aria-busy");
  if (!sent.ok) {
    target.classList.add("error");
    drawn.delete(target);
    target.textContent = sent.error || "Wingman is taking a nap. The section buttons still work without him.";
  }
  onGrow?.();
  return sent.ok;
}

// Answer at the end of the conversation.
async function ask(text, useMode = mode) {
  if (!text.trim()) return;
  if (talk.busy) return nudge();
  const q = addUser(text);
  const answer = addAnswer();
  focusOn(q, answer);
  await stream(text, answer, useMode, fit);
}

// ---------- stories ----------
// A Story slot is the place inside a card where Wingman's answers about that
// card appear. Whoever builds a card makes one, puts `slot.node` in the card,
// and needs to know nothing about what is inside it:
//
//   slot.ask(question, { label, showQuestion })  asks Wingman here; resolves true on an answer
//   slot.followUp(text, quote)                   a visitor's follow-up, typed in the main input
//   slot.standIn(content, retry)                 shows `content` in place of a missing answer,
//                                                with a button that calls retry()
//   slot.answered                                true once it holds a good answer or a stand-in
//   slot.topic                                   what the story is about, for the reply bar
const slots = new WeakMap();
// The story a tapped item belongs to: the one it sits in, or its card's own.
const slotNear = (node) => slots.get(node.closest(".story") || node.closest(".has-story")?.querySelector(".story"));
function storySlot(topic) {
  const node = el("div", "story");
  node.hidden = true;
  const slot = {
    node,
    topic,
    get answered() { return !!node.querySelector(".story-a:not(.error)"); },
    async ask(text, { label = text, showQuestion = true } = {}) {
      if (talk.busy) return nudge();
      node.hidden = false;
      node.querySelector(".followup")?.remove();
      // Clear an earlier failed attempt (its question and error), keeping good answers.
      for (const bad of node.querySelectorAll(".story-a.error")) {
        if (bad.previousElementSibling?.classList.contains("story-q")) bad.previousElementSibling.remove();
        bad.remove();
      }
      const q = showQuestion ? node.appendChild(el("div", "story-q", label)) : node.parentElement;
      const a = node.appendChild(el("div", "story-a"));
      show(q);
      const ok = await stream(text, a, "chat");
      if (slot.answered) node.append(followUpButton(slot));
      return ok;
    },
    followUp(text, quote) {
      return slot.ask(`${quote ? `About this part of your answer: "${quote}"\n` : ""}Follow-up on ${topic}: ${text}`, { label: text });
    },
    standIn(content, retry) {
      const stand = el("div", "story-a stand-in");
      const again = el("button", "askmore", "Ask Wingman again →");
      again.type = "button";
      again.onclick = retry;
      stand.append(el("p", "stand-in-note", "Wingman could not answer just now. From his resume:"), content, again);
      node.replaceChildren(stand);
      node.hidden = false;
    },
  };
  slots.set(node, slot);
  return slot;
}
// Starts a reply to this story in the main input. Selected text is quoted.
function followUpButton(slot) {
  const f = el("button", "followup", "↩ Follow up");
  f.type = "button";
  f.title = "Select some text first to quote it";
  f.onmousedown = (e) => e.preventDefault(); // keep the selection
  f.onclick = () => {
    const sel = getSelection();
    const picked = sel && !sel.isCollapsed && slot.node.contains(sel.anchorNode);
    setReply(slot, picked ? sel.toString().trim().replace(/\s+/g, " ").slice(0, 200) : "");
  };
  return f;
}
// "Get the story" button plus the slot its answer opens in. A second tap hides
// it. If Wingman cannot answer, `fallback()` supplies something to show instead.
function storyButton(label, question, fallback, topic) {
  const wrap = el("div", "storybox");
  const b = el("button", "askmore", label);
  b.type = "button";
  const slot = storySlot(topic);
  const sync = () => {
    if (slot.node.hidden && replyTo?.slot === slot) setReply(null);
    b.textContent = slot.node.hidden ? label : "Hide the story";
    b.setAttribute("aria-expanded", String(!slot.node.hidden));
    wrap.closest(".card")?.classList.toggle("open", !slot.node.hidden);
  };
  const tell = () => {
    if (talk.busy) return nudge();
    slot.node.replaceChildren();
    slot.ask(question, { showQuestion: false }).then((ok) => { if (!ok && fallback) slot.standIn(fallback(), tell); });
    sync();
  };
  b.setAttribute("aria-expanded", "false");
  b.onclick = () => {
    if (!slot.answered) return tell();
    slot.node.hidden = !slot.node.hidden;
    sync();
  };
  wrap.append(b, slot.node);
  return wrap;
}

// ---------- input ----------
// A follow-up on a story is typed in the main input and answered inside that story.
let replyTo = null;
function setReply(slot, quote = "") {
  replyTo = slot ? { slot, quote } : null;
  const box = $("quote");
  box.hidden = !replyTo;
  box.replaceChildren();
  if (!replyTo) return void (input.placeholder = MODES[mode] ? MODES[mode].hint : "Ask about his work…");
  if (MODES[mode]) setMode("chat");
  const head = el("div", "quote-head");
  const x = el("button", "", "✕");
  x.type = "button";
  x.setAttribute("aria-label", "Cancel follow-up");
  x.onclick = () => setReply(null);
  head.append(el("span", "", "↩ Following up on"), el("strong", "", slot.topic || "this story"), x);
  box.append(head);
  if (quote) box.append(el("div", "quote-text", `“${quote}”`));
  input.placeholder = "Ask a follow-up…";
  input.focus();
}

function setMode(next) {
  if (replyTo && MODES[next]) setReply(null);
  mode = next;
  const m = MODES[next];
  modetag.hidden = !m;
  input.placeholder = m ? m.hint : "Ask about his work…";
  if (m) {
    modetag.textContent = m.label;
    const x = el("button", "", "✕");
    x.type = "button";
    x.setAttribute("aria-label", "Cancel");
    x.onclick = () => setMode("chat");
    modetag.append(x);
  }
  input.focus();
}

input.maxLength = MAX_CHARS;
function grow() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}
input.addEventListener("input", () => {
  grow();
  // The field stops accepting text at the limit; say so, so a long paste is not cut silently.
  if (input.value.length >= MAX_CHARS) nudge(`That is the most Wingman can read at once (${MAX_CHARS.toLocaleString("en")} characters). Anything after it was left out.`);
});
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  if (talk.busy) return nudge();
  input.value = "";
  grow();
  if (replyTo) {
    const { slot, quote } = replyTo;
    setReply(null);
    if (slot.node.isConnected) return void slot.followUp(text, quote);
  }
  const used = mode;
  if (MODES[used]) setMode("chat");
  ask(text, used);
});

document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.audience) {
    audience = b.dataset.audience;
    document.querySelectorAll("[data-audience]").forEach((x) => {
      x.classList.toggle("on", x === b);
      x.setAttribute("aria-pressed", String(x === b));
    });
  } else if (b.dataset.section) showSection(b.dataset.section);
  else if (b.dataset.ask) ask(b.dataset.ask, b.dataset.mode || "chat");
  else if (b.dataset.mode) setMode(b.dataset.mode);
});

// Opening message
addEventListener("resize", fit);
const hello = addAnswer();
document.querySelector(".main").classList.remove("started");
const opening = `${profile.fde.summary}\n\nI'm **Wingman**, the AI that has sat next to him through ${profile.years} years of projects. I'll talk him up, but I won't lie for him. Ask about a project, hand over a problem you'd want him on, or tap a button below.`;
draw(hello, parseAnswer(opening, { done: true }).segments);
