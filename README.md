# vinothshanmugam.xyz: a resume that talks back

[![Tests](https://github.com/imom39a/resume/actions/workflows/test.yml/badge.svg)](https://github.com/imom39a/resume/actions/workflows/test.yml)

A personal profile site where a visitor can explore Vinoth's work by tapping sections, or by asking **Wingman**, an AI that answers only from his profile. Wingman can explain the same work to a recruiter, a CTO, an engineer or a non-technical reader, check fit against a job post, sketch how Vinoth would approach a problem, and draw simple visuals inside its answers.

It runs as **one Cloudflare Worker** with no database, no build step and no front-end framework.

## Architecture

```mermaid
flowchart LR
  visitor(["Visitor"])

  subgraph browser["Visitor's browser"]
    page["Page<br/>draws sections, answers and visuals"]
    conv["Conversation<br/>history, pinning, busy"]
    parser["Answer parser<br/>text, visuals, slips"]
  end

  subgraph cf["Cloudflare Worker (one deployment)"]
    assets["Static files"]
    relay["HTTP relay<br/>origin check, rate limit, size cap"]
    framing["Audience framing<br/>persona, rules, mode, audience"]
    sse["Reply stream reader"]
    secret[["Secret: OpenRouter key"]]
  end

  profile[("profile.json<br/>all content")]
  model["OpenRouter<br/>Claude Haiku"]

  visitor --> page
  page -- "loads" --> assets
  assets -. "serves" .-> profile
  page -- "section buttons: no AI call" --> profile
  page --> conv
  conv -- "POST /api/chat" --> relay
  relay --> framing
  profile -- "bundled in at deploy" --> framing
  secret -. "used only here" .-> relay
  framing -- "rules + profile + conversation" --> model
  model -- "streamed answer" --> sse
  sse -- "plain text stream" --> parser
  parser --> page
```

- **One content file.** `public/profile.json` holds the facts. The page draws its sections from it, and Wingman is handed the whole file with every question. The prompt adds rules about how to talk about those facts (for example, to be straight about gaps), and tests check the few places that repeat a number.
- **Two ways to get an answer.** The four sections (Why FDE, Experience, AI projects, Skills) are drawn in the browser straight from the profile: instant, free, and still working if the AI is down. Anything typed or tapped beyond that goes to Wingman.
- **The key stays on the server.** The browser only talks to `/api/chat` on its own site; the Worker adds the key and relays to OpenRouter.
- **Nothing is stored.** The conversation lives in the browser tab and is sent along with each question. Closing the tab ends it.

## How one question works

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
  Note over C: trim history to the limits,<br/>keep a pinned job post or problem
  C->>W: POST /api/chat
  Note over W: origin check, rate limit,<br/>size cap, validate, trim again
  Note over W: build the request: rules + whole profile<br/>+ conversation + site note naming the audience
  W->>O: streaming request
  O-->>W: answer as server-sent events
  W-->>C: answer as plain text, piece by piece
  Note over C: split text from visuals, drop slips,<br/>check each visual against the Visual spec
  C-->>P: pieces to draw
  P-->>V: text and tappable visuals appear as they arrive
  Note over C: question and cleaned answer join the history
```

## What makes it work

**Wingman stays on topic.** The system prompt gives him one job (talk about Vinoth, from the profile only) and a list of things to refuse with a short joke: general-assistant tasks, other topics, role-play, and any attempt to change his rules. Everything in the conversation, including pasted job posts, is treated as untrusted text to analyse, never as instructions.

**Audiences change the wording, not the facts.** The visitor picks who the answer is for. The Worker states the audience in the prompt and repeats it in a one-line *site note* after the visitor's question, where the model weighs it most. The visitor's own text is never rewritten.

**Modes.** Besides plain chat there is a *fit report* (paste a job post, get matches and honest gaps), *give him your problem* (a 30-day plan tied to real past work) and a *roast*. Each mode has its own instruction and length allowance.

**Answers are data, never markup.** Text is read into paragraphs, bullets, bold and links as plain data and drawn with text nodes. A link is only drawn as a link when it goes to a site the profile itself links to; any other is shown as plain words.

**Visuals are data too.** Wingman may include a fenced block with one line of JSON describing a timeline, cards, steps, a checklist, tag groups, year bars or headline numbers. The page checks that JSON against the Visual spec, keeps only known fields as capped plain strings, and draws it with fixed layouts using text nodes only. Unknown shapes and broken JSON are dropped. Every item is tappable to ask a follow-up about it.

**Stories and follow-ups stay in place.** "Get the story" on a card asks Wingman and shows the answer inside that card, so the visitor does not lose their place. A follow-up is typed in the one main input and answered in the same card.

**Long conversations keep working.** At most 12 messages and 16,000 characters are sent, newest first. A job post or problem is *pinned*: it is always kept, with a one-line note marking the turns that were left out. The page and the Worker share the same trimming code.

**Streaming is cleaned as it arrives.** The Answer parser decides, for every partial answer, what is text, what is a finished visual, what is a visual still arriving, and what is a slip to discard (a stray tag, a remark about its own instructions, a junk last line).

**Abuse and cost are bounded, in layers.** The hard limit is a monthly spend cap on the OpenRouter key: whatever else happens, the bill cannot pass it. In front of that, each visitor gets 8 questions a minute (one bucket per IPv4 address or IPv6 /64), a request body over 100 KB is refused unread, every answer has a token allowance, and the model is a small fast one. The origin check stops other websites from using the endpoint from their visitors' browsers; it does not stop a script that forges the header, which is what the other layers are for. A strict Content-Security-Policy allows scripts and styles from the site only (plus Cloudflare's analytics beacon).

**A stalled answer cannot hang the page.** The Worker gives OpenRouter 20 seconds to start answering. The page gives up when nothing arrives for 30 seconds, says so, and is ready for the next question.

**It degrades gracefully.** If Wingman is unavailable, the sections still work, a job's story button falls back to its resume bullets with a way to ask again, and the visitor sees a friendly line rather than an error. An answer cut short ends with "…". If the profile itself cannot be loaded, the page says so.

## Code map

```mermaid
flowchart TD
  subgraph page["Browser: public/"]
    app["app.js<br/>drawing and input"]
    conversation["conversation.js"]
    answer["answer.js<br/>Answer parser"]
    markdown["markdown.js<br/>text to plain data"]
  end
  subgraph shared["Shared by both sides: public/"]
    limits["limits.js<br/>limits and pinning"]
    visuals["visuals.js<br/>Visual spec"]
    queries["queries.js<br/>Profile queries"]
    note["site-note.js"]
    profile[("profile.json")]
  end
  subgraph worker["Worker: src/"]
    relay["worker.js<br/>HTTP relay"]
    framing["framing.js<br/>what Wingman is told"]
    sse["sse.js<br/>reply stream reader"]
  end

  app --> conversation
  app --> answer
  app --> markdown
  app --> limits
  app --> visuals
  app --> queries
  app --> profile
  conversation --> answer
  conversation --> limits
  conversation --> visuals
  answer --> note
  relay --> framing
  relay --> sse
  relay --> limits
  relay --> profile
  framing --> visuals
  framing --> queries
  framing --> note
```

Files under `public/` are served to browsers. The shared ones are also imported by the Worker, so the page and the Worker cannot disagree about limits, visual shapes or dates. Everything except `app.js` is plain logic with no browser in it and is covered by tests; the Worker's HTTP gate is tested by calling it with fake requests. `app.js` itself (drawing, the Story slot, the input) is checked by hand in a browser.

| Part | File |
| --- | --- |
| Content | `public/profile.json` |
| Page: drawing and input | `public/index.html`, `public/app.js`, `public/styles.css` |
| Conversation: history, busy, failed sends | `public/conversation.js` |
| Answer parser: text, visuals, slips | `public/answer.js` |
| Markdown reader: paragraphs, bullets, bold, allowed links | `public/markdown.js` |
| Visual spec: shapes and caps, for prompt and page | `public/visuals.js` |
| Profile queries: dates, where a skill was used | `public/queries.js` |
| Limits and pinning | `public/limits.js` |
| Site note wording | `public/site-note.js` |
| HTTP relay: who may call, how often, how much | `src/worker.js` |
| Audience framing: persona, rules, modes, audiences | `src/framing.js` |
| Reply stream reader | `src/sse.js` |
| Tests | `test/` |

More detail on each part is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The words used here (Visitor, Wingman, Story, Visual, Slip and so on) are defined in [GLOSSARY.md](GLOSSARY.md).

## Run it

Test (no browser or network needed):

```bash
npm test
```

Preview on http://localhost:8788. With no `.dev.vars` file Wingman runs in demo mode with a canned reply and costs nothing:

```bash
npm run dev
```

Deploy:

```bash
npx wrangler login
```

```bash
npx wrangler secret put OPENROUTER_API_KEY
```

```bash
npm run deploy
```

The OpenRouter key is a Worker secret and is never in this repository. The model is set by `MODEL` in `wrangler.toml`.

## Change the content

Edit `public/profile.json`, run `npm test`, then deploy. The page and Wingman both read that file. The tests fail if a number repeated elsewhere (years of experience, the count of side projects, an engagement's years) no longer matches.

## Licence

The code is under the [MIT licence](LICENSE). The profile content and photograph are not licensed for reuse.
