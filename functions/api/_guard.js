// Shared hardening for the API proxies (RISK_REVIEW R6).
// Leading underscore → Cloudflare Pages does NOT treat this as a route.
//
// Layers (each degrades gracefully when its config is absent, so landing this
// never breaks the live deploy — turn each on by setting the env/binding):
//   • Origin allow-list   — set ALLOWED_ORIGINS (comma-separated). Until then,
//                           CORS stays open ("*") as before.
//   • Body-size cap        — always on (MAX_BODY_BYTES).
//   • Per-IP rate limit    — always on in memory; a KV namespace bound as
//                           RATE_LIMIT also counts across servers.
//   • Model allow-list     — per-proxy; env override via ALLOWED_MODELS.
//   • Shared secret        — set PROXY_SECRET to require an x-proxy-token header.

export const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MB — one high-res page + prompt
const RATE_LIMIT_MAX = 60; // requests per window per IP
const RATE_LIMIT_WINDOW = 60; // seconds

function allowedOrigins(env) {
  return (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Canonical host[:port] — lowercased, scheme + trailing slash stripped — so a
// configured "nyarlathotep-a6o.pages.dev" matches the browser's scheme-prefixed
// Origin header "https://nyarlathotep-a6o.pages.dev". (Browsers always send the full
// origin, so an exact match against a bare host silently 403s — hence this.)
function canonicalHost(o) {
  return (o || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

// True if the request Origin matches any allow-list entry. Entries may be a full
// origin, a bare host, or a "*.example.com" suffix wildcard (opt-in — handy for
// Cloudflare Pages preview deployments).
function originMatches(origin, allow) {
  const host = canonicalHost(origin);
  if (!host) return false;
  return allow.some((entry) => {
    const e = canonicalHost(entry);
    if (e.startsWith("*."))
      return host === e.slice(2) || host.endsWith(e.slice(1));
    return host === e;
  });
}

export function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allow = allowedOrigins(env);
  const headers = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-proxy-token",
    Vary: "Origin",
  };
  if (allow.length === 0) {
    headers["Access-Control-Allow-Origin"] = "*"; // not configured → open (legacy)
  } else if (origin && originMatches(origin, allow)) {
    headers["Access-Control-Allow-Origin"] = origin; // reflect full origin (CORS needs the scheme)
  }
  // else: no ACAO header → the browser blocks a cross-origin response.
  return headers;
}

function originAllowed(request, env) {
  const allow = allowedOrigins(env);
  if (allow.length === 0) return true; // not configured → allow (other guards apply)
  return originMatches(request.headers.get("Origin"), allow);
}

export function json(status, obj, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });
}

// Headers for an answer of the service behind a proxy. Retry-After must go
// through: without it the browser cannot know how long a rate limit lasts.
export function answerHeaders(resp, cors) {
  const wait = resp.headers.get("Retry-After");
  return {
    "Content-Type": "application/json",
    ...(wait ? { "Retry-After": wait } : {}),
    ...cors,
  };
}

function secretOk(request, env) {
  if (!env.PROXY_SECRET) return true; // not configured → no secret required
  return request.headers.get("x-proxy-token") === env.PROXY_SECRET;
}

// Requests per IP, counted in the memory of this server. KV alone cannot stop a
// burst: it takes one write a second for a key. Measured on the live page
// 2026-12-30: 90 requests in 4 seconds, all let through, and KV had counted 4.
const seen = new Map();

function countHere(ip, now) {
  if (seen.size > 5000) for (const [k, v] of seen) if (v.reset <= now) seen.delete(k);
  let s = seen.get(ip);
  if (!s || s.reset <= now) seen.set(ip, (s = { count: 0, reset: now + RATE_LIMIT_WINDOW }));
  if (s.count >= RATE_LIMIT_MAX) return s.reset - now;
  s.count++;
  return 0;
}

// Fixed-window per-IP limiter: this server's memory first, then KV (if bound),
// which other servers see too. Returns the seconds to wait, 0 = not limited.
async function rateLimited(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const wait = countHere(ip, Math.floor(Date.now() / 1000));
  if (wait) return wait;
  const kv = env.RATE_LIMIT;
  if (!kv) return 0;
  // KV fails once its free 1,000 writes a day are used up, or with two writes to
  // one key in a second. Go on with the count above then: a day without OCR is worse.
  try {
    return await countInKv(ip, kv);
  } catch (e) {
    console.warn("RATE_LIMIT storage failed, only this server counts:", e.message);
    return 0;
  }
}

async function countInKv(ip, kv) {
  const key = `rl:${ip}`;
  const now = Math.floor(Date.now() / 1000);
  let count = 0;
  let reset = now + RATE_LIMIT_WINDOW;
  const raw = await kv.get(key);
  if (raw) {
    try {
      const p = JSON.parse(raw);
      if (p.reset > now) {
        count = p.count;
        reset = p.reset;
      }
    } catch {
      /* corrupt entry → treat as fresh window */
    }
  }
  if (count >= RATE_LIMIT_MAX) return reset - now;
  await kv.put(key, JSON.stringify({ count: count + 1, reset }), {
    expirationTtl: RATE_LIMIT_WINDOW + 5,
  });
  return 0;
}

async function readCappedBody(request) {
  const cl = Number(request.headers.get("Content-Length") || "0");
  if (cl && cl > MAX_BODY_BYTES) return { tooLarge: true };
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return { tooLarge: true };
  return { body };
}

/**
 * Run the shared guard pipeline. On success returns { cors, body }.
 * On rejection returns { error: Response } — return it directly from the proxy.
 * `defaultModels` is the per-proxy allow-list (overridable via env.ALLOWED_MODELS).
 * Omit it (Vision) to skip model checking.
 */
export async function guard(request, env, defaultModels) {
  const cors = corsHeaders(request, env);
  if (!originAllowed(request, env))
    return { error: json(403, { error: "Origin not allowed" }, cors) };
  if (!secretOk(request, env))
    return { error: json(401, { error: "Unauthorized" }, cors) };
  const wait = await rateLimited(request, env);
  if (wait)
    return {
      error: json(429, { error: "Rate limit exceeded. Try again shortly." }, {
        ...cors,
        "Retry-After": String(wait),
      }),
    };

  const { body, tooLarge } = await readCappedBody(request);
  if (tooLarge) return { error: json(413, { error: "Request too large" }, cors) };

  if (defaultModels) {
    const allow = env.ALLOWED_MODELS
      ? env.ALLOWED_MODELS.split(",").map((s) => s.trim()).filter(Boolean)
      : defaultModels;
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return { error: json(400, { error: "Invalid JSON body" }, cors) };
    }
    if (parsed.model && !allow.includes(parsed.model))
      return {
        error: json(400, { error: `Model not allowed: ${parsed.model}` }, cors),
      };
  }

  return { cors, body };
}
