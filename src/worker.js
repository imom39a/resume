// Chat relay for vinothshanmugam.xyz.
// The page never sees the OpenRouter key: it lives here as a Worker secret.
// This file is the HTTP side only: who may call, how often, and the relay.
// What Wingman is told lives in framing.js; reading his reply in sse.js.
import profile from "../public/profile.json";
import { fitHistory } from "../public/limits.js";
import { DEMO_ANSWER, frameRequest } from "./framing.js";
import { textOnly } from "./sse.js";

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

// Rejects malformed requests. A conversation that is merely too long is not
// rejected: its oldest turns are dropped so the chat keeps working.
function validate(body) {
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) return null;
  const messages = body.messages.slice(-50);
  for (const m of messages) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return null;
  }
  if (messages[messages.length - 1].role !== "user") return null;
  return fitHistory(messages);
}

const streamHeaders = {
  // octet-stream + no-transform: Cloudflare must not compress this stream.
  // Compressed (zstd) streams reached browsers cut off mid-answer.
  "content-type": "application/octet-stream",
  "cache-control": "no-store, no-transform",
  "x-content-type-options": "nosniff",
};

// Streams fixed text a few characters at a time, like a real answer.
function demoStream(text) {
  const enc = new TextEncoder();
  const words = text.split(/(?<= )/);
  return new Response(
    new ReadableStream({
      async start(c) {
        for (const w of words) {
          c.enqueue(enc.encode(w));
          await new Promise((r) => setTimeout(r, 30));
        }
        c.close();
      },
    }),
    { headers: streamHeaders },
  );
}

// True when the request comes from a page on this site. A missing or
// unparseable Origin (for example the literal "null") is not.
function sameSite(request) {
  try {
    return new URL(request.headers.get("Origin")).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function chat(request, env) {
  if (request.method !== "POST") return json(405, { error: "POST only" });

  if (!sameSite(request)) {
    return json(403, { error: "This endpoint only serves its own site." });
  }

  if (env.CHAT_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.CHAT_LIMITER.limit({ key: ip });
    if (!success) return json(429, { error: "Slow down a little and try again in a minute." });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Bad request." });
  }
  const messages = validate(body);
  if (!messages) return json(400, { error: "Bad request." });
  if (!env.OPENROUTER_API_KEY) return demoStream(DEMO_ANSWER);
  const framed = frameRequest({ profile, messages, mode: body.mode, audience: body.audience });

  const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      "content-type": "application/json",
      "HTTP-Referer": "https://vinothshanmugam.xyz",
      "X-Title": "vinothshanmugam.xyz",
    },
    body: JSON.stringify({
      model: env.MODEL || "anthropic/claude-haiku-5.5",
      stream: true,
      max_tokens: framed.maxTokens,
      temperature: 0.6,
      reasoning: { enabled: false },
      messages: framed.messages,
    }),
  });

  if (!upstream.ok || !upstream.body) {
    console.error("openrouter", upstream.status, (await upstream.text()).slice(0, 300));
    return json(502, { error: "Wingman is unavailable right now." });
  }
  return new Response(textOnly(upstream.body), { headers: streamHeaders });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/chat") return chat(request, env);
    return env.ASSETS.fetch(request);
  },
};
