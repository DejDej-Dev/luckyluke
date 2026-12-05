/* Lucky Luke Dashboard. Läuft auf der Station (127.0.0.1:4777) mit voller Steuerung
   oder auf GitHub Pages: Übersicht und, wenn gekoppelt, Steuerung der Station. */
(function () {
  "use strict";
  const LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  const STATION = LOCAL ? "" : "http://127.0.0.1:4777";
  const ls = {
    get(k, fb) { try { const v = localStorage.getItem("ll." + k); return v == null ? fb : JSON.parse(v); } catch { return fb; } },
    set(k, v) { try { localStorage.setItem("ll." + k, JSON.stringify(v)); } catch {} },
  };
  // Kopplung per #token=… aus der Station
  const m = location.hash.match(/token=([a-f0-9]{32})/);
  if (m) { ls.set("token", m[1]); history.replaceState(null, "", location.pathname + "#leit"); }

  const S = {
    data: { contests: [], updated: null, stats: {} },
    coupons: [],
    station: false, paired: false, profileOk: false,
    entries: ls.get("entries", {}), settings: null, today: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" }),
    engine: { jobs: [], queue: 0, running: 0 }, logs: [], lastMail: null, eligible: 0,
    view: "leit", filter: ls.get("filter", "offen"), q: "", kat: "", land: ls.get("land", "ch"), sort: "frist", limit: 80, sel: new Set(), capIdx: 0,
  };
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (text, cls, fn, title) => { const b = el("button", "btn " + (cls || ""), text); b.type = "button"; if (title) b.title = title; b.onclick = fn; return b; };
  const link = (url, text, cls) => { if (typeof url !== "string" || !/^https?:\/\//.test(url)) return null; const a = el("a", "btn " + (cls || ""), text); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
  const tage = (d) => { if (!d) return null; const t = new Date(d + "T23:59:59"); return isNaN(t) ? null : Math.floor((t - new Date()) / 864e5); };
  const datum = (d) => { if (!d) return "offen"; const p = String(d).slice(0, 10).split("-"); return p.length === 3 ? `${p[2]}.${p[1]}.` : d; };
  const chf = (n) => n ? "CHF " + Number(n).toLocaleString("de-CH") : "";
  const note = (t) => { const n = $("note"); n.textContent = t || ""; n.hidden = !t; };

  async function api(path, opts = {}) {
    const headers = { "Content-Type": "application/json" };
    const tok = ls.get("token", "");
    if (!LOCAL && tok) headers["X-LL-Token"] = tok;
    const r = await fetch(STATION + path, { method: opts.body ? "POST" : opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
    return r.json();
  }

  // ---------- Status-Logik ----------
  const entry = (c) => S.entries[c.id] || {};
  const DONE = ["abgesendet", "bestaetigt", "bestaetigen"];
  function heuteErledigt(c) { const e = entry(c); return DONE.includes(e.status) && (!c.taeglich || e.last >= S.today); }
  function abgelaufen(c) { const t = tage(c.frist); return t !== null && t < 0; }
  function offen(c) { const e = entry(c); return !e.hidden && e.status !== "abgelehnt" && !abgelaufen(c) && !heuteErledigt(c) && !c.kosten; }
  function chOk(c) { return c.ch !== "nein"; }
  function job(c) { return S.engine.jobs.find((j) => j.id === c.id); }

  const FILTER = [
    ["offen", "Offen", (c) => offen(c)],
    ["neu", "Neu", (c) => offen(c) && c.gefunden >= isoMinus(1)],
    ["taeglich", "Täglich", (c) => offen(c) && c.taeglich],
    ["eil", "Eilt", (c) => offen(c) && tage(c.frist) !== null && tage(c.frist) <= 3],
    ["wert", "Wertvoll", (c) => offen(c) && (c.wert || 0) >= 1000],
    ["erledigt", "Erledigt", (c) => DONE.includes(entry(c).status)],
    ["weg", "Abgelehnt", (c) => entry(c).hidden || entry(c).status === "abgelehnt"],
    ["alle", "Alle", () => true],
  ];
  function isoMinus(d) { return new Date(Date.now() - d * 864e5).toISOString().slice(0, 10); }

  function liste() {
    const f = FILTER.find((x) => x[0] === S.filter) || FILTER[0];
    const q = S.q.toLowerCase();
    return S.data.contests.filter((c) => f[2](c)
      && (!S.kat || c.kategorie === S.kat)
      && (!S.land || chOk(c))
      && (!q || `${c.titel} ${c.veranstalter || ""} ${c.preis || ""} ${c.kategorie}`.toLowerCase().includes(q)))
      .sort((a, b) => S.sort === "wert" ? (b.wert || 0) - (a.wert || 0)
        : S.sort === "neu" ? (b.gefunden || "").localeCompare(a.gefunden || "")
        : (a.frist || "9999").localeCompare(b.frist || "9999"));
  }

  // ---------- Aktionen ----------
  async function setEntry(c, patch) {
    if (S.station && S.paired) {
      try { const r = await api("/api/entry/" + encodeURIComponent(c.id), { body: patch }); S.entries[c.id] = r.entry; render(); return; } catch (e) { note("Station: " + e.message); }
    }
    const e = (S.entries[c.id] ||= {});
    if ("hidden" in patch) e.hidden = patch.hidden;
    if (patch.status) { e.status = patch.status; e.last = S.today; }
    ls.set("entries", S.entries); render();
  }
  async function run(ids) {
    if (!S.station || !S.paired) { ids.slice(0, 8).forEach((id) => { const c = S.data.contests.find((x) => x.id === id); if (c) window.open(c.url, "_blank", "noopener"); }); note("Station nicht verbunden: Gewinnspiele wurden in neuen Tabs geöffnet."); return; }
    try { const r = await api("/api/run", { body: { ids } }); note(r.added ? `${r.added} Aufträge an die Station übergeben.` : "Schon in Arbeit."); S.sel.clear(); poll(); } catch (e) { note(e.message); }
  }
  const act = (path) => api(path, { body: {} }).then(poll).catch((e) => note(e.message));

  // ---------- Render ----------
  const VIEWS = [["leit", "Leitstand"], ["captcha", "Captcha-Runde"], ["liste", "Gewinnspiele"], ["gutscheine", "Gutscheine"], ["profil", "Profil"]];
  function tabs() {
    const T = $("tabs"); T.textContent = "";
    const need = S.engine.jobs.filter((j) => j.needsYou).length;
    const cnt = { captcha: need, liste: S.data.contests.filter(offen).length, gutscheine: S.coupons.length };
    VIEWS.forEach(([k, name]) => {
      if (k === "profil" && !LOCAL && !S.paired) return;
      const b = el("button", "tab", name); b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(S.view === k));
      if (cnt[k]) { const n = el("b", k === "captcha" ? "hot" : "", String(cnt[k])); b.appendChild(n); }
      b.onclick = () => { S.view = k; location.hash = k; show(); }; T.appendChild(b);
    });
  }
  function show() {
    const h = location.hash.replace("#", "");
    if (VIEWS.some((v) => v[0] === h)) S.view = h;
    document.querySelectorAll("[data-v]").forEach((e) => (e.hidden = e.dataset.v !== S.view));
    tabs();
  }

  function leitstand() {
    const C = S.data.contests, o = C.filter(offen);
    const need = S.engine.jobs.filter((j) => j.needsYou).length;
    const T = $("tiles"); T.textContent = "";
    [["Offen für dich", o.filter(chOk).length, ""], ["Neu (24 h)", o.filter((c) => c.gefunden >= isoMinus(1)).length, ""], ["Täglich fällig", o.filter((c) => c.taeglich).length, ""],
     ["Frist ≤ 3 Tage", o.filter((c) => tage(c.frist) !== null && tage(c.frist) <= 3).length, "hot"], ["Du bist dran", need, need ? "warn" : ""],
     ["Heute erledigt", Object.values(S.entries).filter((e) => DONE.includes(e.status) && e.last === S.today).length, "ok"],
     ["Insgesamt erledigt", Object.values(S.entries).filter((e) => DONE.includes(e.status)).length, "ok"]]
      .forEach(([t, n, c]) => { const d = el("div", "tile " + c); d.appendChild(el("b", null, String(n))); d.appendChild(el("span", null, t)); T.appendChild(d); });
    $("orbitN").textContent = o.filter(chOk).length;

    const K = $("ctl"); K.textContent = "";
    if (S.station && S.paired) {
      const n = S.settings?.auto?.batch || 30;
      K.appendChild(btn(`▶ Runde starten (${Math.min(n, S.eligible)})`, "pri big", () => api("/api/run", { body: { auto: n } }).then((r) => { note(`${r.added} Aufträge gestartet. Die Station öffnet ihr Chrome-Fenster.`); poll(); }).catch((e) => note(e.message)), "Nimmt die dringendsten offenen Gewinnspiele (Frist, täglich, Wert) und arbeitet sie parallel ab"));
      K.appendChild(btn("✉ Mails prüfen", "", () => { note("Prüfe Postfach…"); api("/api/mail", { body: {} }).then((r) => note(r.ok ? `Mails: ${r.geprueft} geprüft, ${r.geklickt} Bestätigungslinks geöffnet.` : r.msg)).catch((e) => note(e.message)); }));
      K.appendChild(btn("■ Warteschlange leeren", "", () => act("/api/stop")));
      const sw = el("label", "switch"); const cb = el("input"); cb.type = "checkbox"; cb.checked = !!S.settings?.auto?.enabled;
      cb.onchange = () => api("/api/settings", { body: { auto: { enabled: cb.checked } } }).then(poll);
      sw.appendChild(cb); sw.appendChild(document.createTextNode(`Autopilot (alle ${S.settings?.auto?.everyMin || 60} Min.)`)); K.appendChild(sw);
      const e = S.engine;
      $("ctlHint").textContent = `Station: ${e.running} in Arbeit · ${e.queue} wartend · ${need} brauchen dich · ${S.eligible} startbereit` + (S.lastMail?.at ? ` · Mails zuletzt ${new Date(S.lastMail.at).toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" })}` : "");
    } else if (S.station && !S.paired) {
      K.appendChild(el("p", "sub", "Die Station läuft auf diesem Mac, ist aber noch nicht mit dieser Seite gekoppelt. Öffne http://127.0.0.1:4777/#profil und klicke dort auf «Koppeln»."));
      $("ctlHint").textContent = "";
    } else {
      K.appendChild(el("p", "sub", LOCAL ? "Station antwortet nicht." : "Keine Station erreichbar. Starte auf dem Mac «Lucky Luke Station» (Doppelklick auf start-station.command). Bis dahin öffnen die Knöpfe die Gewinnspiele in neuen Tabs."));
      $("ctlHint").textContent = "";
    }
    // Radar
    const R = $("radar"); R.querySelectorAll(".blip").forEach((b) => b.remove());
    const slots = {};
    o.filter(chOk).forEach((c) => {
      const t = tage(c.frist); if (t === null || t > 21) return;
      const k = (slots[t] = (slots[t] || 0) + 1);
      const b = el("button", "blip" + (t <= 3 ? " e" : ""));
      b.style.left = (Math.max(t, 0) / 21) * 100 + "%"; b.style.top = Math.max(4, 136 - k * 12) + "px";
      b.title = `${c.titel} · Frist ${datum(c.frist)}`; b.setAttribute("aria-label", b.title);
      b.onclick = () => { S.view = "liste"; S.filter = "offen"; S.q = c.titel.slice(0, 30); $("q").value = S.q; location.hash = "liste"; render(); };
      R.appendChild(b);
    });
    const L = $("log"); L.textContent = "";
    (S.logs.length ? S.logs : ["Noch keine Einträge."]).slice(0, 40).forEach((t) => L.appendChild(el("li", null, t)));
  }

  function captcha() {
    const jobs = S.engine.jobs;
    const need = jobs.filter((j) => j.needsYou && j.open);
    const K = $("capCtl"); K.textContent = "";
    if (!S.station || !S.paired) { K.appendChild(el("p", "sub", "Die Captcha-Runde braucht die laufende Station.")); $("capList").textContent = ""; return; }
    K.appendChild(btn(`▶ Nächstes zeigen (${need.length})`, "pri big", () => next(0), "Taste N"));
    K.appendChild(btn("Erledigte ausblenden", "", () => act("/api/clear")));
    const s = el("span", "sub small", `${S.engine.running} in Arbeit · ${S.engine.queue} in der Warteschlange`); K.appendChild(s);
    const Lst = $("capList"); Lst.textContent = "";
    if (!jobs.length) { Lst.appendChild(el("div", "empty", "Keine Aufträge. Starte im Leitstand eine Runde oder wähle in «Gewinnspiele» aus.")); return; }
    jobs.forEach((j, i) => {
      const fin = ["abgesendet", "bestätigen"].includes(j.status), err = ["fehler", "kein formular"].includes(j.status);
      const d = el("article", "cap" + (fin ? " fin" : err ? " err" : "") + (j.needsYou && need[S.capIdx]?.id === j.id ? " now" : ""));
      d.appendChild(el("div", "ix", fin ? "✓" : err ? "!" : j.needsYou ? "●" : "…"));
      const b = el("div"); b.appendChild(el("h3", null, j.titel)); b.appendChild(el("p", null, `${j.status.toUpperCase()} · ${j.msg || ""}`)); d.appendChild(b);
      const a = el("div", "acts");
      if (j.needsYou) {
        if (j.mailto) { const m = el("a", "btn pri", "✉ Mail senden"); m.href = j.mailto; m.title = "Öffnet dein Mailprogramm mit fertiger Teilnahme-Mail"; a.appendChild(m); }
        a.appendChild(btn("Zeigen", j.mailto ? "" : "pri", () => api("/api/focus/" + encodeURIComponent(j.id), { body: {} })));
        a.appendChild(btn("Erledigt", "ok", () => act("/api/done/" + encodeURIComponent(j.id))));
        a.appendChild(btn("Überspringen", "", () => act("/api/skip/" + encodeURIComponent(j.id))));
      } else if (err) {
        a.appendChild(btn("Nochmals", "", () => run([j.id])));
        const l = link(j.url, "Öffnen"); if (l) a.appendChild(l);
      }
      d.appendChild(a); Lst.appendChild(d);
    });
  }
  function next(step) {
    const need = S.engine.jobs.filter((j) => j.needsYou && j.open);
    if (!need.length) return note("Nichts offen – alles erledigt.");
    S.capIdx = (S.capIdx + step + need.length) % need.length;
    api("/api/focus/" + encodeURIComponent(need[S.capIdx].id), { body: {} }).catch((e) => note(e.message));
    captcha();
  }
  document.addEventListener("keydown", (e) => {
    if (S.view !== "captcha" || /input|select|textarea/i.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    const need = S.engine.jobs.filter((j) => j.needsYou && j.open), cur = need[S.capIdx];
    if (e.key === "n" || e.key === "N") next(1);
    if ((e.key === "d" || e.key === "D") && cur) act("/api/done/" + encodeURIComponent(cur.id)).then(() => next(0));
    if ((e.key === "s" || e.key === "S") && cur) act("/api/skip/" + encodeURIComponent(cur.id)).then(() => next(0));
  });

  function row(c) {
    const t = tage(c.frist), e = entry(c), j = job(c);
    const r = el("article", "row" + (heuteErledigt(c) ? " done" : ""));
    const stub = el("div", "stub" + (t !== null && t <= 3 && offen(c) ? " eil" : ""));
    stub.appendChild(el("b", null, t === null ? "offen" : t < 0 ? "vorbei" : t === 0 ? "heute" : t + (t === 1 ? " Tag" : " Tage")));
    stub.appendChild(el("small", null, "Frist " + datum(c.frist)));
    r.appendChild(stub);
    const mn = el("div", "main"), top = el("div", "top"), l = el("div");
    l.appendChild(el("h2", null, c.titel));
    l.appendChild(el("div", "org", [c.veranstalter, c.quelle].filter(Boolean).join(" · ")));
    top.appendChild(l);
    if (c.wert) top.appendChild(el("div", "prize", chf(c.wert)));
    mn.appendChild(top);
    if (c.preis && c.preis !== c.titel) mn.appendChild(el("p", "desc", c.preis));
    const p = el("div", "pills");
    p.appendChild(el("span", "pill cy", c.kategorie || "Sonstiges"));
    p.appendChild(el("span", "pill " + (c.ch === "ok" ? "good" : c.ch === "nein" ? "crit" : "warn"), c.ch === "ok" ? "CH ✓" : c.ch === "nein" ? c.land : "CH unklar"));
    if (c.taeglich) p.appendChild(el("span", "pill", "Täglich"));
    if (c.captcha) p.appendChild(el("span", "pill warn", "Captcha"));
    if (c.newsletter) p.appendChild(el("span", "pill", "Newsletter"));
    if (c.kosten) p.appendChild(el("span", "pill crit", "Kostet etwas"));
    if (c.gefunden >= isoMinus(1)) p.appendChild(el("span", "pill good", "Neu"));
    if (e.status && e.status !== "offen") p.appendChild(el("span", "pill " + (DONE.includes(e.status) ? "good" : e.status === "fehler" ? "crit" : ""), ({ abgesendet: "Abgesendet", bestaetigt: "Bestätigt", bestaetigen: "Mail bestätigen", fehler: "Fehler", abgelehnt: "Abgelehnt" })[e.status] || e.status) );
    if (e.last) p.appendChild(el("span", "pill", "zuletzt " + datum(e.last)));
    if (j) p.appendChild(el("span", "pill warn", "Station: " + j.status));
    mn.appendChild(p);
    if (c.hinweis) mn.appendChild(el("p", "desc", "Hinweis: " + c.hinweis));
    const a = el("div", "acts");
    if (offen(c)) {
      const sel = el("label", "switch"); const cb = el("input"); cb.type = "checkbox"; cb.checked = S.sel.has(c.id);
      cb.onchange = () => { cb.checked ? S.sel.add(c.id) : S.sel.delete(c.id); bulk(); }; sel.appendChild(cb); a.appendChild(sel);
      a.appendChild(btn(S.station && S.paired ? "Teilnehmen" : "Öffnen", "pri", () => run([c.id])));
    }
    const go = link(c.url, "Zur Seite"); if (go) a.appendChild(go);
    if (!heuteErledigt(c)) a.appendChild(btn("Erledigt", "ok", () => setEntry(c, { status: "abgesendet" }), "Von Hand teilgenommen"));
    if (e.hidden || e.status === "abgelehnt") a.appendChild(btn("Wieder einblenden", "", () => setEntry(c, { hidden: false, status: "offen" })));
    else a.appendChild(btn("Ablehnen", "", () => setEntry(c, { hidden: true }), "Ausblenden"));
    mn.appendChild(a);
    r.appendChild(mn);
    return r;
  }
  function bulk() {
    const B = $("bulk"); B.textContent = "";
    const v = liste().filter(offen);
    B.appendChild(el("span", null, `${v.length} Einträge`));
    if (S.sel.size) B.appendChild(btn(`Ausgewählte teilnehmen (${S.sel.size})`, "pri", () => run([...S.sel])));
    if (v.length) B.appendChild(btn(`Alle ${Math.min(v.length, 40)} hier teilnehmen`, "", () => run(v.slice(0, 40).map((c) => c.id)), "Die ersten 40 der aktuellen Liste"));
    if (S.sel.size) B.appendChild(btn("Auswahl leeren", "", () => { S.sel.clear(); render(); }));
  }
  function list() {
    const C = $("chips"); C.textContent = "";
    FILTER.forEach(([k, name, f]) => {
      const n = S.data.contests.filter((c) => f(c) && (!S.land || chOk(c))).length;
      const b = el("button", "chip", name); b.appendChild(el("i", null, String(n))); b.setAttribute("aria-pressed", String(S.filter === k));
      b.onclick = () => { S.filter = k; ls.set("filter", k); S.limit = 80; render(); }; C.appendChild(b);
    });
    const K = $("kat"); const kats = [...new Set(S.data.contests.map((c) => c.kategorie || "Sonstiges"))].sort();
    if (K.options.length !== kats.length + 1) { K.length = 1; kats.forEach((k) => { const o = el("option", null, k); o.value = k; K.appendChild(o); }); K.value = S.kat; }
    bulk();
    const L = $("list"); L.textContent = "";
    const v = liste();
    if (!v.length) L.appendChild(el("div", "empty", S.data.contests.length ? "Nichts passt zu diesem Filter." : "Daten werden geladen…"));
    v.slice(0, S.limit).forEach((c) => L.appendChild(row(c)));
    $("more").hidden = v.length <= S.limit;
  }
  function coupons() {
    const G = $("coupons"); G.textContent = "";
    if (!S.coupons.length) { G.appendChild(el("p", "sub", "Keine Gutscheine erfasst.")); return; }
    S.coupons.slice().sort((a, b) => (b.wert_chf || 0) - (a.wert_chf || 0)).forEach((c) => {
      const d = el("article", "card"); d.appendChild(el("div", "org", `${c.anbieter || ""} · ${c.kategorie || ""}`)); d.appendChild(el("h4", null, c.titel));
      if (c.einloesung) d.appendChild(el("p", null, c.einloesung)); if (c.bedingungen) d.appendChild(el("p", null, c.bedingungen));
      if (c.gueltig_bis) d.appendChild(el("p", null, "Gültig bis " + datum(c.gueltig_bis)));
      const a = link(c.url, "Zum Angebot"); if (a) d.appendChild(a); G.appendChild(d);
    });
  }

  // Profil & Einstellungen
  const PF = [["anrede", "Anrede", ["Herr", "Frau"]], ["vorname", "Vorname"], ["nachname", "Nachname"], ["email", "E-Mail für Gewinnspiele"], ["telefon", "Telefon"], ["strasse", "Strasse"], ["hausnr", "Hausnummer"], ["plz", "PLZ"], ["ort", "Ort"], ["land", "Land"], ["geburtsdatum", "Geburtsdatum (TT.MM.JJJJ)"]];
  async function profil() {
    const F = $("pform"); if (F.dataset.done) return;
    if (!LOCAL) { F.innerHTML = ""; F.appendChild(el("p", "sub full", "Das Profil lässt sich nur auf dem Mac (http://127.0.0.1:4777) bearbeiten.")); }
    else {
      let p = {}; try { p = await api("/api/profile"); } catch {}
      F.textContent = "";
      PF.forEach(([k, label, opts]) => {
        const l = el("label", null, label); let i;
        if (opts) { i = el("select"); opts.forEach((o) => { const x = el("option", null, o); i.appendChild(x); }); } else { i = el("input"); i.type = k === "email" ? "email" : "text"; }
        i.name = k; i.value = p[k] || (k === "land" ? "Schweiz" : ""); l.appendChild(i); F.appendChild(l);
      });
      const sb = btn("Profil speichern", "pri", async () => { const d = Object.fromEntries(new FormData(F)); await api("/api/profile", { body: d }); note("Profil gespeichert."); poll(); });
      F.appendChild(sb);
    }
    F.dataset.done = 1;
    // Einstellungen
    const SF = $("sform"); SF.textContent = "";
    if (S.settings) {
      const num = (k, label, v) => { const l = el("label", null, label); const i = el("input"); i.type = "number"; i.min = 1; i.max = 40; i.value = v; i.onchange = () => api("/api/settings", { body: k.includes(".") ? { auto: { [k.split(".")[1]]: Number(i.value) } } : { [k]: Number(i.value) } }).then(poll); l.appendChild(i); SF.appendChild(l); };
      num("parallel", "Tabs parallel", S.settings.parallel);
      num("maxOffen", "Max. offene Captcha-Tabs", S.settings.maxOffen);
      num("auto.batch", "Aufträge pro Runde", S.settings.auto.batch);
      num("auto.everyMin", "Autopilot alle … Minuten", S.settings.auto.everyMin);
      num("mailEveryMin", "Mails prüfen alle … Minuten", S.settings.mailEveryMin);
      const chk = (k, label, v, sub) => { const l = el("label", "switch"); const i = el("input"); i.type = "checkbox"; i.checked = v; i.onchange = () => api("/api/settings", { body: sub ? { auto: { [k]: i.checked } } : { [k]: i.checked } }).then(poll); l.appendChild(i); l.appendChild(document.createTextNode(label)); SF.appendChild(l); };
      chk("autoSubmit", "Ohne Captcha selbst absenden", S.settings.autoSubmit);
      chk("closeDone", "Erledigte Tabs schliessen", S.settings.closeDone);
      chk("nurSchweiz", "Nur «CH ✓» automatisch", S.settings.auto.nurSchweiz, true);
    } else SF.appendChild(el("p", "sub full", "Nur mit laufender Station."));
    const PC = $("pairCtl"); PC.textContent = "";
    if (LOCAL) {
      const pages = ls.get("pagesUrl", "https://dejdej-dev.github.io/luckyluke/");
      const inp = el("input"); inp.value = pages; inp.style.minWidth = "280px"; inp.setAttribute("aria-label", "Adresse der GitHub-Seite");
      PC.appendChild(inp);
      PC.appendChild(btn("Koppeln", "pri", async () => { const { token } = await api("/api/pair"); ls.set("pagesUrl", inp.value); window.open(inp.value.replace(/#.*$/, "") + "#token=" + token, "_blank", "noopener"); }));
    } else PC.appendChild(el("p", "sub", S.paired ? "Gekoppelt ✓" : "Nicht gekoppelt."));
  }

  function header() {
    $("stDot").className = "dot " + (S.station && S.paired ? "on" : S.station ? "" : "off");
    $("stText").textContent = S.station && S.paired ? "Station verbunden" + (S.profileOk ? "" : " · Profil fehlt") : S.station ? "Station gefunden, nicht gekoppelt" : "Ohne Station (nur Übersicht)";
    const u = S.data.updated ? new Date(S.data.updated) : null;
    $("dataInfo").textContent = `${S.data.contests.length} Gewinnspiele · Suche ${u ? u.toLocaleString("de-CH", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "–"}`;
    $("foot").textContent = S.data.stats ? "Quellen: " + Object.entries(S.data.stats).filter(([, v]) => typeof v === "object").map(([k, v]) => `${k} ${v.gefunden ?? "!"}`).join(" · ") : "";
  }

  function render() { header(); leitstand(); captcha(); list(); coupons(); show(); if (S.view === "profil") profil(); }

  // ---------- Laden ----------
  async function loadData() {
    try { const r = await fetch("contests.json?t=" + Date.now()); S.data = await r.json(); } catch { note("Daten konnten nicht geladen werden."); }
    try { const r = await fetch("gutscheine.json"); S.coupons = (await r.json()).gutscheine || []; } catch {}
  }
  let polling = false;
  async function poll() {
    if (polling) return; polling = true;
    try {
      const ping = await api("/api/ping");
      S.station = !!ping.station; S.paired = !!ping.paired; S.profileOk = !!ping.profile;
      if (S.paired) {
        const st = await api("/api/state");
        S.entries = st.entries; S.settings = st.settings; S.today = st.today; S.engine = st.engine; S.logs = st.logs; S.lastMail = st.lastMail; S.eligible = st.eligible;
        ls.set("entries", S.entries);
      }
    } catch { S.station = false; S.paired = false; }
    polling = false;
    render();
  }

  $("q").addEventListener("input", (e) => { S.q = e.target.value.trim(); S.limit = 80; list(); });
  $("kat").addEventListener("change", (e) => { S.kat = e.target.value; list(); });
  $("land").value = S.land;
  $("land").addEventListener("change", (e) => { S.land = e.target.value; ls.set("land", S.land); list(); });
  $("sort").addEventListener("change", (e) => { S.sort = e.target.value; list(); });
  $("more").addEventListener("click", () => { S.limit += 80; list(); });
  addEventListener("hashchange", () => { show(); if (S.view === "profil") profil(); });

  (async () => {
    show();
    await loadData();
    render();
    await poll();
    setInterval(poll, 3000);
    setInterval(loadData, 10 * 60e3);
  })();

  // Boot-Zeile & Sternenhimmel
  (function () { const t = "SYSTEM BEREIT · SUCHE · VORAUSFÜLLEN · CAPTCHA-RUNDE", b = $("boot"); let i = 0;
    if (matchMedia("(prefers-reduced-motion:reduce)").matches) { b.textContent = t; return; }
    const h = setInterval(() => { b.textContent = t.slice(0, ++i) + (i < t.length ? "▌" : ""); if (i >= t.length) clearInterval(h); }, 30); })();
  (function () { const c = $("sky"), x = c.getContext("2d"), still = matchMedia("(prefers-reduced-motion:reduce)").matches; let W, H; const St = [];
    const size = () => { W = c.width = innerWidth; H = c.height = innerHeight; }; size(); addEventListener("resize", size);
    for (let i = 0; i < 120; i++) St.push({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8, p: Math.random() * 6.28 });
    function draw(t) { x.clearRect(0, 0, W, H);
      const g = x.createRadialGradient(W * 0.8, H * 0.1, 0, W * 0.8, H * 0.1, Math.max(W, H) * 0.7); g.addColorStop(0, "rgba(60,90,220,.16)"); g.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = g; x.fillRect(0, 0, W, H);
      St.forEach((s) => { if (!still) { s.x -= s.z * 0.00012; if (s.x < 0) s.x = 1; } const a = 0.35 + 0.45 * Math.sin(t / 900 + s.p); x.fillStyle = `rgba(170,225,255,${(a * s.z).toFixed(3)})`; x.fillRect(s.x * W, s.y * H, s.z * 1.8, s.z * 1.8); });
      if (!still) requestAnimationFrame(draw); }
    requestAnimationFrame(draw); })();
})();
