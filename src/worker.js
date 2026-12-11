// Chat relay for vinothshanmugam.xyz.
// The page never sees the OpenRouter key: it lives here as a Worker secret.
// This file is the HTTP side only: who may call, how often, and the relay.
// What Wingman is told lives in framing.js; reading his reply in sse.js.
import profile from "../public/profile.json" with { type: "json" };
import { fitHistory } from "../public/limits.js";
import { DEMO_ANSWER, frameRequest } from "./framing.js";
import { textOnly } from "./sse.js";

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });

// The largest request body read. A full conversation is at most 16,000
// characters (limits.js); this leaves room for JSON and non-Latin text.
const MAX_BODY = 100_000;
// How long OpenRouter gets to start answering.
const UPSTREAM_WAIT_MS = 20_000;

// Reads the JSON body, refusing one that is too large before parsing it.
// Returns { body } or { status } for the refusal.
async function readBody(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY) return { status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };
  const dec = new TextDecoder();
  let raw = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return { status: 413 };
    }
    raw += dec.decode(value, { stream: true });
  }
  try {
    return { body: JSON.parse(raw + dec.decode()) };
  } catch {
    return { status: 400 };
  }
}

// One rate-limit bucket per visitor. A home or phone on IPv6 owns a whole /64
// (2^64 addresses), so IPv6 is keyed by that prefix, not the full address.
export function limiterKey(ip) {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? [] : Array(Math.max(0, 8 - h.length - t.length)).fill("0");
  return [...h, ...zeros, ...t].slice(0, 4).join(":");
}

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

// True when the request says it comes from a page on this site. A missing or
// unparseable Origin (for example the literal "null") is not. This stops
// other websites from using the endpoint in their visitors' browsers; a
// script can forge the header, which is what the rate limit and the spend
// cap on the key are for.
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
    const key = limiterKey(request.headers.get("CF-Connecting-IP") || "unknown");
    const { success } = await env.CHAT_LIMITER.limit({ key });
    if (!success) return json(429, { error: "Slow down a little and try again in a minute." });
  }

  const { body, status } = await readBody(request);
  if (status) return json(status, { error: status === 413 ? "That message is too long." : "Bad request." });
  const messages = validate(body);
  if (!messages) return json(400, { error: "Bad request." });
  if (!env.OPENROUTER_API_KEY) return demoStream(DEMO_ANSWER);
  const framed = frameRequest({ profile, messages, mode: body.mode, audience: body.audience });

  const unavailable = () => json(502, { error: "Wingman is unavailable right now." });
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), UPSTREAM_WAIT_MS);
  let upstream;
  try {
    upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal: waiting.signal,
    headers: {
      authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      "content-type": "application/json",
      "HTTP-Referer": "https://vinothshanmugam.xyz",
      "X-Title": "vinothshanmugam.xyz",
    },
    body: JSON.stringify({
      model: env.MODEL,
      stream: true,
      max_tokens: framed.maxTokens,
      temperature: 0.6,
      reasoning: { enabled: false },
      messages: framed.messages,
    }),
    });
  } catch (e) {
    console.error("openrouter unreachable", String(e).slice(0, 300));
    return unavailable();
  } finally {
    clearTimeout(timer);
  }

  if (!upstream.ok || !upstream.body) {
    console.error("openrouter", upstream.status, (await upstream.text()).slice(0, 300));
    return unavailable();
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
