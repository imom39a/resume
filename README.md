# vinothshanmugam.xyz: a resume that talks back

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
    relay["HTTP relay<br/>same-site check, rate limit"]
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

- **One content file.** `public/profile.json` holds every fact. The page draws its sections from it, and Wingman is handed the whole file with every question. Nothing else knows any facts.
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
  Note over W: same-site check, rate limit,<br/>validate, trim again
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

**Visuals are data, never markup.** Wingman may include a fenced block with one line of JSON describing a timeline, cards, steps, a checklist, tag groups, year bars or headline numbers. The page checks that JSON against the Visual spec, keeps only known fields as capped plain strings, and draws it with fixed layouts using text nodes only. Unknown shapes and broken JSON are dropped. Every item is tappable to ask a follow-up about it.

**Stories and follow-ups stay in place.** "Get the story" on a card asks Wingman and shows the answer inside that card, so the visitor does not lose their place. A follow-up is typed in the one main input and answered in the same card.

**Long conversations keep working.** At most 12 messages and 16,000 characters are sent, newest first. A job post or problem is *pinned*: it is always kept, with a one-line note marking the turns that were left out. The page and the Worker share the same trimming code.

**Streaming is cleaned as it arrives.** The Answer parser decides, for every partial answer, what is text, what is a finished visual, what is a visual still arriving, and what is a slip to discard (a stray tag, a remark about its own instructions, a junk last line).

**Abuse and cost are bounded.** Requests must come from the site itself, each visitor gets 8 questions a minute, every answer has a token allowance, the model is a small fast one, and the OpenRouter key has a monthly spend cap. A strict Content-Security-Policy allows scripts and styles from the site only.

**It degrades gracefully.** If Wingman is unavailable, the sections still work, story buttons fall back to the resume bullets, and the visitor sees a friendly line rather than an error.

## Code map

```mermaid
flowchart TD
  subgraph page["Browser: public/"]
    app["app.js<br/>drawing and input"]
    conversation["conversation.js"]
    answer["answer.js<br/>Answer parser"]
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

Files under `public/` are served to browsers. The shared ones are also imported by the Worker, so the page and the Worker cannot disagree about limits, visual shapes or dates. Everything except `app.js` and `worker.js` is plain logic with no browser or network in it, and is covered by tests.

| Part | File |
| --- | --- |
| Content | `public/profile.json` |
| Page: drawing and input | `public/index.html`, `public/app.js`, `public/styles.css` |
| Conversation: history, busy, failed sends | `public/conversation.js` |
| Answer parser: text, visuals, slips | `public/answer.js` |
| Visual spec: shapes and caps, for prompt and page | `public/visuals.js` |
| Profile queries: dates, where a skill was used | `public/queries.js` |
| Limits and pinning | `public/limits.js` |
| Site note wording | `public/site-note.js` |
| HTTP relay: who may call, how often | `src/worker.js` |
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

Edit `public/profile.json`, run `npm test`, then deploy. The page and Wingman both read that file, so there is nothing else to update.
