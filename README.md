# vinothshanmugam.xyz

Vinoth's profile site with an AI guide. One Cloudflare Worker serves the static page and relays chat to OpenRouter.

## Where things live

| Thing | Where |
| --- | --- |
| All profile content (page and bot) | `public/profile.json` |
| Page | `public/index.html`, `styles.css`, `app.js` |
| Chat relay, prompts, limits | `src/worker.js` |
| OpenRouter key | Cloudflare Worker secret `OPENROUTER_API_KEY` (never in this folder's public files) |
| Model choice | `MODEL` in `wrangler.toml` |
| Source resumes (not published) | `private/` (git-ignored) |

There is no database. Chats are not stored.

## Change the content

Edit `public/profile.json`, then deploy. The page and the bot both read it.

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
