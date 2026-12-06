// Ausfüll-Logik: Cookie-Banner, Formular finden, Felder zuordnen, Captcha erkennen, absenden, Erfolg prüfen.

const REJECT_COOKIES = /^(alle ablehnen|ablehnen|nur notwendige|nur erforderliche|nur essenzielle|notwendige cookies|nur technisch notwendige|reject all|reject|decline|deny|refuser|tout refuser|necessary only|only necessary|weiter ohne einwilligung|ohne zustimmung fortfahren)/i;
const ACCEPT_COOKIES = /^(einwilligen|alle akzeptieren|akzeptieren|alle zulassen|zustimmen|einverstanden|accept all|accept|agree|allow all|tout accepter|accepter|ok|verstanden|alles klar)/i;
const CMP_REJECT = [
  "#onetrust-reject-all-handler", "#CybotCookiebotDialogBodyButtonDecline", ".cmpboxbtnno", "[data-testid=uc-deny-all-button]",
  "#didomi-notice-disagree-button", ".cc-deny", "#cookiescript_reject", ".fc-cta-do-not-consent", "button[data-cookiefirst-action=reject]",
];

const ENTER = /^(jetzt )?(mitmachen|teilnehmen|gewinnen|zum gewinnspiel|zum wettbewerb|zur teilnahme|türchen öffnen|jetzt teilnehmen|jetzt mitmachen|zum formular|participate|enter( now)?|join now|play now|jetzt spielen)\b/i;
const SUBMIT = /^(jetzt )?(absenden|abschicken|senden|teilnehmen|mitmachen|gewinnen|teilnahme absenden|registrieren|anmelden|submit|send|enter|participer|envoyer|los|weiter|jetzt gewinnen|antwort senden|daten absenden|teilnahme bestätigen)\b/i;
export const SUCCESS = /(vielen dank|danke für|danke,|dankeschön|herzlichen dank|merci|erfolgreich (übermittelt|eingegangen|registriert|teilgenommen)|teilnahme (ist |war )?(eingegangen|bestätigt|registriert|erfolgreich|erhalten)|du bist dabei|sie sind dabei|you'?re in|thank you|thanks for|entry (has been )?received|wir haben (ihre|deine) (anmeldung|teilnahme|daten) erhalten|e-?mail (wurde )?(gesendet|verschickt)|bitte bestätige|bitte bestätigen sie|bestätigungs-?mail|check your (inbox|email)|nur einmal möglich|bereits teilgenommen)/i;
const NEEDS_MAIL = /(bitte bestätige|bitte bestätigen sie|bestätigungs-?mail|check your (inbox|email)|e-?mail (wurde )?(gesendet|verschickt)|double.?opt)/i;

const HONEYPOT = /(honeypot|nicht ausfüllen|bitte leer|leave (this )?(field )?(blank|empty)|do not fill|hp_|_gotcha|website_url|fax_only|bitte nichts eintragen|nichts eintragen)/i;
const NEVER_CHECK = /(probe-?abo|abonnement|abo bestellen|kostenpflichtig|test-?abo|zeitschrift bestellen|kaufen|bestellung)/i;
const ACCEPT_CHECK = /(teilnahmebedingung|agb|datenschutz|bedingungen|terms|privacy|einverstanden|zustimm|akzeptier|consent|regeln|volljährig|18 jahre|älter als 18|mindestens 18|ich bestätige|gelesen|rules|conditions|einwillig)/i;
const NEWSLETTER = /(newsletter|werbung|marketing|angebote|informiert|news|e-?mail-?updates|kontaktier|partner)/i;

/** Ordnet ein Feld anhand seiner Beschreibung einem Profil-Schlüssel zu. */
export function classify(f, hasFirst) {
  const d = f.desc;
  if (f.type === "hidden" || HONEYPOT.test(d) || f.hiddenish) return "skip";
  if (f.tag === "input" && ["checkbox"].includes(f.type)) {
    if (NEVER_CHECK.test(d)) return "nocheck";
    if (ACCEPT_CHECK.test(d)) return "check";
    if (NEWSLETTER.test(d)) return f.required ? "check" : "nocheck";
    return f.required ? "check" : "unknown-check";
  }
  if (f.type === "email" || /e-?mail|courriel/.test(d)) return /best[äa]tig|wiederhol|confirm|repeat/.test(d) ? "email" : "email";
  if (f.type === "tel" || /telefon|phone|handy|mobil|natel|\btel\b|rufnummer/.test(d)) return "telefon";
  if (f.type === "date") return "geburtsdatum_iso";
  if (/anrede|salutation|geschlecht|gender|civilit|^titel/.test(d)) return "anrede";
  if (/vorname|first.?name|given.?name|prénom|prenom|fname|firstname/.test(d)) return "vorname";
  if (/nachname|last.?name|family.?name|surname|lname|familienname|lastname/.test(d)) return "nachname";
  if (/(plz|postleitzahl).*(ort|stadt)|zip.*city/.test(d)) return "plz_ort";
  if (/hausnummer|hausnr|house.?n|street.?number|^nr\b|\bnr\.?$|numéro/.test(d)) return "hausnr";
  if (/plz|postleitzahl|\bzip\b|postal|postcode|npa/.test(d)) return "plz";
  if (/strasse|straße|street|adresse|address|rue\b/.test(d) && !/e-?mail|ip/.test(d)) return "strasse";
  if (/\bort\b|stadt|city|wohnort|town|ortschaft|locality|localité|ville/.test(d)) return "ort";
  if (/\bland\b|country|pays|staat|nation/.test(d)) return "land";
  if (/jahrgang|geburtsjahr|year of birth|birth.?year/.test(d)) return "geb_jahr";
  if (/geburt|birth|geb\.|dob|birthday|né le/.test(d) || /^(birth|dob|geb)/.test(f.own || "")) {
    if (f.tag === "select") {
      const o = f.own || "";
      if (/(^|[^a-z])(day|tag|dd|jour)([^a-z]|$)/.test(o)) return "geb_tag";
      if (/(^|[^a-z])(month|monat|mm|mois)([^a-z]|$)/.test(o)) return "geb_monat";
      if (/(^|[^a-z])(year|jahr|yyyy|jjjj|année)([^a-z]|$)/.test(o)) return "geb_jahr";
      const n = (f.options || []).filter((x) => x.v).length;
      if (n >= 28 && n <= 31) return "geb_tag";
      if (n === 12) return "geb_monat";
      if (n > 40) return "geb_jahr";
    }
    return "geburtsdatum";
  }
  if (/^(name|ihr name|dein name|vollständiger name|full.?name|your name)\b/.test(d) || /\bname\b/.test(d)) return hasFirst ? "nachname" : "name";
  return "unknown";
}

/** Sammelt Felder eines Frames und markiert sie mit data-ll. Läuft im Browser. */
function scanFields() {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  const labelOf = (el) => {
    let t = "";
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) t += " " + l.innerText; }
    const pl = el.closest("label"); if (pl) t += " " + pl.innerText;
    const al = el.getAttribute("aria-labelledby");
    if (al) al.split(/\s+/).forEach((i) => { const x = document.getElementById(i); if (x) t += " " + x.innerText; });
    if (!t.trim()) {
      // vorheriger Text im Container
      const box = el.closest("div,p,li,td,fieldset");
      if (box) t += " " + (box.innerText || "").slice(0, 160);
    }
    return t;
  };
  const out = [];
  let n = 0;
  document.querySelectorAll("input,select,textarea").forEach((el) => {
    const type = (el.getAttribute("type") || (el.tagName === "SELECT" ? "select" : el.tagName === "TEXTAREA" ? "textarea" : "text")).toLowerCase();
    if (["submit", "button", "image", "reset", "file", "search", "password"].includes(type)) return;
    const visible = vis(el) || (["checkbox", "radio"].includes(type) && el.closest("label") && vis(el.closest("label")));
    if (type !== "hidden" && !visible) return;
    const id = "f" + n++;
    el.setAttribute("data-ll", id);
    const desc = [labelOf(el), el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label"), el.getAttribute("autocomplete"), el.getAttribute("title")]
      .filter(Boolean).join(" ").toLowerCase().replace(/\s+/g, " ").replace(/\*/g, "").trim().slice(0, 300);
    const f = {
      id, tag: el.tagName.toLowerCase(), type, name: el.name || "", desc,
      required: el.required || el.getAttribute("aria-required") === "true" || /\*/.test(labelOf(el)),
      value: el.value || "", checked: !!el.checked,
      hiddenish: (el.tabIndex === -1 && type !== "checkbox" && type !== "radio" && /hp|honey|trap|bot/i.test(el.name + el.id + el.className))
        || (() => { const fm = el.closest("form,[id*=comment i],[class*=comment i],[id*=respond i]"); if (!fm) return false; const sig = (fm.id + " " + fm.className + " " + (fm.getAttribute("action") || "") + " " + (fm.getAttribute("role") || "")).toLowerCase(); return /comment|kommentar|respond|disqus|search|suche|login|signin|anmelden|newsletter-?(form|signup|box)/.test(sig) || fm.querySelector("textarea[name*=comment i],textarea[id*=comment i]") != null; })(),
    };
    f.own = [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label"), el.tagName === "SELECT" && el.options[0] ? el.options[0].text : ""].filter(Boolean).join(" ").toLowerCase().replace(/[_\-\[\]]/g, " ");
    if (el.tagName === "SELECT") f.options = [...el.options].map((o) => ({ v: o.value, t: o.text.trim() })).slice(0, 400);
    if (type === "radio") f.radioLabel = labelOf(el).trim().slice(0, 80).toLowerCase();
    out.push(f);
  });
  const captcha = !!document.querySelector(".g-recaptcha:not([data-size=invisible]),.h-captcha,.cf-turnstile,.frc-captcha,[data-sitekey]:not([data-size=invisible]),img[alt*=aptcha i],img[src*=captcha i],input[name*=captcha i]");
  return { fields: out, captcha, text: (document.body?.innerText || "").slice(0, 15000) };
}

export function profileValue(key, p) {
  const [tag, monat, jahr] = (p.geburtsdatum || "").split(".");
  switch (key) {
    case "vorname": return p.vorname;
    case "nachname": return p.nachname;
    case "name": return `${p.vorname} ${p.nachname}`;
    case "email": return p.email;
    case "telefon": return p.telefon;
    case "strasse": return p._mitNr ? `${p.strasse} ${p.hausnr}` : p.strasse;
    case "hausnr": return p.hausnr;
    case "plz": return p.plz;
    case "ort": return p.ort;
    case "plz_ort": return `${p.plz} ${p.ort}`;
    case "land": return p.land || "Schweiz";
    case "geburtsdatum": return p.geburtsdatum;
    case "geburtsdatum_iso": return `${jahr}-${monat}-${tag}`;
    case "geb_tag": return String(Number(tag));
    case "geb_monat": return String(Number(monat));
    case "geb_jahr": return jahr;
    default: return null;
  }
}

function pickOption(options, key, p) {
  const want = {
    anrede: p.anrede === "Frau" ? /^(frau|mrs|ms|madame|weiblich|female|w)\b/i : /^(herr|mr|monsieur|männlich|male|m)\b/i,
    land: /^(schweiz|switzerland|suisse|svizzera|ch)\b/i,
  }[key];
  if (want) return options.find((o) => want.test(o.t) || want.test(o.v));
  const val = profileValue(key, p);
  if (!val) return null;
  return options.find((o) => o.t === val || o.v === val || Number(o.t) === Number(val) || Number(o.v) === Number(val))
    || (key === "geb_monat" ? options.filter((o) => o.v)[Number(val) - 1 + (options[0]?.v ? 0 : 0)] : null);
}

const ENTER2 = /(hier|jetzt)\b[^.]{0,40}(am |beim )?(gewinnspiel|verlosung|wettbewerb)?[^.]{0,10}teil(nehmen|nahme)|zum (gewinnspiel|teilnahme)formular|zur verlosung|zum gewinnspiel\b|teilnahmeformular/i;

/** Link zum eigentlichen Formular finden, wenn der Linktext nur «hier» ist. */
async function followEntryLink(page) {
  const href = await page.evaluate(() => {
    const re = /(am|beim|zum) (gewinnspiel|wettbewerb|verlosung)[^.]{0,20}teil|gewinnspielformular|teilnahmeformular|hier (können sie|kannst du)[^.]{0,30}teilnehmen/i;
    for (const a of document.querySelectorAll("a[href]")) {
      const ctx = (a.innerText + " " + (a.parentElement?.innerText || "")).slice(0, 300);
      if (re.test(ctx) && /^https?:/.test(a.href) && a.href.split("#")[0] !== location.href.split("#")[0] && a.offsetParent) return a.href;
    }
    return null;
  }).catch(() => null);
  if (!href) return false;
  await page.goto(href, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
  return true;
}

async function clickByText(frame, re, { roles = ["button", "link"], timeout = 1500 } = {}) {
  for (const role of roles) {
    const loc = frame.getByRole(role, { name: re });
    const n = await loc.count().catch(() => 0);
    for (let i = 0; i < Math.min(n, 4); i++) {
      const el = loc.nth(i);
      if (await el.isVisible().catch(() => false)) {
        try { await el.click({ timeout }); return true; } catch {}
      }
    }
  }
  return false;
}

const PAYWALL = /contentpass|pur-?abo|\/abo\b|\/plan\/|checkout|subscribe|abonnieren/i;
const PAYWALL_TEXT = /ablehnen (&|und) abo|pur[- ]?abo|werbefrei (lesen|nutzen)|contentpass|ohne werbung für|mit werbung (lesen|weiter)/i;

async function acceptCookies(page) {
  for (const frame of page.frames()) if (await clickByText(frame, ACCEPT_COOKIES, { roles: ["button", "link"] })) return true;
  return false;
}

export async function dismissCookies(page) {
  const start = page.url();
  // «Pay or Okay»-Banner (Pur-Abo): Ablehnen führt zu einem Abo → nie ablehnen, sondern akzeptieren (Regel: niemals Kosten)
  const texts = await Promise.all(page.frames().map((f) => f.evaluate(() => (document.body?.innerText || "").slice(0, 6000)).catch(() => "")));
  if (PAYWALL_TEXT.test(texts.join(" "))) { if (await acceptCookies(page)) return "akzeptiert (Pur-Abo-Banner)"; }
  let res = null;
  outer: for (const frame of page.frames()) {
    for (const sel of CMP_REJECT) {
      const el = frame.locator(sel).first();
      if (await el.isVisible().catch(() => false)) { try { await el.click({ timeout: 1500 }); res = "abgelehnt"; break outer; } catch {} }
    }
  }
  if (!res) for (const frame of page.frames()) if (await clickByText(frame, REJECT_COOKIES, { roles: ["button", "link"] })) { res = "abgelehnt"; break; }
  if (res) {
    await page.waitForTimeout(1500);
    if (PAYWALL.test(page.url()) && !PAYWALL.test(start)) {
      // Ablehnen hat auf eine Abo-Seite geführt → zurück und akzeptieren
      await page.goto(start, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2000);
      return (await acceptCookies(page)) ? "akzeptiert (Ablehnen führte zu Abo)" : "abo-falle";
    }
    return res;
  }
  // Cookie-Wand ohne Ablehnen: akzeptieren (Regel aus v1: Teilnahme nicht behindern)
  for (const frame of page.frames()) {
    const banner = frame.locator("[id*=cookie i],[class*=cookie i],[id*=consent i],[class*=consent i],[id*=cmp i]").first();
    if (await banner.isVisible().catch(() => false)) {
      if (await clickByText(frame, ACCEPT_COOKIES, { roles: ["button", "link"] })) return "akzeptiert";
    }
  }
  return null;
}

async function scanAll(page) {
  const res = [];
  for (const frame of page.frames()) {
    const u = frame.url();
    if (/recaptcha|hcaptcha|turnstile|challenges\.cloudflare|doubleclick|googletagmanager|facebook|youtube/.test(u)) continue;
    try {
      const r = await frame.evaluate(scanFields);
      res.push({ frame, ...r });
    } catch {}
  }
  const captchaFrame = page.frames().some((f) => /recaptcha\/(api2|enterprise)\/anchor|hcaptcha\.com\/captcha|challenges\.cloudflare\.com|friendlycaptcha/.test(f.url()));
  return { frames: res, captcha: captchaFrame || res.some((r) => r.captcha) };
}

const personalCount = (frames) => frames.reduce((n, r) => n + r.fields.filter((f) => !f.hiddenish && f.type !== "hidden" && (/e-?mail|vorname|nachname|first|last|name/.test(f.desc) || f.type === "email")).length, 0);

/**
 * Füllt das Formular aus. Liefert { filled, unknown[], captcha, ready, notes[] }.
 */
/** Mail-Teilnahme: Adresse und Kennwort aus dem Seitentext ziehen. */
export function mailEntry(text, titel = "") {
  const t = (text || "").replace(/\s+/g, " ");
  const to = t.match(/[\w.+-]*(gewinn|verlos|contest|aktion|redaktion|leser|info)[\w.+-]*@[\w-]+(\.[\w-]+)+/i)?.[0] || t.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0];
  if (!to) return null;
  const cands = [
    ...[...t.matchAll(/(?:kennwort|stichwort|betreff)[:\s]*[„"«»“']([^„"«»“”']{2,90})[“”"»«']/gi)].map((m) => m[1]),
    ...[...t.matchAll(/(?:kennwort|stichwort|betreff)[:\s]+([^.,;„"«“]{2,60}?)(?=\s+(?:Die|Der|Das|Einsendeschluss|Teilnahmeschluss|Teilnahme|Viel|Wir|Bitte|Unter)\b|[.,;]|$)/gi)].map((m) => m[1]),
  ].map((k) => k.trim()).filter(Boolean);
  // Seiten listen oft mehrere Gewinnspiele: das Stichwort nehmen, das am besten zum Titel passt
  const words = (titel.toLowerCase().match(/[a-zäöüé0-9]{3,}/g) || []).filter((w) => !/gewinnspiel|verlosung|magazin/.test(w));
  const score = (k) => words.filter((w) => k.toLowerCase().includes(w)).length;
  const best = cands.length ? cands.reduce((a, b) => (score(b) > score(a) ? b : a)) : null;
  const sicher = !best || cands.length === 1 || score(best) > 0;
  return { to: to.replace(/\.$/, ""), betreff: best || "Gewinnspiel", sicher };
}

/** Warum gibt es kein Formular? Liefert einen kurzen Grund. */
export function noFormReason(text) {
  const t = (text || "").toLowerCase();
  if (/(einloggen|anmelden|melde dich an|log ?in|registrier\w*)[^.]{0,40}(um (an|am|teilzunehmen|mitzumachen)|zur teilnahme|zum mitmachen)|(teilnahme|teilnehmen|mitmachen)[^.]{0,40}(nur|bitte|zuerst)[^.]{0,30}(einloggen|anmelden|log ?in|registrier)|nur für (registrierte|eingeloggte|mitglieder)|jetzt einloggen und (mitmachen|teilnehmen)/.test(t)) return "Login nötig";
  if (/(e-?mail|mail)[\s\S]{0,160}(kennwort|stichwort|betreff)[:\s]|(e-?mail|mail) (an|mit dem betreff)|schick(e|t) (uns )?(eine|ein) (mail|e-mail)|schreib(e|t) (uns )?(eine|ein) (mail|e-mail)|betreff[:\s]/.test(t)) return "Teilnahme per E-Mail";
  if (/(instagram|facebook|tiktok)[^.]{0,60}(kommentier|like|folge|markier)/.test(t)) return "Social-Media-Gewinnspiel";
  if (/(anrufen|ruf(en sie)? an|telefonisch|hotline|0137|sms mit)/.test(t)) return "Teilnahme per Telefon/SMS";
  if (/wartung|maintenance|nicht verfügbar|not available/.test(t)) return "Seite nicht verfügbar";
  if (/beendet|abgelaufen|vorbei|ended|closed|gewinner (wurden|stehen) fest/.test(t)) return "Gewinnspiel beendet";
  return "Kein Formular erkannt";
}

async function scrollThrough(page) {
  try {
    await page.evaluate(async () => {
      const h = document.body?.scrollHeight || 0;
      for (let y = 0; y < Math.min(h, 12000); y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
      window.scrollTo(0, 0);
    });
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(1200);
  } catch {}
}

export async function fillForm(page, profile, { answers = {}, titel = "" } = {}) {
  const notes = [];
  let scan = await scanAll(page);
  const findKw = (txt) => (txt || "").replace(/\s+/g, " ").match(/(?:kennwort|stichwort|lösungswort|losungswort|codewort)[^„"«“']{0,25}[„"«“']([^„"«»“”']{2,60})[“”"»']/i)?.[1];
  let kw = findKw(scan.frames.map((f) => f.text).join(" "));
  await scrollThrough(page); scan = await scanAll(page); // lädt Formulare in «lazy» iframes
  // Kein Formular sichtbar? Einstiegsknopf suchen (max. 2 Schritte)
  for (let hop = 0; hop < 2 && personalCount(scan.frames) === 0; hop++) {
    let clicked = false;
    for (const frame of page.frames()) {
      if (await clickByText(frame, ENTER) || await clickByText(frame, ENTER2)) { clicked = true; break; }
    }
    if (!clicked) clicked = await followEntryLink(page);
    if (!clicked) break;
    notes.push("Einstieg geklickt");
    await page.waitForTimeout(2500);
    await dismissCookies(page).catch(() => {});
    scan = await scanAll(page);
    kw = kw || findKw(scan.frames.map((f) => f.text).join(" "));
  }
  if (personalCount(scan.frames) === 0) {
    const all = scan.frames.map((f) => f.text).join(" ");
    const reason = noFormReason(all);
    const mail = reason === "Teilnahme per E-Mail" ? mailEntry(all, titel) : null;
    return { filled: 0, unknown: [reason], captcha: scan.captcha, ready: false, notes, noForm: true, reason, mail };
  }

  let filled = 0;
  const unknown = [];
  for (const { frame, fields } of scan.frames) {
    if (!fields.length) continue;
    const hasFirst = fields.some((f) => /vorname|first.?name|given|prénom|fname/.test(f.desc));
    const hasNr = fields.some((f) => /hausnummer|hausnr|house.?n|street.?number/.test(f.desc));
    const p = { ...profile, _mitNr: !hasNr };
    const radiosDone = new Set();
    for (const f of fields) {
      const key = classify(f, hasFirst);
      const loc = frame.locator(`[data-ll="${f.id}"]`);
      try {
        if (key === "skip" || key === "nocheck") continue;
        if (f.type === "radio") {
          if (radiosDone.has(f.name)) continue;
          const group = fields.filter((g) => g.type === "radio" && g.name === f.name);
          let pick = null;
          const gk = classify({ ...f, type: "text", tag: "input" }, hasFirst);
          if (gk === "anrede") pick = group.find((g) => (p.anrede === "Frau" ? /frau|mrs|ms|weiblich|female/ : /herr|mr\b|männlich|male/).test(g.radioLabel + " " + g.desc));
          else if (group.every((g) => /\b(ja|nein|yes|no|oui|non)\b/.test(g.radioLabel))) pick = group.find((g) => /\b(nein|no|non)\b/.test(g.radioLabel)); // Regel: lieber «nein»
          else if (answers[f.name]) pick = group.find((g) => g.radioLabel.includes(String(answers[f.name]).toLowerCase()));
          radiosDone.add(f.name);
          if (pick) { await frame.locator(`[data-ll="${pick.id}"]`).check({ force: true, timeout: 2000 }); filled++; }
          else if (group.some((g) => g.required)) unknown.push("Frage: " + (f.desc.slice(0, 80) || f.name));
          continue;
        }
        if (key === "check") {
          if (!f.checked) {
            try { await loc.check({ force: true, timeout: 2000 }); }
            catch { // eigene Checkbox-Optik: Label anklicken
              const ok = await loc.evaluate((el) => { const l = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`) || el.closest("label"); if (l) { l.click(); } else el.click(); return el.checked; }).catch(() => false);
              if (!ok) throw new Error("checkbox");
            }
          }
          filled++; continue;
        }
        if (key === "unknown-check") continue;
        if (f.tag === "select") {
          const prefilled = f.value && f.options?.find((o) => o.v === f.value && o.v && !/bitte|wählen|select|choose|--/i.test(o.t));
          if (prefilled && !["land", "anrede", "geb_tag", "geb_monat", "geb_jahr"].includes(key)) continue;
          const opt = pickOption(f.options || [], key, p);
          if (opt) { await loc.selectOption(opt.v, { timeout: 2000 }); filled++; }
          else if (f.required) unknown.push("Auswahl: " + f.desc.slice(0, 80));
          continue;
        }
        if (key === "anrede" && f.tag !== "select") { await loc.fill(p.anrede || "Herr", { timeout: 2000 }); filled++; continue; }
        const val = profileValue(key, p);
        if (val) {
          await loc.fill(String(val), { timeout: 3000 });
          filled++;
        } else if (kw && /stichwort|kennwort|lösungswort|losungswort|codewort/.test(f.desc)) {
          await loc.fill(kw, { timeout: 3000 });
          filled++; notes.push("Stichwort «" + kw + "» eingetragen");
        } else if (answers[f.name]) {
          await loc.fill(String(answers[f.name]), { timeout: 3000 });
          filled++;
        } else if (f.required && !f.value) {
          unknown.push((f.tag === "textarea" ? "Freitext: " : "Feld: ") + (f.desc.slice(0, 80) || f.name));
        }
      } catch (e) {
        if (f.required) unknown.push("Nicht ausfüllbar: " + f.desc.slice(0, 60));
      }
    }
  }
  // Rücklesen: Pflichtfelder leer?
  const after = await scanAll(page);
  for (const { fields } of after.frames) {
    for (const f of fields) {
      if (f.required && !["checkbox", "radio", "hidden"].includes(f.type) && !f.value && classify(f, true) !== "skip") {
        const label = "Leer: " + (f.desc.slice(0, 60) || f.name);
        if (!unknown.some((u) => u.includes(f.desc.slice(0, 30)))) unknown.push(label);
      }
    }
  }
  return { filled, unknown, captcha: after.captcha, ready: unknown.length === 0 && !after.captcha && filled > 0, notes };
}

export async function submitForm(page) {
  for (const frame of page.frames()) {
    const sub = frame.locator("form button[type=submit]:visible, form input[type=submit]:visible").first();
    if (await sub.count().catch(() => 0)) {
      try { await sub.click({ timeout: 3000 }); return true; } catch {}
    }
  }
  for (const frame of page.frames()) if (await clickByText(frame, SUBMIT, { roles: ["button"] })) return true;
  return false;
}

/** Prüft Seite und Frames auf Erfolgsmeldung. */
/** Alle Danke-/Erfolgs-Stellen auf der Seite (mit etwas Kontext), als Vergleichsbasis. */
export async function successMatches(page) {
  const out = [];
  const re = new RegExp(SUCCESS.source, "gi");
  for (const frame of page.frames()) {
    try {
      const t = (await frame.evaluate(() => (document.body?.innerText || "").slice(0, 20000))).replace(/\s+/g, " ");
      for (const m of t.matchAll(re)) out.push(t.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).toLowerCase());
    } catch {}
  }
  return out;
}

/** Erfolg = eine Danke-Meldung, die in der Vergleichsbasis noch nicht da war. */
export async function checkSuccess(page, baseline = []) {
  const base = new Set(baseline);
  const fresh = (await successMatches(page)).filter((m) => !base.has(m));
  if (!fresh.length) return null;
  return NEEDS_MAIL.test(fresh.join(" ")) ? "mail" : "ok";
}
