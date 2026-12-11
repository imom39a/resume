# Architecture

How vinothshanmugam.xyz works end to end, and how new content gets into it.

The short version: **all content is one file, `public/profile.json`.** The page draws its sections from that file, and Wingman is handed the whole file with every question. There is no database, no search index and nothing stored about visitors. Changing content means editing that file and deploying.

## 1. The system at a glance

```mermaid
flowchart LR
  visitor(["Visitor"])

  subgraph browser["Visitor's browser"]
    page["Page<br/>index.html, app.js, styles.css"]
    conv["Conversation<br/>history, pinning, busy"]
    parser["Answer parser<br/>text, visuals, slips"]
  end

  subgraph cf["Cloudflare Worker (one deployment)"]
    assets["Static files<br/>everything under public/"]
    relay["HTTP relay<br/>same-site check, rate limit"]
    framing["Audience framing<br/>persona, rules, mode, audience"]
    sse["Reply stream reader"]
    secret[["Secret: OPENROUTER_API_KEY"]]
  end

  profile[("profile.json<br/>the single source of content")]
  openrouter["OpenRouter"]
  model["Claude Haiku"]

  visitor --> page
  page -- "loads files" --> assets
  assets -. "serves" .-> profile
  page -- "section buttons: no AI call" --> profile
  page --> conv
  conv -- "POST /api/chat" --> relay
  relay --> framing
  profile -- "bundled in at deploy" --> framing
  framing -- "prompt + conversation" --> openrouter
  secret -. "used only here" .-> relay
  openrouter --> model
  model -- "streamed answer" --> sse
  sse -- "plain text stream" --> parser
  parser --> page
```

Things worth noticing:

- **`profile.json` is read in two places.** The browser fetches it to draw the sections (Why FDE, Experience, AI projects, Skills) with no AI call. The Worker has a copy bundled in at deploy time and puts all of it into Wingman's instructions.
- **The key never leaves the Worker.** The page only ever talks to `/api/chat` on its own site.
- **Shared rules are shared files.** `limits.js`, `visuals.js`, `queries.js` and `site-note.js` live under `public/` and are imported by both the page and the Worker, so the two sides cannot disagree.

## 2. One question, end to end

```mermaid
sequenceDiagram
  autonumber
  actor V as Visitor
  participant P as Page
  participant C as Conversation
  participant W as Worker
  participant O as OpenRouter and model

  V->>P: types a question, or taps a chip, card or visual
  P->>C: send(text, mode, audience)
  Note over C: trims history to the limits,<br/>keeps a pinned job post or problem
  C->>W: POST /api/chat
  Note over W: same-site check, rate limit (8 a minute),<br/>validate, trim again
  Note over W: build the request: rules + whole profile.json<br/>+ conversation + site note naming the audience
  W->>O: streaming request
  O-->>W: answer as server-sent events
  W-->>C: answer as plain text, piece by piece
  Note over C: Answer parser splits text and visuals,<br/>drops slips, checks each visual against the Visual spec
  C-->>P: pieces to draw
  P-->>V: text and tappable visuals appear as they arrive
  Note over C: question and cleaned answer join the history
```

Where the answer is drawn depends on where the question came from: in the thread for typed questions, or inside the card for a story and its follow-ups. The request is the same either way.

## 3. How new content gets in

After an interview, the new facts go into `public/profile.json` and nowhere else.

```mermaid
flowchart TD
  interview(["Interview: new facts about the work"])
  filter{"Safe to publish?<br/>no client names under NDA, no internal<br/>system names, no phone or email"}
  drop["Left out or generalised"]
  edit["Edit public/profile.json"]
  test["npm test<br/>dates readable, skills point at real work,<br/>page and profile agree"]
  preview["npm run dev<br/>look at the sections locally"]
  push["Commit and push<br/>the history shows what changed and when"]
  deploy["npm run deploy"]

  subgraph live["Live within seconds"]
    pageSide["Page<br/>sections, counts, career bars, skill lookups"]
    wingman["Wingman<br/>the new facts are in his instructions<br/>on the very next question"]
  end

  interview --> filter
  filter -- "no" --> drop
  filter -- "yes" --> edit
  edit --> test
  test -- "fails" --> edit
  test -- "passes" --> preview
  preview --> push
  push --> deploy
  deploy --> pageSide
  deploy --> wingman
```

### Which part of the profile each kind of fact goes in

| New fact | Goes in | Shown on the page | Known to Wingman |
| --- | --- | --- | --- |
| A new employer or client | `experience[]` (org, client, role, period, place, summary, highlights) | Experience cards and career bars | Yes |
| What was built somewhere, and with which tools | `stacks[]` (where, what, when, from, to, tools) | Skills: "where he used it" | Yes |
| How a tool was actually used (the interview detail) | `detail` (per-role notes, tech notes) | No | Yes: this is the depth behind "Get the story" and follow-ups |
| A new side project | `projects[]` (name, tag, when, text, url, tools, from) | AI projects cards and the count | Yes, and the newest-first order is worked out for him |
| A new skill | `skills` (a group's `top` or `more` list) | Skills chips | Yes |
| The pitch, tagline, links, years | `fde`, `tagline`, `links`, `years` | Sidebar, hero, Why FDE | Yes |

Two rules of thumb:

- **Wingman sees every field** in the file, including ones the page does not draw. So depth that is too long for a card (how a tool was used, team size, how something was proven) goes under `detail`, and he will use it in stories and follow-ups.
- **A tool only shows under "where he used it" if it is in a `tools` list** of an engagement or side project. Adding a skill chip without that leaves it listed as "knows it, no project named".

### What does not need to change

- No code, for ordinary content. The page and the prompt both read the file.
- No re-indexing or training. Wingman has no memory of the old content: he reads the current file on every question.
- No key or settings change.

### What to keep an eye on

- **Size.** The whole profile is sent with every question. It is about 18,000 characters today; doubling it roughly doubles the cost of each answer. Prefer one precise sentence over a paragraph.
- **A new kind of content.** If the interview produces something that needs its own place on the page (for example a section of case studies), that needs a small change to `app.js` to draw it. Wingman would know about it without any code change.
- **Hand-written copies.** The static page repeats "sixteen years" in its headline and share text; a test fails if `profile.json` says something different.

## 4. Where each part lives

| Part | File |
| --- | --- |
| Content | `public/profile.json` |
| Page: drawing and input | `public/index.html`, `public/app.js`, `public/styles.css` |
| Conversation | `public/conversation.js` |
| Answer parser | `public/answer.js` |
| Visual spec | `public/visuals.js` |
| Profile queries | `public/queries.js` |
| Limits and pinning | `public/limits.js` |
| Site note wording | `public/site-note.js` |
| HTTP relay | `src/worker.js` |
| Audience framing (what Wingman is told) | `src/framing.js` |
| Reply stream reader | `src/sse.js` |
| Tests | `test/` |

The words used here (Visitor, Wingman, Story, Visual, Slip and so on) are defined in [GLOSSARY.md](../GLOSSARY.md).
