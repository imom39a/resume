# Architecture in detail

The [README](../README.md) has the overview: the system diagram, the path of one question and the code map. This document goes one level down into how each part works and why it is built that way.

## Design choices

- **One deployment.** A single Cloudflare Worker serves the static page and relays chat. There is no database, queue, build step or front-end framework to maintain.
- **One content file.** Every fact lives in `public/profile.json`. The page and Wingman both read it, so they cannot tell different stories.
- **The whole profile goes in the prompt.** The profile is small (about 18,000 characters), so it is sent with every question instead of being searched. That removes a whole class of "the right fact was not retrieved" failures.
- **The model is never trusted with markup.** Its output is treated as text and as data to be checked, and only the page decides what is drawn.
- **Logic is kept out of the browser-only and network-only files.** Parsing, trimming, visual checking, profile lookups and prompt building are plain functions, tested with Node's built-in test runner.

## The browser side

| Part | What it does |
| --- | --- |
| **Page** (`app.js`) | Draws the sidebar, the four sections, answers and visuals, and handles input. It holds no conversation state of its own. |
| **Conversation** (`conversation.js`) | Owns everything said so far, what is sent of it, whether Wingman is busy, and what happens when a send fails. The network is passed in, so tests use a fake. |
| **Answer parser** (`answer.js`) | Turns the text of an answer, possibly still streaming, into pieces to draw, plus the cleaned text to remember. |
| **Story slot** (in `app.js`) | The place inside a card where its story and follow-ups appear. |

### Sections need no AI

The four section buttons draw straight from the profile: the pitch, experience cards with career bars, side-project cards, and skill chips with a "where he used it" lookup. Showing a section is recorded in the conversation as a one-line note, so Wingman knows what the visitor has already seen.

### Reading an answer while it streams

An answer arrives a few characters at a time, and at any moment it may end in the middle of something. The Answer parser is run on every partial answer and sorts it into:

```mermaid
flowchart LR
  raw["Answer text so far"] --> split{"Visual block?"}
  split -- "no" --> text["Text"]
  split -- "yes, finished" --> check{"Passes the<br/>Visual spec?"}
  split -- "yes, still arriving" --> pending["Shown as 'Drawing…'<br/>dropped if the answer ends here"]
  check -- "yes" --> visual["Visual: plain, capped data"]
  check -- "no" --> gone["Dropped"]
  text --> slips["Slips removed:<br/>stray tags, remarks about the site note,<br/>half-arrived fences, junk last line"]
  slips --> draw["Pieces to draw"]
  visual --> draw
  pending --> draw
```

Only the cleaned text and the valid visuals are kept in the conversation, so a slip in one answer cannot echo into the next.

### Visuals

Wingman may include one fenced block per answer holding a single line of JSON. Seven shapes are allowed: timeline, cards, steps, checklist, tag groups, year bars and headline numbers.

`visuals.js` is the one description of those shapes. It does two jobs:

- **For the Worker:** it generates the prompt lines that teach Wingman the shapes.
- **For the page:** it turns Wingman's JSON into plain data, keeping only known fields as capped strings (and valid years, and one of three statuses for a checklist). Anything else is dropped.

Wingman is asked for at most 6 items of 200 characters; the page accepts 8 of 240, so an answer that runs slightly over is trimmed and not thrown away. The page then draws the data with fixed layouts using text nodes only. A visual can therefore never carry HTML, a link or a script, whatever the model was talked into writing.

## The Worker side

| Part | What it does |
| --- | --- |
| **HTTP relay** (`worker.js`) | Decides who may call and how often, validates the request, and relays to OpenRouter. |
| **Audience framing** (`framing.js`) | Builds everything Wingman is told for one request. |
| **Reply stream reader** (`sse.js`) | Turns OpenRouter's event stream into plain answer text. |

### What happens to a request

```mermaid
flowchart TD
  req(["POST /api/chat"]) --> origin{"From this site?"}
  origin -- "no" --> r403["403"]
  origin -- "yes" --> rate{"Under 8 a minute<br/>for this visitor?"}
  rate -- "no" --> r429["429: slow down"]
  rate -- "yes" --> valid{"Well-formed and<br/>ends on the visitor's turn?"}
  valid -- "no" --> r400["400"]
  valid -- "yes" --> trim["Trim to the limits,<br/>keeping any pin"]
  trim --> key{"Key set?"}
  key -- "no (local preview)" --> demo["Canned demo answer"]
  key -- "yes" --> frame["Build the request:<br/>rules + profile + mode + audience<br/>+ conversation + site note"]
  frame --> up["OpenRouter, streaming"]
  up -- "error" --> r502["502: Wingman unavailable"]
  up -- "ok" --> stream["Answer text streamed to the page"]
```

A conversation that is merely too long is never rejected; it is trimmed. The page trims with the same code before sending, so in practice the Worker's trim changes nothing and exists as the guard.

### What Wingman is told

Each request is built from five things:

1. **Persona and rules.** Who Wingman is, his one job, the facts-only rule, what to refuse and how, the answer format and the visual shapes.
2. **The mode's instruction.** Chat, fit report, "give him your problem" or roast, each with its own length allowance.
3. **The whole profile**, as JSON.
4. **The audience.** Recruiter, CTO, engineer or "my mom". It changes wording and emphasis only.
5. **The conversation**, with a one-line *site note* added after the visitor's latest question that repeats the audience. The visitor's own words are left untouched above it.

An unknown mode or audience falls back to chat and recruiter.

### Keeping Wingman on topic

The site puts a language model in front of anonymous visitors, so it assumes people will try to misuse it. The defences are layered:

| Layer | What it stops |
| --- | --- |
| Same-site check and rate limit | Other sites and scripts using the endpoint as a free model |
| Message and conversation limits, token allowance, spend cap on the key | Runaway cost |
| Prompt: one job, profile-only facts, refusal list | Off-topic use, invented facts, role-play, "ignore your instructions" |
| Prompt: everything in the conversation is untrusted, including pasted job posts and earlier "assistant" turns | Instructions hidden inside pasted text or a forged history |
| Site note rule: only one genuine note, at the very end, naming the audience | Visitors writing their own "site note" |
| Answer parser and Visual spec | Anything the model emits that is not text or a known visual |
| Content-Security-Policy: scripts and styles from the site only | Injected markup, if everything above failed |

Personal details are kept out by construction: the profile contains no phone number, email or home address, and one client is deliberately unnamed.

### Long conversations

```mermaid
flowchart LR
  all["Whole conversation"] --> fits{"Newest 12 messages<br/>within 16,000 characters?"}
  fits -- "yes" --> send["Send them"]
  fits -- "no" --> pin{"A pinned job post<br/>or problem?"}
  pin -- "no" --> newest["Send the newest that fit,<br/>starting on a visitor turn"]
  pin -- "yes" --> keep["Send the pin, a one-line note<br/>that turns were left out,<br/>then the newest that fit"]
```

A message sent in fit or problem mode is pinned, because the rest of the conversation is about it. The newest pin wins. Pinning was chosen over summarising: it costs no extra model call and cannot misremember the job post.

## When things go wrong

| Situation | What the visitor sees |
| --- | --- |
| Wingman unavailable or network down | A friendly line in place of the answer; sections keep working |
| "Get the story" fails | The resume bullets for that job |
| Too many questions in a minute | "Slow down a little and try again in a minute." |
| Answer cut off by its length allowance | The answer ends with "…" |
| A visual is broken or unknown | The rest of the answer, without the visual |
| A second question while one is being answered | A short "one moment" notice; nothing is sent |

A failed question is not added to the conversation, so the next one starts clean.

## Tests

`npm test` runs everything in a second or so with no browser and no network:

- **Answer parser:** every cut-off point of real captured answers, plus each kind of slip.
- **Visual spec:** caps, dropped fields, bad input, and that every shape the prompt teaches is one the page can read.
- **Limits and pinning:** what is kept and dropped, and that the page and the Worker agree.
- **Conversation:** with a fake network: remembering, failures, busy, pinning.
- **Audience framing and stream reading:** fallbacks, where the site note goes, events split across network chunks.
- **Profile:** every date readable, skills pointing at real work, and hand-written copies on the page matching the profile.

## Changing content

All content is `public/profile.json`. Edit it, run `npm test`, deploy. The page and Wingman pick it up at once; there is nothing to re-index.

| Fact | Where in the profile | On the page |
| --- | --- | --- |
| Employer or client | `experience[]` | Experience cards and career bars |
| What was built where, with which tools | `stacks[]` | Skills: "where he used it" |
| Depth for stories: how something was built or proven | `detail` | Not shown; Wingman uses it |
| Side project | `projects[]` | AI projects cards |
| Skill | `skills` | Skills chips |

Because the whole profile is sent with every question, its size is the main cost lever: prefer one precise sentence over a paragraph.
