# vinothshanmugam.xyz

Vinoth's profile site with Wingman, an AI that answers questions about his work. One Cloudflare Worker serves the static page and relays chat to OpenRouter.

How it works end to end, with diagrams, and how new content gets in: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Where things live

| Thing | Where |
| --- | --- |
| All profile content (page and Wingman) | `public/profile.json` |
| Page | `public/index.html`, `styles.css`, `app.js` (drawing and input only) |
| Conversation: history, busy, failed sends | `public/conversation.js` |
| Answer parser: text, visuals, slips | `public/answer.js` |
| Visual spec: shapes and caps, for prompt and page | `public/visuals.js` |
| Profile queries: dates, where a skill was used | `public/queries.js` |
| Request limits and pinning | `public/limits.js` |
| Site note wording | `public/site-note.js` |
| HTTP relay: who may call, how often | `src/worker.js` |
| What Wingman is told: persona, rules, modes, audiences | `src/framing.js` |
| Reading Wingman's reply stream | `src/sse.js` |
| Tests (`npm test`, no browser needed) | `test/` |
| Words used in this project | `GLOSSARY.md` |
| OpenRouter key | Cloudflare Worker secret `OPENROUTER_API_KEY` (never in this repository) |
| Model choice | `MODEL` in `wrangler.toml` |
| Source resumes (not published) | `private/` (git-ignored) |

Files under `public/` are served to browsers. Several are also imported by the Worker, so the page and the Worker cannot disagree.

There is no database. Chats are not stored.

## Change the content

Edit `public/profile.json`, then deploy. The page and the bot both read it.

## Test

```bash
npm test
```

## Preview

```bash
npm run dev
```

Opens on http://localhost:8788. With no `.dev.vars` file the bot runs in demo mode and costs nothing.

## Deploy

```bash
npx wrangler login
```

```bash
npx wrangler secret put OPENROUTER_API_KEY
```

```bash
npm run deploy
```

Then attach `vinothshanmugam.xyz` to the Worker under Settings → Domains & Routes, and remove the old redirect to `home.vinothshanmugam.xyz`.
