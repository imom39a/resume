// The resume that talks back. Sidebar buttons and some chips answer from
// profile.json with no AI call; typed questions go to /api/chat.
import { parseAnswer } from "/answer.js";
import { fitHistory, MAX_CHARS } from "/limits.js";

const $ = (id) => document.getElementById(id);
const thread = $("thread");
const input = $("input");
const form = $("form");
const send = $("send");
const modetag = $("modetag");

const profile = await fetch("/profile.json").then((r) => r.json());
const history = []; // what the AI sees
let audience = "recruiter";
let mode = "chat";
let busy = false;

const MODES = {
  deploy: { label: "Give him your problem", hint: "Describe a customer problem in a few sentences…" },
  fit: { label: "Fit report", hint: "Paste the job description here…" },
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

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
  q.scrollIntoView({ block: "start", behavior: "smooth" });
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
  if (text.length > 400) n.classList.add("long");
  return add(n);
}
function addBot(lead) {
  const n = el("div", "msg bot");
  if (lead) n.append(el("p", "lead", lead));
  return add(n);
}

// Small, safe markdown: paragraphs, "- " bullets and **bold**. Built with
// DOM nodes only, so model output can never inject HTML.
function inline(parent, text) {
  text.split(/(\*\*[^*]+\*\*)/).forEach((part) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) parent.append(el("strong", "", part.slice(2, -2)));
    else if (part) links(parent, part);
  });
}
// [label](https://…) becomes a link; anything else stays plain text.
function links(parent, text) {
  text.split(/(\[[^\]]+\]\(https:\/\/[^\s)]+\))/).forEach((part) => {
    const m = part.match(/^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/);
    if (!m) return void (part && parent.append(part));
    const a = el("a", "", m[1]);
    a.href = m[2]; a.target = "_blank"; a.rel = "noopener";
    parent.append(a);
  });
}
function appendMarkdown(node, text) {
  let list = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) { list = null; continue; }
    const bullet = line.match(/^[-*•]\s+(.*)/);
    if (bullet) {
      if (!list) { list = el("ul"); node.append(list); }
      inline(list.appendChild(el("li")), bullet[1]);
    } else {
      list = null;
      inline(node.appendChild(el("p")), line.replace(/^#+\s*/, ""));
    }
  }
}

// ---------- visuals ----------
// The AI may include a ```viz block holding JSON. It is parsed as data and
// drawn with the fixed layouts below, using text nodes only. Unknown types and
// broken JSON are dropped, so a visual can never carry HTML or scripts.
const str = (v, max = 240) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
const arr = (v, max = 8) => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === "object") : []);
// Every item in a visual can be tapped to ask a follow-up about it.
function tap(node, question, pick) {
  node.classList.add("tap");
  node.tabIndex = 0;
  node.setAttribute("role", "button");
  const go = () => {
    if (pick) return pick();
    const slot = node.closest(".story") || node.closest(".has-story")?.querySelector(".story");
    return slot ? askInto(slot, question) : ask(question, "chat");
  };
  node.onclick = go;
  node.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
  return node;
}
const NOW = new Date().getFullYear() + 1;
const year = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1990 && n <= NOW ? n : fallback;
};
const VIZ = {
  cards(d) {
    const box = el("div", "cards");
    for (const i of arr(d.items)) {
      const c = el("div", "card");
      if (str(i.tag)) c.append(el("div", "proof", str(i.tag, 60)));
      c.append(el("h3", "", str(i.title, 80)), el("p", "", str(i.text)));
      box.append(tap(c, `Tell me more about ${str(i.title, 80)}.`));
    }
    return box;
  },
  timeline(d) {
    const box = el("div", "tl");
    for (const i of arr(d.items)) {
      const row = el("div", "tl-item");
      row.append(el("div", "when", str(i.when, 40)), el("h3", "", str(i.title, 80)), el("p", "", str(i.text)));
      box.append(tap(row, `Tell me more about ${str(i.title, 80)} (${str(i.when, 40)}).`));
    }
    return box;
  },
  steps(d) {
    const box = el("ol", "steps");
    for (const i of arr(d.items)) {
      const li = el("li");
      li.append(el("h3", "", str(i.title, 80)), el("p", "", str(i.text)));
      if (str(i.proof)) li.append(el("div", "proofline", str(i.proof, 120)));
      box.append(tap(li, `Go deeper on "${str(i.title, 80)}". What exactly would he do, and where has he done it before?`));
    }
    return box;
  },
  checklist(d) {
    const box = el("ul", "check");
    for (const i of arr(d.items)) {
      const status = ["match", "partial", "gap"].includes(i.status) ? i.status : "partial";
      const li = el("li", status);
      const body = el("div");
      body.append(el("strong", "", str(i.title, 80)), el("p", "", str(i.text)));
      li.append(el("span", "mark", { match: "✓", partial: "~", gap: "!" }[status]), body);
      box.append(tap(li, `Explain this point in more detail: ${str(i.title, 80)}.`));
    }
    return box;
  },
  tags(d) {
    const box = el("div", "groups");
    for (const g of arr(d.groups, 6)) {
      const card = el("div", "group");
      card.append(el("h4", "", str(g.label, 60)));
      const row = el("div", "tags");
      (Array.isArray(g.items) ? g.items.slice(0, 12) : []).forEach((t) => {
        if (str(t, 40)) row.append(tap(el("span", "tag", str(t, 40)), `Where and how has he used ${str(t, 40)}?`));
      });
      card.append(row);
      box.append(card);
    }
    return box;
  },
  stats(d) {
    const box = el("div", "stats");
    for (const i of arr(d.items, 4)) {
      const s = el("div", "stat");
      s.append(el("div", "value", str(i.value, 12)), el("div", "label", str(i.label, 60)));
      box.append(tap(s, `What is behind the number "${str(i.value, 12)} ${str(i.label, 60)}"?`));
    }
    return box;
  },
  // Bars on a shared year axis: who, from when, to when.
  spans(d, pick) {
    const items = arr(d.items, 10).map((i) => {
      const from = year(i.from, null);
      return from && { label: str(i.label, 60), note: str(i.note, 160), from, to: Math.max(year(i.to, NOW), from + 1), open: !year(i.to, null) };
    }).filter(Boolean);
    const box = el("div", "spans");
    if (!items.length) return box;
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
function buildViz(d) {
  if (!Object.hasOwn(VIZ, d.type)) return null;
  const body = VIZ[d.type](d);
  if (!body.children.length) return null;
  const wrap = el("div", "viz");
  if (str(d.title)) wrap.append(el("div", "viz-title", str(d.title, 80)));
  wrap.append(body, el("div", "viz-hint", "Tap anything to dig in"));
  return wrap;
}
// Draws an answer, which may still be streaming, and returns the cleaned text
// to remember. What counts as text, a visual or junk is decided in answer.js.
function renderAnswer(node, text, done = true) {
  const { segments, clean } = parseAnswer(text, { done, types: Object.keys(VIZ) });
  node.replaceChildren();
  for (const s of segments) {
    if (s.type === "text") appendMarkdown(node, s.text);
    else if (s.type === "pending") node.append(el("div", "viz-wait", "Drawing…"));
    else {
      const v = buildViz(s.data);
      if (v) node.append(v);
    }
  }
  return clean;
}

// Where a skill was used, looked up in the per-engagement tool lists.
const base = (t) => t.replace(/\s*\(.*\)$/, "");
const key = (t) => base(t).toLowerCase();
const ALIAS = { elasticsearch: ["elk"], spring: ["spring boot", "spring cloud"], angular: ["angularjs"] };
function usedIn(skill) {
  const want = [key(skill), ...(ALIAS[key(skill)] || [])];
  const has = (tools) => (tools || []).some((t) => want.includes(key(t)));
  const out = [];
  for (const s of profile.stacks) if (has(s.tools)) out.push({ title: s.where, when: s.when, what: s.what });
  for (const p of profile.projects) if (has(p.tools)) out.push({ title: `${p.name} (side project)`, when: p.when, what: p.tag });
  return out;
}
// ---------- answers that need no AI ----------
const LOCAL = {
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
      const yr = (t) => Number((t.match(/\d{4}/) || [])[0]);
      const chart = VIZ.spans(
        { items: profile.experience.map((j) => { const [a, z] = j.period.split("–"); return { label: j.org, note: j.client, from: yr(a), to: yr(z) || null }; }) },
        (i) => jobs[i].scrollIntoView({ block: "start", behavior: "smooth" }),
      );
      const wrap = el("div", "viz");
      wrap.append(chart, el("div", "viz-hint", "Tap a bar to jump to that job"));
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
      n.append(el("p", "lead", "Nights and weekends, mostly. All use synthetic data."));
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

      const show = (skill, found, chipNode) => {
        chipNode.closest(".group").after(detail);
        detail.hidden = false;
        detail.replaceChildren(el("h4", "", skill));
        if (found.length) {
          const tl = el("div", "tl");
          for (const f of found) {
            const r = el("div", "tl-item");
            r.append(el("div", "when", f.when), el("h3", "", f.title), el("p", "", f.what));
            tl.append(tap(r, `How did he use ${base(skill)} at ${f.title}?`));
          }
          detail.append(tl);
        } else detail.append(el("p", "", "Listed on his resume as something he knows and practises, without a single project named."));
        const more = el("button", "askmore", `How did he use ${base(skill)}? →`);
        more.type = "button";
        const slot = el("div", "story");
        slot.hidden = true;
        slot.dataset.topic = base(skill);
        more.onclick = () => askInto(slot, `Where and how has he used ${base(skill)}?`);
        detail.append(more, slot);
        detail.scrollIntoView({ block: "nearest", behavior: "smooth" });
      };
      const chip = (skill) => {
        const found = usedIn(skill);
        const b = el("button", "tag", skill);
        b.type = "button";
        if (found.length) b.append(el("span", "count", String(found.length)));
        b.onclick = () => {
          groups.querySelectorAll(".tag.on").forEach((x) => x.classList.remove("on"));
          b.classList.add("on");
          show(skill, found, b);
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
function showLocal(key) {
  if (shown[key]?.isConnected) {
    const n = shown[key];
    n.scrollIntoView({ block: "start", behavior: "smooth" });
    n.classList.remove("flash");
    void n.offsetWidth;
    n.classList.add("flash");
    return;
  }
  const item = LOCAL[key];
  const q = addUser(item.q);
  const a = addBot();
  item.render(a);
  shown[key] = q;
  focusOn(q, a);
  history.push({ role: "user", content: item.q }, { role: "assistant", content: `(The page showed the visitor the "${key}" section of the profile.)` });
}

// ---------- AI ----------
// Streams one answer into `target`. Returns true when an answer arrived.
async function stream(text, target, useMode, onGrow) {
  // A job post or a problem is what the rest of the conversation is about, so
  // it is pinned: history trimming never drops it (see limits.js).
  const question = { role: "user", content: text, pinned: useMode === "fit" || useMode === "deploy" };
  busy = true;
  send.disabled = true;
  document.body.classList.add("busy");
  target.classList.add("typing");
  let answer = "";
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: fitHistory([...history, question]), mode: useMode, audience }),
    });
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({}));
      throw new Error(res.status === 429 ? err.error : "");
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      answer += dec.decode(value, { stream: true });
      renderAnswer(target, answer, false);
      onGrow?.();
    }
    const clean = renderAnswer(target, answer, true);
    if (!clean) throw new Error("");
    history.push(question, { role: "assistant", content: clean });
    return true;
  } catch (e) {
    target.classList.add("error");
    target.textContent = e.message || "Wingman is taking a nap. The section buttons still work without him.";
    return false;
  } finally {
    target.classList.remove("typing");
    busy = false;
    send.disabled = false;
    document.body.classList.remove("busy");
    onGrow?.();
  }
}

// Answer at the end of the conversation.
async function ask(text, useMode = mode) {
  if (!text.trim()) return;
  if (busy) return nudge();
  const q = addUser(text);
  const bot = addBot();
  focusOn(q, bot);
  await stream(text, bot, useMode, fit);
}

// Answer inside the card the visitor is looking at.
async function askInto(slot, text, showQuestion = true, label = text) {
  if (busy) return nudge();
  slot.hidden = false;
  slot.querySelector(".followup")?.remove();
  // Clear an earlier failed attempt (its question and error), keeping good answers.
  for (const bad of slot.querySelectorAll(".story-a.error")) {
    if (bad.previousElementSibling?.classList.contains("story-q")) bad.previousElementSibling.remove();
    bad.remove();
  }
  const q = showQuestion ? slot.appendChild(el("div", "story-q", label)) : slot.parentElement;
  const a = slot.appendChild(el("div", "story-a"));
  q.scrollIntoView({ block: "start", behavior: "smooth" });
  const ok = await stream(text, a, "chat");
  if (slot.querySelector(".story-a:not(.error)")) {
    // Reply to this story from the main input. Selected text is quoted.
    const f = el("button", "followup", "↩ Follow up");
    f.type = "button";
    f.title = "Select some text first to quote it";
    f.onmousedown = (e) => e.preventDefault(); // keep the selection
    f.onclick = () => {
      const sel = getSelection();
      const picked = sel && !sel.isCollapsed && slot.contains(sel.anchorNode);
      setReply(slot, picked ? sel.toString().trim().replace(/\s+/g, " ").slice(0, 200) : "");
    };
    slot.append(f);
  }
  return ok;
}
// "Get the story" button plus the slot its answer opens in. A second tap hides it.
function storyButton(label, question, fallback, topic) {
  const wrap = el("div", "storybox");
  const b = el("button", "askmore", label);
  b.type = "button";
  const slot = el("div", "story");
  slot.hidden = true;
  slot.dataset.topic = topic;
  const sync = () => {
    if (slot.hidden && replyTo?.slot === slot) setReply(null);
    b.textContent = slot.hidden ? label : "Hide the story";
    wrap.closest(".card")?.classList.toggle("open", !slot.hidden);
  };
  b.onclick = () => {
    if (!slot.querySelector(".story-a:not(.error)")) {
      if (busy) return nudge();
      slot.replaceChildren();
      askInto(slot, question, false)?.then((ok) => { if (ok || !fallback) return;
        const stand = el("div", "story-a");
        stand.append(fallback());
        slot.replaceChildren(stand);
      });
    } else slot.hidden = !slot.hidden;
    sync();
  };
  wrap.append(b, slot);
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
  head.append(el("span", "", "↩ Following up on"), el("strong", "", slot.dataset.topic || "this story"), x);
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
input.addEventListener("input", grow);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  if (busy) return nudge();
  input.value = "";
  grow();
  if (replyTo) {
    const { slot, quote } = replyTo;
    setReply(null);
    if (slot.isConnected) {
      const sent = `${quote ? `About this part of your answer: "${quote}"\n` : ""}Follow-up on ${slot.dataset.topic}: ${text}`;
      return void askInto(slot, sent, true, text);
    }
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
    document.querySelectorAll("[data-audience]").forEach((x) => x.classList.toggle("on", x === b));
  } else if (b.dataset.local) showLocal(b.dataset.local);
  else if (b.dataset.ask) ask(b.dataset.ask, b.dataset.mode || "chat");
  else if (b.dataset.mode) setMode(b.dataset.mode);
});

// Opening message
addEventListener("resize", fit);
const hello = addBot();
document.querySelector(".main").classList.remove("started");
renderAnswer(hello, `${profile.fde.summary}\n\nI'm **Wingman**, the AI that has sat next to him through ${profile.years} years of projects. I'll talk him up, but I won't lie for him. Ask about a project, hand over a problem you'd want him on, or tap a button below.`);
