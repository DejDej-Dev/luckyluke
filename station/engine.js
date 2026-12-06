// Station-Engine: steuert ein eigenes Chrome-Fenster, arbeitet Aufträge parallel ab,
// lässt Tabs mit Captcha oder offenen Fragen offen und erkennt, wenn du sie erledigt hast.
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dismissCookies, fillForm, submitForm, checkSuccess, successMatches } from "./filler.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(HERE, ".chrome-profile");

export class Engine {
  constructor({ store, log }) {
    this.store = store;      // liefert profile(), contests(), setEntry()
    this.log = log;
    this.ctx = null;
    this.queue = [];         // contest ids
    this.jobs = new Map();   // id -> { id, titel, status, msg, page, needsYou, since }
    this.running = 0;
  }

  async browser() {
    if (this.ctx) return this.ctx;
    if (!this._launching) this._launching = this._launch().finally(() => { this._launching = null; });
    return this._launching;
  }

  async _launch() {
    let chromium;
    try { ({ chromium } = await import("playwright-core")); } catch {
      throw new Error("playwright-core fehlt. Bitte im Projektordner «npm install» ausführen.");
    }
    const opts = {
      headless: process.env.LL_HEADLESS === "1",
      viewport: null,
      locale: "de-CH",
      timezoneId: "Europe/Zurich",
      args: ["--start-maximized", "--disable-blink-features=AutomationControlled", "--no-first-run", "--no-default-browser-check"],
      ignoreDefaultArgs: ["--enable-automation"],
    };
    try {
      this.ctx = await chromium.launchPersistentContext(PROFILE_DIR, { ...opts, channel: "chrome" });
    } catch (e) {
      this.log("Chrome-Kanal nicht verfügbar, versuche Standard-Chromium: " + e.message);
      this.ctx = await chromium.launchPersistentContext(PROFILE_DIR, opts);
    }
    this.ctx.on("close", () => { this.ctx = null; for (const j of this.jobs.values()) if (j.page) j.page = null; });
    // Startseite: Hinweis-Tab
    const [first] = this.ctx.pages();
    if (first) await first.goto("http://127.0.0.1:" + (process.env.PORT || 4777) + "/#captcha").catch(() => {});
    return this.ctx;
  }

  snapshot() {
    return {
      queue: this.queue.length,
      running: this.running,
      browser: !!this.ctx,
      jobs: [...this.jobs.values()].map(({ page, _iv, ...j }) => ({ ...j, open: !!page })).sort((a, b) => (b.needsYou - a.needsYou) || a.since.localeCompare(b.since)),
    };
  }

  enqueue(ids) {
    let n = 0;
    for (const id of ids) {
      if (this.queue.includes(id) || (this.jobs.has(id) && ["läuft", "captcha", "du bist dran", "prüfen"].includes(this.jobs.get(id).status))) continue;
      this.queue.push(id); n++;
      const c = this.store.contest(id);
      this.jobs.set(id, { id, titel: c?.titel || id, url: c?.url, status: "wartet", msg: "In der Warteschlange", needsYou: false, since: new Date().toISOString() });
    }
    this.pump();
    return n;
  }

  stop() {
    for (const id of this.queue) this.jobs.delete(id);
    this.queue = [];
  }

  openWaiting() {
    return [...this.jobs.values()].filter((j) => j.page && j.needsYou).length;
  }

  pump() {
    const s = this.store.settings();
    while (this.running < s.parallel && this.queue.length && this.openWaiting() < s.maxOffen) {
      const id = this.queue.shift();
      this.running++;
      this.work(id).catch((e) => this.update(id, { status: "fehler", msg: String(e.message || e).slice(0, 160), needsYou: false }))
        .finally(() => { this.running--; this.pump(); });
    }
  }

  update(id, patch) {
    const j = this.jobs.get(id);
    if (!j) return;
    Object.assign(j, patch, { changed: new Date().toISOString() });
    const map = { "prüfen": "abgesendet", "abgesendet": "abgesendet", "bestätigen": "bestaetigen", "fehler": "fehler", "kein formular": "fehler" };
    if (map[patch.status]) this.store.setEntry(id, { status: map[patch.status], note: patch.msg }, !["fehler", "kein formular"].includes(patch.status));
  }

  async work(id) {
    const c = this.store.contest(id);
    if (!c) throw new Error("Unbekanntes Gewinnspiel");
    if (c.kosten) { this.update(id, { status: "übersprungen", msg: "Kostenpflichtig – nie automatisch" }); return; }
    const profile = this.store.profile();
    if (!profile?.email) throw new Error("Profil fehlt (station/profile.json)");
    const ctx = await this.browser();
    const page = await ctx.newPage();
    const job = this.jobs.get(id);
    job.page = page;
    this.update(id, { status: "läuft", msg: "Seite wird geöffnet" });
    page.on("close", () => this.onClosed(id));
    try {
      await page.goto(c.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    } catch (e) {
      if (/ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_ADDRESS|ERR_CERT|ERR_SSL|ERR_TOO_MANY_REDIRECTS/.test(e.message)) {
        await page.close().catch(() => {});
        this.update(id, { status: "fehler", needsYou: false, msg: "Seite nicht erreichbar" });
        return;
      }
      this.update(id, { status: "du bist dran", needsYou: true, msg: "Seite lädt langsam – bitte prüfen" });
      this.watch(id);
      return;
    }
    await page.waitForTimeout(2200);
    const ck = await dismissCookies(page).catch(() => null);
    if (ck) await page.waitForTimeout(800);
    const r = await fillForm(page, profile, { answers: c.antworten || {}, titel: c.titel });
    const before = await successMatches(page); // Vergleichsbasis nach dem Ausfüllen
    const s = this.store.settings();
    const manual = /selbst absenden/i.test(c.hinweis || "");
    if (r.noForm) {
      if (/beendet|nicht verfügbar/.test(r.reason)) {
        await page.close().catch(() => {});
        this.update(id, { status: "fehler", needsYou: false, msg: r.reason });
        return;
      }
      if (r.mail) {
        const body = [`Hallo`, ``, `gerne nehme ich am Gewinnspiel «${c.titel}» teil.`, ``, `${profile.anrede || ""} ${profile.vorname} ${profile.nachname}`.trim(), `${profile.strasse} ${profile.hausnummer || ""}`.trim(), `${profile.plz} ${profile.ort}`, profile.land || "", `Tel. ${profile.telefon || ""}`, ``, `Freundliche Grüsse`, `${profile.vorname} ${profile.nachname}`].join("\n");
        const mailto = `mailto:${r.mail.to}?subject=${encodeURIComponent(r.mail.betreff)}&body=${encodeURIComponent(body)}`;
        this.update(id, { status: "du bist dran", needsYou: true, mailto, msg: `Teilnahme per E-Mail an ${r.mail.to} (Betreff «${r.mail.betreff}»${r.mail.sicher ? "" : " – Stichwort bitte prüfen"}) – Mail ist vorbereitet, nur noch senden` });
        this.watch(id, before);
        return;
      }
      this.update(id, { status: "du bist dran", needsYou: true, msg: r.reason + " – bitte von Hand" + (c.hinweis ? " · " + c.hinweis : "") });
      this.watch(id, before);
      return;
    }
    if (r.ready && s.autoSubmit && !manual) {
      this.update(id, { msg: `${r.filled} Felder ausgefüllt, sende ab` });
      if (await submitForm(page)) {
        await page.waitForTimeout(4500);
        const ok = await checkSuccess(page, before);
        if (ok) {
          this.update(id, { status: ok === "mail" ? "bestätigen" : "abgesendet", needsYou: false, msg: ok === "mail" ? "Abgesendet – Bestätigungsmail folgt" : "Abgesendet, Danke-Meldung erkannt" });
          if (s.closeDone) setTimeout(() => page.close().catch(() => {}), 1500);
          return;
        }
        // Nach dem Klick doch ein Captcha (unsichtbar → sichtbar) oder Fehler
        this.update(id, { status: "prüfen", needsYou: true, msg: "Abgeschickt, aber keine Danke-Meldung – bitte kurz prüfen" });
        this.watch(id, before);
        return;
      }
    }
    const why = r.captcha ? "Captcha lösen, dann absenden" : manual ? "Veranstalter verbietet Automatik – prüfen und selbst absenden" : r.unknown.length ? r.unknown.slice(0, 3).join(" · ") : "Bitte prüfen und absenden";
    this.update(id, { status: r.captcha ? "captcha" : "du bist dran", needsYou: true, msg: `${r.filled} Felder ausgefüllt · ${why}` + (c.hinweis && !manual ? " · " + c.hinweis : "") });
    this.watch(id, before);
  }

  /** Beobachtet einen offenen Tab, bis eine Danke-Meldung kommt. */
  async watch(id, before = null) {
    const j = this.jobs.get(id);
    if (!j?.page) return;
    const page = j.page;
    if (!before) before = await successMatches(page).catch(() => []);
    // Nur zählen, wenn im Tab wirklich etwas passiert ist (Klick/Taste von dir oder Navigation)
    let navigated = false;
    const onNav = (fr) => { if (fr === page.mainFrame()) navigated = true; };
    page.on("framenavigated", onNav);
    const arm = () => Promise.all(page.frames().map((f) => f.evaluate(() => { if (window.__llArmed) return; window.__llArmed = true; const t = () => { window.__llTouched = true; }; ["pointerdown", "keydown", "submit"].forEach((e) => document.addEventListener(e, t, true)); }).catch(() => {})));
    await arm();
    const iv = setInterval(async () => {
      if (page.isClosed()) return clearInterval(iv);
      await arm();
      const touched = navigated || (await Promise.all(page.frames().map((f) => f.evaluate(() => !!window.__llTouched).catch(() => false)))).some(Boolean);
      if (!touched) return;
      const ok = await checkSuccess(page, before).catch(() => null);
      if (ok) {
        page.off("framenavigated", onNav);
        clearInterval(iv);
        this.update(id, { status: ok === "mail" ? "bestätigen" : "abgesendet", needsYou: false, msg: "Von dir abgesendet – Danke-Meldung erkannt" });
        if (this.store.settings().closeDone) setTimeout(() => page.close().catch(() => {}), 2500);
        this.pump();
      }
    }, 3000);
    j._iv = iv;
  }

  onClosed(id) {
    const j = this.jobs.get(id);
    if (!j) return;
    clearInterval(j._iv);
    j.page = null;
    // Ganzes Fenster zu / Station beendet ≠ «erledigt» – nur ein einzeln geschlossener Tab zählt
    setTimeout(() => this._closedTab(id), 400);
  }

  _closedTab(id) {
    const j = this.jobs.get(id);
    if (!j) return;
    if (this.closing || !this.ctx) { this.pump(); return; }
    if (j.needsYou) {
      // Regel aus v1: Tab vom Nutzer geschlossen = erledigt
      this.update(id, { status: "abgesendet", needsYou: false, msg: "Tab geschlossen – als erledigt markiert" });
    }
    this.pump();
  }

  async focus(id) {
    const j = this.jobs.get(id);
    if (j?.page && !j.page.isClosed()) { await j.page.bringToFront(); return true; }
    if (j?.url) { const ctx = await this.browser(); const p = await ctx.newPage(); j.page = p; p.on("close", () => this.onClosed(id)); await p.goto(j.url).catch(() => {}); this.watch(id); return true; }
    return false;
  }

  async done(id) {
    const j = this.jobs.get(id);
    if (!j) return;
    j.needsYou = false;
    this.update(id, { status: "abgesendet", msg: "Von dir als erledigt markiert" });
    if (j.page && !j.page.isClosed()) await j.page.close().catch(() => {});
  }

  async skip(id) {
    const j = this.jobs.get(id);
    if (!j) return;
    j.needsYou = false;
    clearInterval(j._iv);
    if (j.page && !j.page.isClosed()) await j.page.close().catch(() => {});
    this.jobs.delete(id);
    this.store.setEntry(id, { status: "offen", note: "Übersprungen" }, false);
  }

  clearFinished() {
    for (const [id, j] of this.jobs) if (!j.page && !j.needsYou && !["wartet", "läuft"].includes(j.status)) this.jobs.delete(id);
  }

  /** Bestätigungslink im Station-Browser öffnen (für Double-Opt-in). */
  async openLink(url) {
    const ctx = await this.browser();
    const p = await ctx.newPage();
    try {
      await p.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await p.waitForTimeout(2500);
      await dismissCookies(p).catch(() => {});
      // Manche Bestätigungsseiten verlangen einen Klick
      const btn = p.getByRole("button", { name: /bestätigen|confirm|aktivieren|verify|ja,? ich/i }).first();
      if (await btn.isVisible().catch(() => false)) { await btn.click().catch(() => {}); await p.waitForTimeout(2000); }
      const t = await p.evaluate(() => document.body?.innerText?.slice(0, 2000) || "").catch(() => "");
      return t;
    } finally {
      await p.close().catch(() => {});
    }
  }

  async close() {
    this.closing = true;
    if (this.ctx) await this.ctx.close().catch(() => {});
  }
}

export async function ensureDir(p) { await fs.mkdir(p, { recursive: true }); }
