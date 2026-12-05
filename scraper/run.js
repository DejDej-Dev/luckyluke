// Suchlauf: alle Quellen abfragen, prüfen, mit Bestand zusammenführen, data/contests.json schreiben.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCES, enrich12gewinn } from "./sources.js";
import { resolveRedirect, slug, categorize, excluded, costly, country, todayISO, estimateValue } from "./lib.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "contests.json");
const SEED = path.join(ROOT, "data", "seed-legacy.json");
const MAX_NEW = Number(process.env.MAX_NEW || 700); // neue Einträge pro Lauf (Weiterleitungen auflösen kostet Zeit)

async function readJSON(p, fb) {
  try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return fb; }
}

async function pool(items, n, fn) {
  const res = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      try { res[k] = await fn(items[k], k); } catch (e) { res[k] = null; }
    }
  }));
  return res;
}

const keyOf = (u) => {
  try {
    const x = new URL(u);
    return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/$/, "")).toLowerCase();
  } catch { return String(u).toLowerCase(); }
};
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const isAggregator = (u) => /(^|\.)(alle-wettbewerbe\.ch|alle-schweizer-wettbewerbe\.ch|12gewinn\.de|gewinnspiele-markt\.de)$/.test(hostOf(u));

/** Tracking-Parameter entfernen, doppelte Slashes glätten */
export function cleanUrl(u) {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) {
      if (/^(utm_|at_|awc$|sv\d|sv_|pid$|partner_ref$|contactdate$|group_id$|banner_id$|product_id$|affiliateid$|actionid$|wkz$|iwl$|numsart|name$|gclid$|fbclid$|mc_|ref$)/i.test(k)) x.searchParams.delete(k);
    }
    x.pathname = x.pathname.replace(/\/{2,}/g, "/");
    return x.href.replace(/\?$/, "");
  } catch { return u; }
}

function chStatus(land) {
  if (land === "CH" || land === "DACH" || land === "INT") return "ok";
  if (land === "nur DE" || land === "nur AT") return "nein";
  return "unklar";
}

async function main() {
  const today = todayISO();
  const db = await readJSON(OUT, { updated: null, contests: [] });
  const byId = new Map(db.contests.map((c) => [c.id, c]));
  const byKey = new Map(db.contests.map((c) => [keyOf(c.url), c]));

  // Erstbefüllung aus Lucky Luke v1
  if (!db.contests.length) {
    const seed = await readJSON(SEED, { items: [] });
    for (const s of seed.items) {
      const c = {
        id: s.id, titel: s.t, veranstalter: s.v, url: s.u, quelle: "Lucky Luke v1", frist: s.f || null,
        kategorie: s.k || "Sonstiges", land: s.l || "CH", ch: "ok", taeglich: !!s.d, captcha: s.c ? true : null,
        newsletter: !!s.n, kosten: false, wert: s.w || null, preis: s.p || null, hinweis: s.h || null,
        gefunden: "2026-12-05", aktualisiert: today,
      };
      byId.set(c.id, c); byKey.set(keyOf(c.url), c);
    }
  }

  // Quellen parallel abfragen
  const stats = {};
  const lists = (await Promise.all(SOURCES.map(async (s) => {
    const t0 = Date.now();
    try {
      const r = await s.run();
      stats[s.name] = { gefunden: r.length, sek: Math.round((Date.now() - t0) / 1000) };
      return r;
    } catch (e) {
      stats[s.name] = { fehler: String(e.message || e) };
      return [];
    }
  })));
  const raw = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) raw.push(l[i]);

  // Nur wirklich neue (nach Detail-/Zwischenlink) weiterverarbeiten
  const known = new Set([...byId.values()].flatMap((c) => [c.detail, c.via].filter(Boolean)));
  const fresh = raw.filter((r) => !known.has(r.detail || r.url) && !(r.frist && r.frist < today));
  const todo = fresh.slice(0, MAX_NEW);

  const done = await pool(todo, 8, async (r) => {
    let e = r;
    if (r.needsDetail) e = await enrich12gewinn(r);
    let url = e.url;
    if (/\/go\/|\/out\//.test(url)) url = await resolveRedirect(url);
    return { ...e, finalUrl: url };
  });

  let neu = 0;
  for (const e of done.filter(Boolean)) {
    const url = cleanUrl(e.finalUrl || e.url);
    const text = `${e.titel} ${e.text || ""}`;
    if (excluded(text)) continue;
    const k = keyOf(url);
    const existing = byKey.get(k);
    if (existing) {
      existing.detail ||= e.detail;
      existing.frist ||= e.frist;
      existing.aktualisiert = today;
      continue;
    }
    const land = country(text, e.land);
    let id = slug(e.titel) || slug(url);
    if (byId.has(id)) id = id + "-" + slug(hostOf(url)).slice(0, 12);
    if (byId.has(id)) continue;
    const c = {
      id,
      titel: e.titel,
      veranstalter: isAggregator(url) ? null : hostOf(url),
      url,
      detail: e.detail || null,
      via: e.url !== url ? e.url : null,
      quelle: e.quelle,
      frist: e.frist || null,
      kategorie: categorize(text),
      land,
      ch: chStatus(land),
      taeglich: !!e.taeglich,
      captcha: null,
      newsletter: e.newsletter ?? /newsletter/i.test(text),
      kosten: costly(text),
      wert: estimateValue(text),
      preis: (e.text || "").slice(0, 220) || null,
      hinweis: isAggregator(url) ? "Ziel-Link nicht aufgelöst – über Verzeichnis öffnen" : null,
      gefunden: today,
      aktualisiert: today,
    };
    byId.set(id, c); byKey.set(k, c); neu++;
  }

  // Aufräumen: abgelaufene länger als 3 Tage entfernen
  const cutoff = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const contests = [...byId.values()]
    .filter((c) => !c.frist || c.frist >= cutoff)
    .sort((a, b) => (a.frist || "9999").localeCompare(b.frist || "9999"));

  const out = {
    updated: new Date().toISOString(),
    stats: { ...stats, neu, total: contests.length, offenNeu: fresh.length - todo.length },
    contests,
  };
  await fs.mkdir(path.dirname(OUT), { recursive: true });
  await fs.writeFile(OUT, JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out.stats, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
