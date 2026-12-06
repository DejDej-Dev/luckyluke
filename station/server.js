// Lucky Luke Station: lokaler Server (nur 127.0.0.1) für Dashboard, Aufträge, Captcha-Runde und Mail-Bestätigung.
import http from "node:http";
import fs from "node:fs/promises";
import fss from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Engine } from "./engine.js";
import { checkMail } from "./mail.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const WEB = path.join(ROOT, "web");
const DATA = path.join(ROOT, "data", "contests.json");
const SEED = path.join(ROOT, "data", "seed-legacy.json");
const STATE = path.join(HERE, "state.json");
const PROFILE = path.join(HERE, "profile.json");
const CONFIG = path.join(HERE, "config.json");
const PORT = Number(process.env.PORT || 4777);
const VERSION = "1.0.0";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
const logs = [];
function log(msg) {
  const line = new Date().toLocaleTimeString("de-CH") + " " + msg;
  logs.unshift(line); logs.length = Math.min(logs.length, 200);
  console.log(line);
}
async function readJSON(p, fb) { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return fb; } }

const DEFAULT_SETTINGS = {
  parallel: 6, maxOffen: 20, autoSubmit: true, closeDone: true,
  auto: { enabled: false, everyMin: 60, batch: 30, nurSchweiz: false },
  mailEveryMin: 30, gitPullMin: 60,
};

let state = await readJSON(STATE, null);
if (!state) {
  state = { settings: { ...DEFAULT_SETTINGS, token: crypto.randomBytes(16).toString("hex") }, entries: {} };
  // Stand aus Lucky Luke v1 übernehmen
  const seed = await readJSON(SEED, { items: [] });
  for (const s of seed.items) if (s.s) state.entries[s.id] = { status: s.s === "b" ? "bestaetigt" : "abgesendet", last: s.a || "2026-12-05", history: [{ d: s.a || "2026-12-05", s: s.s === "b" ? "bestaetigt" : "abgesendet", n: "aus v1" }] };
}
state.settings = { ...DEFAULT_SETTINGS, ...state.settings, auto: { ...DEFAULT_SETTINGS.auto, ...(state.settings?.auto || {}) } };
let saveT;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => fs.writeFile(STATE, JSON.stringify(state, null, 1)).catch((e) => log("Speichern fehlgeschlagen: " + e.message)), 300); };
save();

let db = await readJSON(DATA, { contests: [] });
let byId = new Map(db.contests.map((c) => [c.id, c]));
async function reloadData() { db = await readJSON(DATA, db); byId = new Map(db.contests.map((c) => [c.id, c])); }
fss.watchFile(DATA, { interval: 5000 }, () => reloadData().then(() => log(`Daten neu geladen: ${db.contests.length} Gewinnspiele`)));

const store = {
  contest: (id) => byId.get(id),
  contests: () => db.contests,
  profile: () => { try { const p = JSON.parse(fss.readFileSync(PROFILE, "utf8")); return Array.isArray(p.profiles) ? p.profiles.find((x) => x.aktiv !== false) : p; } catch { return null; } },
  settings: () => state.settings,
  setEntry(id, { status, note }, stamp = true) {
    const e = (state.entries[id] ||= { history: [] });
    e.status = status;
    if (stamp) e.last = today();
    e.history = [...(e.history || []), { d: new Date().toISOString(), s: status, n: note || "" }].slice(-30);
    save();
  },
  matchDomain(domain) {
    if (!domain) return null;
    const base = domain.split(".").slice(-2).join(".");
    return db.contests.find((c) => (c.url || "").includes(base) && ["abgesendet", "bestaetigen"].includes(state.entries[c.id]?.status));
  },
};

const engine = new Engine({ store, log });

function eligible(c) {
  const e = state.entries[c.id] || {};
  if (e.hidden || e.status === "abgelehnt" || c.kosten) return false;
  if (c.frist && c.frist < today()) return false;
  if (c.ch === "nein") return false;
  if (state.settings.auto.nurSchweiz && c.ch !== "ok") return false;
  if (!e.last) return true;
  if (c.taeglich) return e.last < today();
  return e.status === "offen" || (e.status === "fehler" && e.last < today());
}

function autoBatch(n) {
  const list = db.contests.filter(eligible).sort((a, b) => {
    const pa = (a.taeglich ? 0 : 1), pb = (b.taeglich ? 0 : 1);
    return (a.frist || "9999").localeCompare(b.frist || "9999") || pa - pb || (b.wert || 0) - (a.wert || 0);
  });
  return list.slice(0, n).map((c) => c.id);
}

// Hintergrund-Abläufe
let autoT, mailT, gitT, lastMail = null, lastAuto = null;
function schedule() {
  clearInterval(autoT); clearInterval(mailT); clearInterval(gitT);
  if (state.settings.auto.enabled) {
    autoT = setInterval(() => { const ids = autoBatch(state.settings.auto.batch); lastAuto = new Date().toISOString(); log(`Auto-Runde: ${engine.enqueue(ids)} Aufträge`); }, state.settings.auto.everyMin * 60e3);
  }
  mailT = setInterval(() => runMail().catch(() => {}), state.settings.mailEveryMin * 60e3);
  gitT = setInterval(gitPull, state.settings.gitPullMin * 60e3);
}
async function runMail() {
  const config = await readJSON(CONFIG, {});
  const r = await checkMail({ config, engine, store, log });
  lastMail = { at: new Date().toISOString(), ...r };
  if (r.ok) log(`Mails: ${r.geprueft} geprüft, ${r.geklickt} Bestätigungen geöffnet`);
  return lastMail;
}
function gitPull() {
  execFile("git", ["pull", "--ff-only", "--quiet"], { cwd: ROOT, timeout: 60000 }, (err) => {
    if (err) log("git pull: " + String(err.message).split("\n")[0]); else reloadData();
  });
}

// HTTP
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };

function send(res, code, body, headers = {}) {
  if (res.headersSent) { try { res.end(); } catch {} return; }
  const isObj = typeof body === "object" && !Buffer.isBuffer(body);
  const out = isObj ? JSON.stringify(body) : body;
  res.writeHead(code, { "Content-Type": isObj ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(out);
}
const body = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 1e6) req.destroy(); }); req.on("end", () => { try { ok(b ? JSON.parse(b) : {}); } catch { ok({}); } }); });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const origin = req.headers.origin || "";
  const sameOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin);
  const cors = origin && !sameOrigin && /^https:\/\/[a-z0-9-]+\.github\.io$/i.test(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Content-Type, X-LL-Token", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Private-Network": "true", Vary: "Origin" }
    : {};
  if (req.method === "OPTIONS") return send(res, 204, "", cors);

  if (url.pathname.startsWith("/api/")) {
    // Fremde Seiten (GitHub Pages) brauchen das Kopplungs-Token
    if (!sameOrigin && (!cors["Access-Control-Allow-Origin"] || req.headers["x-ll-token"] !== state.settings.token)) {
      return send(res, url.pathname === "/api/ping" ? 200 : 403, url.pathname === "/api/ping" ? { ok: true, station: true, paired: false, version: VERSION } : { error: "Nicht gekoppelt" }, cors);
    }
    const H = cors;
    try {
      const p = url.pathname;
      if (p === "/api/ping") return send(res, 200, { ok: true, station: true, paired: true, version: VERSION, profile: !!store.profile()?.email }, H);
      if (p === "/api/state" && req.method === "GET") {
        const { token, ...settings } = state.settings;
        return send(res, 200, { entries: state.entries, settings, today: today(), lastMail, lastAuto, logs: logs.slice(0, 40), engine: engine.snapshot(), eligible: db.contests.filter(eligible).length }, H);
      }
      if (p === "/api/queue") return send(res, 200, engine.snapshot(), H);
      if (p === "/api/run" && req.method === "POST") {
        const b = await body(req);
        const ids = b.auto ? autoBatch(Number(b.auto) || state.settings.auto.batch) : (b.ids || []).filter((id) => byId.has(id));
        return send(res, 200, { added: engine.enqueue(ids) }, H);
      }
      if (p === "/api/stop" && req.method === "POST") { engine.stop(); return send(res, 200, { ok: true }, H); }
      if (p === "/api/clear" && req.method === "POST") { engine.clearFinished(); return send(res, 200, { ok: true }, H); }
      let m;
      if ((m = p.match(/^\/api\/(focus|done|skip)\/(.+)$/)) && req.method === "POST") {
        const id = decodeURIComponent(m[2]);
        const r = await engine[m[1]](id);
        return send(res, 200, { ok: r !== false }, H);
      }
      if ((m = p.match(/^\/api\/entry\/(.+)$/)) && req.method === "POST") {
        const id = decodeURIComponent(m[1]);
        const b = await body(req);
        const e = (state.entries[id] ||= { history: [] });
        if ("hidden" in b) e.hidden = !!b.hidden;
        if (b.status) store.setEntry(id, { status: b.status, note: b.note || "von Hand" }, b.status !== "offen");
        save();
        return send(res, 200, { ok: true, entry: e }, H);
      }
      if (p === "/api/settings" && req.method === "POST") {
        const b = await body(req);
        for (const k of ["parallel", "maxOffen", "mailEveryMin"]) if (b[k] != null) state.settings[k] = Math.max(1, Math.min(40, Number(b[k]) || 1));
        for (const k of ["autoSubmit", "closeDone"]) if (k in b) state.settings[k] = !!b[k];
        if (b.auto) state.settings.auto = { ...state.settings.auto, ...b.auto };
        save(); schedule(); engine.pump();
        return send(res, 200, { ok: true }, H);
      }
      if (p === "/api/mail" && req.method === "POST") return send(res, 200, await runMail(), H);
      if (p === "/api/profile") {
        if (!sameOrigin) return send(res, 403, { error: "Profil nur lokal" }, H);
        if (req.method === "POST") {
          const b = await body(req);
          const allowed = ["anrede", "vorname", "nachname", "email", "telefon", "strasse", "hausnr", "plz", "ort", "land", "geburtsdatum"];
          const prof = Object.fromEntries(allowed.map((k) => [k, String(b[k] ?? "").slice(0, 120)]));
          await fs.writeFile(PROFILE, JSON.stringify(prof, null, 2));
          return send(res, 200, { ok: true });
        }
        return send(res, 200, store.profile() || {});
      }
      if (p === "/api/pair") {
        if (!sameOrigin) return send(res, 403, { error: "nur lokal" });
        return send(res, 200, { token: state.settings.token });
      }
      return send(res, 404, { error: "unbekannt" }, H);
    } catch (e) {
      log("Fehler: " + e.message);
      return send(res, 500, { error: e.message }, H);
    }
  }

  // Statische Dateien
  let file = url.pathname === "/" ? "/index.html" : url.pathname;
  if (file === "/contests.json" || file === "/gutscheine.json") return fs.readFile(path.join(ROOT, "data", file.slice(1))).then((b) => send(res, 200, b, { "Content-Type": MIME[".json"] }), () => send(res, 404, "fehlt"));
  const fp = path.join(WEB, path.normalize(file).replace(/^(\.\.[/\\])+/, ""));
  if (!fp.startsWith(WEB)) return send(res, 403, "nein");
  fs.readFile(fp).then((b) => send(res, 200, b, { "Content-Type": MIME[path.extname(fp)] || "application/octet-stream" }), () => send(res, 404, "Nicht gefunden"));
});

server.listen(PORT, "127.0.0.1", () => {
  log(`Lucky Luke Station läuft: http://127.0.0.1:${PORT}  (${db.contests.length} Gewinnspiele, ${db.contests.filter(eligible).length} offen)`);
  if (!store.profile()?.email) log("Hinweis: Profil fehlt – im Dashboard unter «Profil» eintragen.");
  schedule();
  gitPull();
});

const shutdown = async () => { log("Station wird beendet"); await engine.close(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("uncaughtException", (e) => log("Unerwarteter Fehler (Station läuft weiter): " + (e?.message || e)));
process.on("unhandledRejection", (e) => log("Unerwarteter Fehler (Station läuft weiter): " + (e?.message || e)));
