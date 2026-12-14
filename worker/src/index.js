// Shared builds API for Fishy's Field Guide. The static site stays on GitHub Pages; only listing,
// sharing, and deleting shared builds come here.
//
//   GET    /builds?before=<id>&q=<text>&minLevel=<n>&maxLevel=<n>   newest first, 24 per page
//   POST   /builds                        { code, outfit, name, author, turnstileToken }
//   DELETE /builds/<id>                   Authorization: Bearer <ADMIN_TOKEN>  (site owner only)
//
// Protections: Turnstile on every share, per-IP and site-wide daily limits, strict validation and
// canonical re-encoding of builds (see validate.js), parameterised SQL only, IPs stored as salted
// hashes, a body size cap, and CORS limited to the site's own origins. Visitors can only add builds;
// deleting needs the owner's ADMIN_TOKEN.

import knownIdSource from "./known-ids.json" with { type: "json" };
import {
  ValidationError, validateBuildCode, validateOutfit, cleanName, cleanAuthor, parseBlockedWords, knownIds, MAX_LEVEL
} from "./validate.js";

const KNOWN = knownIds(knownIdSource);
const PAGE_SIZE = 24;
const MAX_BODY_BYTES = 8_192;
const SEARCH_MAX_LENGTH = 40;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_ACTION = "share-build";

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "").split(",").map(origin => origin.trim()).filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const headers = { Vary: "Origin" };
  if (origin && allowedOrigins(env).includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    // DELETE is deliberately absent: only the owner deletes, from the command line, never from a page.
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return headers;
}

function json(request, env, status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env),
      ...extraHeaders
    }
  });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left, right) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index++) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

function publicRow(row) {
  return {
    id: row.id,
    code: row.code,
    outfit: JSON.parse(row.outfit),
    name: row.name,
    author: row.author,
    level: row.level,
    progression: row.progression,
    itemCount: row.item_count,
    createdAt: row.created_at
  };
}

const HIGHEST_LEVEL = Math.max(...Object.values(MAX_LEVEL));

// A level filter value, or null when it is missing or not a sensible level.
function levelParam(url, name) {
  const text = url.searchParams.get(name);
  if (!text || !/^\d{1,4}$/.test(text)) return null;
  const level = Number(text);
  return level >= 1 && level <= HIGHEST_LEVEL ? level : null;
}

async function listBuilds(request, env, url) {
  const before = Number(url.searchParams.get("before"));
  const query = (url.searchParams.get("q") || "").normalize("NFKC").trim().slice(0, SEARCH_MAX_LENGTH);
  const conditions = [];
  const values = [];
  if (Number.isSafeInteger(before) && before > 0) { conditions.push("id < ?"); values.push(before); }
  let minLevel = levelParam(url, "minLevel");
  let maxLevel = levelParam(url, "maxLevel");
  if (minLevel != null && maxLevel != null && minLevel > maxLevel) [minLevel, maxLevel] = [maxLevel, minLevel];
  if (minLevel != null) { conditions.push("level >= ?"); values.push(minLevel); }
  if (maxLevel != null) { conditions.push("level <= ?"); values.push(maxLevel); }
  if (query) {
    const like = `%${query.replace(/[\\%_]/g, character => `\\${character}`)}%`;
    conditions.push("(name LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\')");
    values.push(like, like);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await env.DB.prepare(
    `SELECT id, code, outfit, name, author, level, progression, item_count, created_at FROM builds ${where} ORDER BY id DESC LIMIT ?`
  ).bind(...values, PAGE_SIZE + 1).all();
  const page = results.slice(0, PAGE_SIZE).map(publicRow);
  return json(request, env, 200, { builds: page, next: results.length > PAGE_SIZE ? page.at(-1).id : null }, {
    "Cache-Control": "public, max-age=30"
  });
}

async function readJsonBody(request) {
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Expected JSON");
  }
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "Request is too large");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new HttpError(413, "Request is too large");
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, "Request is not valid JSON");
  }
}

async function verifyTurnstile(env, token, ip) {
  if (typeof token !== "string" || !token || token.length > 2_048) throw new HttpError(400, "Please complete the verification check");
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const response = await fetch(TURNSTILE_VERIFY_URL, { method: "POST", body: form });
  const outcome = await response.json().catch(() => ({}));
  // Test keys report no action, so only a mismatching action is rejected.
  if (!outcome.success || (outcome.action && outcome.action !== TURNSTILE_ACTION)) {
    throw new HttpError(403, "Verification failed. Please try again.");
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function enforceLimits(env, ipHash) {
  const day = today();
  const perIp = Number(env.DAILY_LIMIT_PER_IP) || 5;
  const total = Number(env.DAILY_LIMIT_TOTAL) || 300;
  const startOfDay = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
  const [mine, everyone] = await env.DB.batch([
    env.DB.prepare("SELECT count FROM submissions WHERE ip_hash = ? AND day = ?").bind(ipHash, day),
    env.DB.prepare("SELECT COUNT(*) AS count FROM builds WHERE created_at >= ?").bind(startOfDay)
  ]);
  if ((mine.results[0]?.count || 0) >= perIp) throw new HttpError(429, `You can share up to ${perIp} builds a day. Try again tomorrow.`);
  if ((everyone.results[0]?.count || 0) >= total) throw new HttpError(429, "Sharing is paused for today. Try again tomorrow.");
}

async function shareBuild(request, env) {
  const body = await readJsonBody(request);
  const blocked = parseBlockedWords(env.BLOCKED_WORDS);
  let build, outfit, name, author;
  try {
    build = validateBuildCode(body.code, KNOWN);
    outfit = validateOutfit(body.outfit, KNOWN);
    name = cleanName(body.name, blocked);
    author = cleanAuthor(body.author, blocked);
  } catch (error) {
    if (error instanceof ValidationError) throw new HttpError(422, error.message);
    throw error;
  }

  const ip = request.headers.get("CF-Connecting-IP") || "";
  await verifyTurnstile(env, body.turnstileToken, ip);
  const ipHash = await sha256Hex(`${env.IP_HASH_SALT}:${ip}`);
  await enforceLimits(env, ipHash);

  const outfitJson = JSON.stringify(outfit);
  const fingerprint = await sha256Hex(`${build.code}|${outfitJson}`);
  const existing = await env.DB.prepare("SELECT id FROM builds WHERE fingerprint = ?").bind(fingerprint).first();
  if (existing) throw new HttpError(409, "This exact build has already been shared");

  const now = Math.floor(Date.now() / 1000);
  const day = today();
  const [inserted] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO builds (code, outfit, name, author, level, progression, item_count, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).bind(build.code, outfitJson, name, author, build.level, build.progression, build.itemCount, fingerprint, now),
    env.DB.prepare(
      `INSERT INTO submissions (ip_hash, day, count) VALUES (?, ?, 1)
       ON CONFLICT (ip_hash, day) DO UPDATE SET count = count + 1`
    ).bind(ipHash, day),
    env.DB.prepare("DELETE FROM submissions WHERE day < ?").bind(new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10))
  ]);
  const id = inserted.results[0].id;
  return json(request, env, 201, {
    build: publicRow({ id, code: build.code, outfit: outfitJson, name, author, level: build.level, progression: build.progression, item_count: build.itemCount, created_at: now })
  });
}

async function deleteBuild(request, env, id) {
  const token = /^Bearer (.+)$/.exec(request.headers.get("Authorization") || "")?.[1] || "";
  // Checked before looking the build up, so nobody else can even learn whether an ID exists.
  if (!env.ADMIN_TOKEN || !token || token.length > 256 || !timingSafeEqual(token, env.ADMIN_TOKEN)) {
    throw new HttpError(403, "Only the site owner can delete shared builds");
  }
  const row = await env.DB.prepare("SELECT id FROM builds WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "Build not found");
  await env.DB.prepare("DELETE FROM builds WHERE id = ?").bind(id).run();
  return json(request, env, 200, { deleted: id });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
      // Browsers send Origin on cross-site writes; refusing other origins stops other sites posting through visitors.
      const origin = request.headers.get("Origin");
      if (request.method !== "GET" && origin && !allowedOrigins(env).includes(origin)) throw new HttpError(403, "Origin not allowed");
      if (url.pathname === "/builds" && request.method === "GET") return await listBuilds(request, env, url);
      if (url.pathname === "/builds" && request.method === "POST") return await shareBuild(request, env);
      const match = /^\/builds\/(\d{1,12})$/.exec(url.pathname);
      if (match && request.method === "DELETE") return await deleteBuild(request, env, Number(match[1]));
      throw new HttpError(404, "Not found");
    } catch (error) {
      if (error instanceof HttpError) return json(request, env, error.status, { error: error.message });
      console.error(error);
      return json(request, env, 500, { error: "Something went wrong" });
    }
  }
};
