/* Logbook sync Worker (Cloudflare Workers, free tier).
   The phone app sends a copy of its data here after every save. Claude reads it back.
   Holds no secrets in this file: the keys live in the KV store (see Keys below).

   Needs, in the dashboard:
     KV namespace binding   LOGBOOK
     Variable (optional)    ALLOWED_ORIGIN   default https://angelo-barone.github.io

   Keys: nobody types a key anywhere. The first visit to /setup makes two random keys,
   stores them in KV under "keys", shows them once, and /setup is closed after that.
     write key: the phone uses it to send     read key: Claude uses it to read
   To change the keys: delete the "keys" entry in the KV namespace, then visit /setup again.
   (Secrets WRITE_KEY and READ_KEY, if ever set on the Worker, take priority over KV.)

   GET  /setup   first time only: makes the keys and returns the sync code for the phone
   POST /sync    Authorization: Bearer <write key>   body: the app's backup format
   GET  /data    Authorization: Bearer <read key>    returns the latest copy
   GET  /status  Authorization: Bearer <read key>    returns counts and times only
   POST /hublink Authorization: Bearer <write key>   returns the private address for the Hub's connector
   POST /mcp/<hub key>                               that address: a read only connector (MCP) with two
                                                     tools: get_workouts, a short summary, and
                                                     get_program, the exercises as they are on the phone
   The hub key is a third random key, made the first time /hublink is asked and kept in KV under
   "hub". Deleting that entry turns the old address off; the next /hublink makes a new one.
*/

const MAX_BYTES = 4 * 1024 * 1024;
const COLLECTIONS = ["custom", "progress", "notes", "sessions", "meta"];
const DEFAULT_ORIGIN = "https://angelo-barone.github.io";

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || DEFAULT_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function reply(env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store" }, cors(env))
  });
}

// Compare two strings without stopping at the first difference.
function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function randomKey() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getKeys(env) {
  if (env.WRITE_KEY && env.READ_KEY) return { write: env.WRITE_KEY, read: env.READ_KEY };
  const k = await env.LOGBOOK.get("keys", "json");
  return k && k.write && k.read ? k : { write: "", read: "" };
}

function bearer(request) {
  const h = request.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

function summary(rec) {
  const d = (rec && rec.data) || {};
  const sessions = d.sessions || {};
  const dates = Object.keys(sessions).map(k => k.split("_")[0]).filter(Boolean).sort();
  return {
    sessions: dates.length,
    firstSession: dates[0] || null,
    lastSession: dates[dates.length - 1] || null,
    exercises: Object.keys(d.custom || {}).length,
    notes: Object.keys(d.notes || {}).length
  };
}

/* The short summary the Hub draws from. Same shape and numbers as tools/hub_gym.py. */
const NAMES = { p_chestpress: "Chest press", p_shoulder: "Shoulder press", p_incline: "Incline bench press",
  pl_pulldown: "Lat pulldown", pl_row: "Seated row", pl_curl: "Bicep curl", pl_hammer: "Hammer curl",
  pl_reardelt: "Rear delt", lg_press: "Leg press", lg_calf: "Calf raise", lg_legcurl: "Leg curl", lg_legext: "Leg extension" };
function num(x) {
  if (x === null || x === undefined || (typeof x === "string" && !x.trim())) return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}
function roundEven(x) { const f = Math.floor(x); return x - f === 0.5 ? f + (f % 2) : Math.round(x); }
function gymSummary(rec) {
  const d = rec.data || {}, custom = d.custom || {}, sessions = d.sessions || {}, ses = [], best = new Map();
  for (const key of Object.keys(sessions).sort()) {
    const s = sessions[key] || {};
    let vol = 0, n = 0;
    for (const [ex, sets] of Object.entries(s.log || {})) for (const st of sets || []) {
      if (!st || typeof st !== "object") continue;
      const r = num(st.reps), w = num(st.weight);
      if (r === null || w === null) continue;
      n++; vol += r * w;
      const raw = NAMES[ex] || (custom[ex] || {}).name || (s.names || {})[ex] || ex;
      const nm = String(raw).replace(/[-:]/g, " ").trim().split(/\s+/).join(" ");
      if (w > (best.has(nm) ? best.get(nm) : -1)) best.set(nm, w);
    }
    if (n) ses.push([s.date || key.slice(0, 10), s.day || "", s.gym || "", roundEven(vol), n]);
  }
  const prs = [...best].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10);
  return { v: 1, receivedAt: rec.receivedAt, appVersion: rec.appVersion, ses, prs };
}

/* The exercise program as it is on the phone, his own edits included. Only the fields named here
   ever leave: no exercise notes, no body weight, no food, no workouts. */
const DAY_ORDER = ["push", "pull", "legs"];
function gymProgram(rec) {
  const custom = (rec.data || {}).custom || {};
  const text = x => (typeof x === "string" ? x : "");
  const place = d => { const i = DAY_ORDER.indexOf(d); return i < 0 ? DAY_ORDER.length : i; };
  const order = c => { const n = num(c.order); return n === null ? 5000 : n; };
  const exercises = Object.keys(custom).filter(id => custom[id] && typeof custom[id] === "object")
    .sort((a, b) => place(custom[a].day) - place(custom[b].day) || order(custom[a]) - order(custom[b]) || (a < b ? -1 : 1))
    .map(id => {
      const c = custom[id];
      const e = { id, name: text(c.name), day: text(c.day), gym: text(c.gym) || "both", muscle: text(c.muscle),
        sets: num(c.sets), lo: num(c.lo), hi: num(c.hi), rest: num(c.rest), warmup: num(c.warmup) || 0,
        load: text(c.load), gear: text(c.gear), cue: text(c.cue) };
      if (c.grp) { e.group = text(c.grp); e.groupName = text(c.gname); e.groupRank = num(c.rank); }
      if (num(c.fb) !== null) e.fullBody = num(c.fb);
      return e;
    });
  return { v: 1, receivedAt: rec.receivedAt, appVersion: rec.appVersion, count: exercises.length, exercises };
}

/* A minimal read only MCP server (streamable HTTP, plain JSON answers, nothing kept between calls). */
const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };
const TOOLS = [
  { name: "get_workouts", title: "Get workouts", run: gymSummary,
    description: "Angelo's gym workouts from the Logbook app, as a short summary. ses rows are [date, day, gym, volume in pounds, sets]; prs rows are [lift, heaviest pounds]; receivedAt is when the phone last sent a copy. Read only." },
  { name: "get_program", title: "Get gym program", run: gymProgram,
    description: "Angelo's gym program exactly as it is on the phone now, own edits included. One entry per exercise, in the app's order: day, gym, muscle, sets, lo to hi reps, rest in seconds, warm up sets, equipment and tip. Machines for the same exercise share group (groupRank 1 is best); fullBody is the place on the Full Body day. receivedAt is when the phone last sent a copy. No notes, body weight or food. Read only." }
];
async function mcp(request, env) {
  const send = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { "Allow": "POST" } });
  let m;
  try { m = JSON.parse(await request.text()); } catch (e) { return send(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "not JSON" } }); }
  if (!m || typeof m !== "object" || Array.isArray(m) || typeof m.method !== "string") return send(400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "one request at a time" } });
  if (m.id === undefined || m.id === null) return send(202); // a notification needs no answer
  const good = result => send(200, { jsonrpc: "2.0", id: m.id, result });
  const p = m.params || {};
  if (m.method === "initialize") return good({
    protocolVersion: MCP_VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : MCP_VERSIONS[0],
    capabilities: { tools: {} }, serverInfo: { name: "logbook", title: "Logbook", version: "1.1.0" }
  });
  if (m.method === "ping") return good({});
  if (m.method === "tools/list") return good({ tools: TOOLS.map(t => ({ name: t.name, title: t.title, description: t.description, inputSchema: NO_INPUT, annotations: READ_ONLY })) });
  if (m.method === "tools/call") {
    const tool = TOOLS.find(t => t.name === p.name);
    if (!tool) return send(200, { jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "no such tool" } });
    const rec = await env.LOGBOOK.get("latest", "json");
    if (!rec) return good({ content: [{ type: "text", text: "Nothing has been sent from the phone yet." }], isError: true });
    return good({ content: [{ type: "text", text: JSON.stringify(tool.run(rec)) }] });
  }
  return send(200, { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "not supported" } });
}

function check(body) {
  if (!body || typeof body !== "object") return "Body is not an object.";
  if (body.app !== "pplx2-logbook") return "Not a Logbook payload.";
  if (!body.data || typeof body.data !== "object") return "No data.";
  for (const c of COLLECTIONS) {
    if (!body.data[c] || typeof body.data[c] !== "object" || Array.isArray(body.data[c])) return "Missing collection " + c + ".";
  }
  return "";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });

    if (request.method === "GET" && url.pathname === "/setup") {
      if ((env.WRITE_KEY && env.READ_KEY) || await env.LOGBOOK.get("keys")) {
        return reply(env, 410, { ok: false, error: "already set up; delete the keys entry in KV to make new keys" });
      }
      const k = { write: randomKey(), read: randomKey(), createdAt: new Date().toISOString() };
      await env.LOGBOOK.put("keys", JSON.stringify(k));
      return reply(env, 200, {
        ok: true,
        note: "Shown once. syncCode goes in the Logbook app (Plan, Send a copy to Claude). readKey is for Claude.",
        syncCode: url.origin + "#" + k.write,
        readKey: k.read
      });
    }

    if (request.method === "POST" && url.pathname === "/sync") {
      if (!sameSecret(bearer(request), (await getKeys(env)).write)) return reply(env, 401, { ok: false, error: "unauthorized" });
      const len = Number(request.headers.get("Content-Length") || 0);
      if (len > MAX_BYTES) return reply(env, 413, { ok: false, error: "too large" });
      const text = await request.text();
      if (text.length > MAX_BYTES) return reply(env, 413, { ok: false, error: "too large" });
      let body;
      try { body = JSON.parse(text); } catch (e) { return reply(env, 400, { ok: false, error: "not JSON" }); }
      const problem = check(body);
      if (problem) return reply(env, 400, { ok: false, error: problem });

      const rec = {
        receivedAt: new Date().toISOString(),
        sentAt: typeof body.sentAt === "string" ? body.sentAt : null,
        appVersion: typeof body.appVersion === "string" ? body.appVersion : null,
        data: body.data
      };

      // If the new copy has fewer workouts than the one we hold (a wipe, an old restore),
      // keep the bigger one aside as "previous" so nothing is ever lost by a bad send.
      let kept = false;
      const old = await env.LOGBOOK.get("latest", "json");
      if (old && summary(old).sessions > summary(rec).sessions) {
        await env.LOGBOOK.put("previous", JSON.stringify(old));
        kept = true;
      }
      await env.LOGBOOK.put("latest", JSON.stringify(rec));
      return reply(env, 200, { ok: true, receivedAt: rec.receivedAt, keptPrevious: kept, summary: summary(rec) });
    }

    if (request.method === "POST" && url.pathname === "/hublink") {
      if (!sameSecret(bearer(request), (await getKeys(env)).write)) return reply(env, 401, { ok: false, error: "unauthorized" });
      let hub = await env.LOGBOOK.get("hub");
      if (!hub) { hub = randomKey(); await env.LOGBOOK.put("hub", hub); }
      return reply(env, 200, { ok: true, url: url.origin + "/mcp/" + hub });
    }

    if (url.pathname.startsWith("/mcp/")) {
      if (sameSecret(url.pathname.slice(5), await env.LOGBOOK.get("hub"))) return mcp(request, env);
      return reply(env, 404, { ok: false, error: "not found" });
    }

    if (request.method === "GET" && (url.pathname === "/data" || url.pathname === "/status")) {
      if (!sameSecret(bearer(request), (await getKeys(env)).read)) return reply(env, 401, { ok: false, error: "unauthorized" });
      const which = url.searchParams.get("copy") === "previous" ? "previous" : "latest";
      const rec = await env.LOGBOOK.get(which, "json");
      if (!rec) return reply(env, 404, { ok: false, error: "nothing stored yet" });
      if (url.pathname === "/status") {
        return reply(env, 200, { ok: true, receivedAt: rec.receivedAt, sentAt: rec.sentAt, appVersion: rec.appVersion, summary: summary(rec) });
      }
      return reply(env, 200, { ok: true, receivedAt: rec.receivedAt, sentAt: rec.sentAt, appVersion: rec.appVersion, summary: summary(rec), data: rec.data });
    }

    return reply(env, 404, { ok: false, error: "not found" });
  }
};
