import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import { encodeBase64Url, validateBuildCode, cleanName, cleanAuthor, knownIds, parseBlockedWords } from "../src/validate.js";

const ORIGIN = "https://uiopfish.github.io";
const known = knownIds(JSON.parse(readFileSync(new URL("../src/known-ids.json", import.meta.url))));
const ITEM = [...known.items][0];
const ITEM_2 = [...known.items][1];
const SKILL = [...known.skills][0];
const code = payload => encodeBase64Url(JSON.stringify(payload));
const BUILD = [2, 10, 0, 5, 5, 5, 5, [0, 0, ITEM], [SKILL], [0, SKILL]];

// Minimal D1 stand-in over node:sqlite: prepare/bind/first/all/run/batch.
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const statement = (sql, values = []) => ({
    bind: (...next) => statement(sql, next),
    async first() { return db.prepare(sql).get(...values) ?? null; },
    async all() { return { results: db.prepare(sql).all(...values) }; },
    async run() { db.prepare(sql).run(...values); return { results: [] }; },
    exec() { return /^\s*(SELECT|INSERT[\s\S]*RETURNING)/i.test(sql) ? { results: db.prepare(sql).all(...values) } : (db.prepare(sql).run(...values), { results: [] }); }
  });
  return {
    prepare: sql => statement(sql),
    async batch(statements) {
      db.exec("BEGIN");
      try { const out = statements.map(item => item.exec()); db.exec("COMMIT"); return out; }
      catch (error) { db.exec("ROLLBACK"); throw error; }
    }
  };
}

let env;
let turnstileOk;
beforeEach(() => {
  turnstileOk = true;
  env = { DB: fakeD1(), TURNSTILE_SECRET: "secret", IP_HASH_SALT: "salt", ADMIN_TOKEN: "admin-token", ALLOWED_ORIGINS: ORIGIN, DAILY_LIMIT_PER_IP: "3", DAILY_LIMIT_TOTAL: "100", BLOCKED_WORDS: "badword" };
  globalThis.fetch = async () => new Response(JSON.stringify({ success: turnstileOk }));
});

const call = (method, path, { body, origin = ORIGIN, headers = {}, ip = "1.2.3.4" } = {}) => worker.fetch(new Request(`https://api.example${path}`, {
  method,
  headers: { ...(origin ? { Origin: origin } : {}), ...(body ? { "Content-Type": "application/json" } : {}), "CF-Connecting-IP": ip, ...headers },
  body: body ? JSON.stringify(body) : undefined
}), env);
const share = (fields = {}, options) => call("POST", "/builds", { body: { code: code(BUILD), outfit: [], turnstileToken: "token", ...fields }, ...options });

test("shares and lists a build; visitors cannot delete, the admin can", async () => {
  const response = await share({ name: "  Tank   build ", author: "Fishy", outfit: [[2, ITEM_2], [0, ITEM]] });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  const body = await response.json();
  const { build } = body;
  assert.equal("deleteToken" in body, false);
  assert.equal(build.name, "Tank build");
  assert.deepEqual(build.outfit, [[0, ITEM], [2, ITEM_2]]);
  assert.equal(build.level, 10);

  const list = await (await call("GET", "/builds")).json();
  assert.equal(list.builds.length, 1);
  assert.equal(list.builds[0].author, "Fishy");
  assert.equal("fingerprint" in list.builds[0], false);

  assert.equal((await call("DELETE", `/builds/${build.id}`)).status, 403);
  assert.equal((await call("DELETE", `/builds/${build.id}`, { headers: { Authorization: "Bearer wrong" } })).status, 403);
  assert.equal((await call("DELETE", "/builds/999", { headers: { Authorization: "Bearer wrong" } })).status, 403);
  assert.equal((await call("DELETE", `/builds/${build.id}`, { headers: { Authorization: "Bearer admin-token" } })).status, 200);
  assert.equal((await (await call("GET", "/builds")).json()).builds.length, 0);
});

test("deleting is refused when no admin token is configured", async () => {
  const { build } = await (await share()).json();
  delete env.ADMIN_TOKEN;
  assert.equal((await call("DELETE", `/builds/${build.id}`, { headers: { Authorization: "Bearer undefined" } })).status, 403);
});

test("name and username are optional", async () => {
  const { build } = await (await share({ name: "", author: "   " })).json();
  assert.equal(build.name, null);
  assert.equal(build.author, null);
});

test("rejects markup, links, invisible characters, and blocked words", async () => {
  for (const name of ["<script>", "see https://x.y", "a‮b", "zero​width", "a".repeat(41), "Bad Word build"]) {
    assert.equal((await share({ name })).status, 422, name);
  }
  assert.equal((await share({ author: "a/b" })).status, 422);
});

test("rejects unknown IDs, malformed codes, and over-budget attributes", async () => {
  for (const bad of [
    code([2, 10, 0, 5, 5, 5, 5, [0, 0, 999_999_999], [], []]),
    code([2, 10, 0, 0, 0, 0, 0, [], [999_999_999], []]),
    code([2, 10, 0, 50, 0, 0, 0, [], [], []]),
    code([2, 10, 9, 0, 0, 0, 0, [], [], []]),
    code([2, 61, 0, 0, 0, 0, 0, [], [], []]),
    code([2, 99999, 2, 0, 0, 0, 0, [], [], []]),
    code([2, 10, 0, 0, 0, 0, 0, [0, 0, ITEM, 0, 0, ITEM], [], []]),
    code({ v: 1, build: {} }),
    "v4.abc",
    "not base64!"
  ]) assert.equal((await share({ code: bad })).status, 422, bad);
  assert.equal((await share({ outfit: [[10, ITEM]] })).status, 422);
});

test("stores a canonical code, not the submitted text", () => {
  const padded = encodeBase64Url(`  ${JSON.stringify([2, 10, 0, 5, 5, 5, 5, [0, 0, ITEM], [SKILL], [0, SKILL], null])}`);
  assert.equal(validateBuildCode(padded, known).code, code(BUILD));
});

test("requires a passing Turnstile check", async () => {
  turnstileOk = false;
  assert.equal((await share()).status, 403);
  assert.equal((await share({ turnstileToken: "" })).status, 400);
});

test("blocks duplicates and enforces the per-IP daily limit", async () => {
  assert.equal((await share()).status, 201);
  assert.equal((await share()).status, 409);
  for (const level of [11, 12]) assert.equal((await share({ code: code([2, level, 0, 0, 0, 0, 0, [], [], []]) })).status, 201);
  assert.equal((await share({ code: code([2, 13, 0, 0, 0, 0, 0, [], [], []]) })).status, 429);
  assert.equal((await share({ code: code([2, 13, 0, 0, 0, 0, 0, [], [], []]) }, { ip: "5.6.7.8" })).status, 201);
});

test("refuses writes from other sites and oversized bodies", async () => {
  assert.equal((await share({}, { origin: "https://evil.example" })).status, 403);
  const cors = await call("OPTIONS", "/builds", { origin: "https://evil.example" });
  assert.equal(cors.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await share({ name: "x".repeat(9_000) })).status, 413);
});

test("searches by name or author and pages results", async () => {
  for (let level = 1; level <= 30; level++) {
    await share({ code: code([2, level, 0, 0, 0, 0, 0, [], [], []]), name: level === 7 ? "100% crit" : null, author: level === 8 ? "Fishy" : null }, { ip: `ip-${level}` });
  }
  const first = await (await call("GET", "/builds")).json();
  assert.equal(first.builds.length, 24);
  const second = await (await call("GET", `/builds?before=${first.next}`)).json();
  assert.equal(second.builds.length, 6);
  assert.equal(second.next, null);
  assert.equal((await (await call("GET", "/builds?q=fishy")).json()).builds.length, 1);
  assert.equal((await (await call("GET", "/builds?q=100%25")).json()).builds.length, 1);
  assert.equal((await (await call("GET", "/builds?q=%25")).json()).builds.length, 1);
});

test("filters by level range, in either order, ignoring nonsense values", async () => {
  for (const level of [5, 20, 45, 60]) await share({ code: code([2, level, 0, 0, 0, 0, 0, [], [], []]) }, { ip: `ip-${level}` });
  const levels = async query => (await (await call("GET", `/builds${query}`)).json()).builds.map(build => build.level).sort((a, b) => a - b);
  assert.deepEqual(await levels("?minLevel=20&maxLevel=45"), [20, 45]);
  assert.deepEqual(await levels("?maxLevel=20&minLevel=45"), [20, 45]);
  assert.deepEqual(await levels("?minLevel=45"), [45, 60]);
  assert.deepEqual(await levels("?maxLevel=5"), [5]);
  assert.deepEqual(await levels("?minLevel=abc&maxLevel=-3"), [5, 20, 45, 60]);
  assert.deepEqual(await levels("?minLevel=1%20OR%201=1"), [5, 20, 45, 60]);
});

test("text cleaning keeps other scripts and tidies spacing", () => {
  assert.equal(cleanName("Épée  du  Roi", []), "Épée du Roi");
  assert.equal(cleanAuthor("ゆうこ", []), "ゆうこ");
  assert.deepEqual(parseBlockedWords(" Foo, b-a-r ,"), ["foo", "bar"]);
});

const like = (id, liked, options = {}) => call("POST", `/builds/${id}/like`, { body: { liked }, ...options });

test("one like per IP per build, toggled idempotently", async () => {
  const { build } = await (await share()).json();
  assert.equal(build.likes, 0);
  assert.deepEqual(await (await like(build.id, true)).json(), { id: build.id, liked: true, likes: 1 });
  assert.equal((await (await like(build.id, true)).json()).likes, 1);
  assert.equal((await (await like(build.id, true, { ip: "9.9.9.9" })).json()).likes, 2);
  assert.equal((await (await like(build.id, false)).json()).likes, 1);
  assert.equal((await (await like(build.id, false)).json()).likes, 1);
  assert.equal((await (await call("GET", "/builds")).json()).builds[0].likes, 1);
});

test("likes are validated, rate limited, and refused from other sites", async () => {
  const { build } = await (await share()).json();
  assert.equal((await like(999, true)).status, 404);
  assert.equal((await call("POST", `/builds/${build.id}/like`, { body: { liked: "yes" } })).status, 400);
  assert.equal((await like(build.id, true, { origin: "https://evil.example" })).status, 403);
  env.DAILY_LIKE_LIMIT_PER_IP = "2";
  assert.equal((await like(build.id, true)).status, 200);
  assert.equal((await like(build.id, false)).status, 200);
  assert.equal((await like(build.id, true)).status, 429);
});

test("sorts by likes with stable paging, and deleting a build removes its likes", async () => {
  const ids = [];
  for (let level = 1; level <= 30; level++) {
    ids.push((await (await share({ code: code([2, level, 0, 0, 0, 0, 0, [], [], []]) }, { ip: `ip-${level}` })).json()).build.id);
  }
  for (let voter = 0; voter < 3; voter++) await like(ids[4], true, { ip: `voter-${voter}` });
  await like(ids[9], true, { ip: "voter-0" });
  const first = await (await call("GET", "/builds?sort=likes")).json();
  assert.deepEqual(first.builds.slice(0, 2).map(build => [build.id, build.likes]), [[ids[4], 3], [ids[9], 1]]);
  assert.equal(first.builds[2].id, ids[29]);
  const second = await (await call("GET", `/builds?sort=likes&before=${first.next}`)).json();
  const seen = [...first.builds, ...second.builds].map(build => build.id);
  assert.equal(seen.length, 30);
  assert.equal(new Set(seen).size, 30);
  assert.equal(second.next, null);
  assert.equal((await (await call("GET", "/builds?sort=likes&before=1.2.3")).json()).builds.length, 24);

  assert.equal((await call("DELETE", `/builds/${ids[4]}`, { headers: { Authorization: "Bearer admin-token" } })).status, 200);
  assert.equal((await (await call("GET", "/builds?sort=likes")).json()).builds[0].id, ids[9]);
});
