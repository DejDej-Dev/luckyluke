// Quellen: je eine Funktion, die rohe Einträge liefert.
// Roh-Eintrag: { titel, url (Ziel oder Zwischenlink), detail?, frist?, text, quelle, land?, taeglich? }
import { fetchText, decode, parseDate, findDeadline, sleep } from "./lib.js";

const months = () => {
  const d = new Date();
  const out = [];
  for (let i = 0; i < 3; i++) {
    const x = new Date(d.getFullYear(), d.getMonth() + i, 1);
    out.push(String(x.getMonth() + 1).padStart(2, "0") + "." + x.getFullYear());
  }
  return out;
};

/** alle-wettbewerbe.ch – Schweizer Verzeichnis (WordPress, Artikel mit /go/-Link und «Teilnahmeschluss:») */
async function alleWettbewerbe({ maxPages = 12 } = {}) {
  const out = [];
  const starts = ["https://alle-wettbewerbe.ch/", "https://alle-wettbewerbe.ch/online-adventskalender-wettbewerbe/"];
  const seen = new Set();
  for (const base of starts) {
    for (let p = 1; p <= maxPages; p++) {
      const url = p === 1 ? base : base.replace(/\/$/, "") + "/page/" + p + "/";
      let html;
      try { ({ html } = await fetchText(url)); } catch { break; }
      const arts = html.match(/<article[\s\S]*?<\/article>/g) || [];
      if (!arts.length) break;
      let neu = 0;
      for (const a of arts) {
        const t = a.match(/<h2[^>]*entry-title[^>]*>\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
        if (!t || seen.has(t[1])) continue;
        seen.add(t[1]); neu++;
        const go = a.match(/href="(https:\/\/alle-wettbewerbe\.ch\/go\/[^"]+)"/);
        const text = decode(a);
        const cats = [...a.matchAll(/category-([a-z0-9-]+)/g)].map((m) => m[1]).join(" ");
        out.push({
          titel: decode(t[2]).replace(/^Wettbewerb:\s*/i, ""),
          url: go ? go[1] : t[1],
          detail: t[1],
          frist: findDeadline(text),
          text: text + " " + cats.replace(/-/g, " "),
          quelle: "alle-wettbewerbe.ch",
          land: "CH",
          taeglich: /adventskalender|täglich|jeden tag/i.test(text + cats),
        });
      }
      if (!neu) break;
      await sleep(400);
    }
  }
  return out;
}

/** alle-schweizer-wettbewerbe.ch – Suche nach «MM.YYYY» (Teilnahmeschluss im Monat) */
async function alleSchweizerWettbewerbe({ maxPages = 15 } = {}) {
  const out = [];
  const seen = new Set();
  for (const mm of months()) {
    for (let p = 1; p <= maxPages; p++) {
      const url = p === 1 ? `https://www.alle-schweizer-wettbewerbe.ch/?s=${mm}` : `https://www.alle-schweizer-wettbewerbe.ch/page/${p}/?s=${mm}`;
      let html;
      try { ({ html } = await fetchText(url)); } catch { break; }
      const arts = html.match(/<article[\s\S]*?<\/article>/g) || [];
      if (!arts.length) break;
      let neu = 0;
      for (const a of arts) {
        const t = a.match(/entry-title[^>]*>\s*<a href=["']?([^"' >]+)["']?[^>]*>([\s\S]*?)<\/a>/);
        if (!t || seen.has(t[1])) continue;
        seen.add(t[1]); neu++;
        const outl = a.match(/href=["']?(https:\/\/www\.alle-schweizer-wettbewerbe\.ch\/out\/[^"' >]+)/);
        const text = decode(a);
        out.push({
          titel: decode(t[2]).replace(/\s+gewinnen$/i, ""),
          url: outl ? outl[1] : t[1],
          detail: t[1],
          frist: findDeadline(text),
          text,
          quelle: "alle-schweizer-wettbewerbe.ch",
          land: "CH",
          taeglich: /adventskalender|täglich|jeden tag/i.test(text),
        });
      }
      if (!neu) break;
      await sleep(400);
    }
  }
  return out;
}

/** gewinnspiele-markt.de – Update-Seiten mit Direktlinks; Hinweis «nur in Deutschland» wird ausgewertet */
async function gewinnspieleMarkt({ maxUpdates = 8 } = {}) {
  const out = [];
  let index;
  try { ({ html: index } = await fetchText("https://www.gewinnspiele-markt.de/")); } catch { return out; }
  const pages = [...new Set([...index.matchAll(/href="(gewinnspiel-aktuell-[\d-]+\.html)"/g)].map((m) => m[1]))].slice(0, maxUpdates);
  pages.unshift(""); // Startseite enthält das neueste Update
  for (const pg of pages) {
    let html;
    try { ({ html } = await fetchText("https://www.gewinnspiele-markt.de/" + pg)); } catch { continue; }
    const items = html.split('<div class="gs_item">').slice(1);
    for (const it of items) {
      const a = it.match(/<h2><a href=["']?([^"' >]+)["']?[^>]*>([\s\S]*?)<\/a>/);
      if (!a) continue;
      const text = decode(it.split('<p class="gs_buttons"')[0]);
      const nurDE = /nur in deutschland möglich|nur für (personen|teilnehmer) (mit wohnsitz )?in deutschland|wohnsitz in deutschland/i.test(text);
      const nurAT = /nur in österreich möglich|wohnsitz in österreich/i.test(text);
      const offenCH = /schweiz|dach|d, a, ch|europa|weltweit|international/i.test(text);
      out.push({
        titel: decode(a[2]),
        url: a[1].replace(/&amp;/g, "&"),
        frist: parseDate((it.match(/Teilnahmeschluss:\s*([^<]+)/) || [])[1] || ""),
        text,
        quelle: "gewinnspiele-markt.de",
        land: nurDE ? "nur DE" : nurAT ? "nur AT" : offenCH ? "DACH" : "DE",
        taeglich: /Modus:\s*Täglich/i.test(it),
      });
    }
    await sleep(400);
  }
  return out;
}

/** 12gewinn.de – Listen per JSON-LD, Details (Frist, Zielseite) pro Eintrag */
async function zwoelfGewinn({ lists = ["/", "/neue-gewinnspiele", "/adventskalender-gewinnspiele", "/top-gewinnspiele"], maxPages = 4 } = {}) {
  const found = new Map();
  for (const l of lists) {
    for (let p = 1; p <= maxPages; p++) {
      const url = "https://www.12gewinn.de" + l + (p > 1 ? (l.includes("?") ? "&" : "?") + "page=" + p : "");
      let html;
      try { ({ html } = await fetchText(url)); } catch { break; }
      let n = 0;
      for (const m of html.matchAll(/"@type":"ListItem","position":\d+,"url":"(https:\/\/www\.12gewinn\.de\/gewinnspiel\/[^"]+)","name":"((?:[^"\\]|\\.)*)"/g)) {
        let nm = m[2];
        try { nm = JSON.parse('"' + m[2] + '"'); } catch {}
        if (!found.has(m[1])) { found.set(m[1], decode(nm)); n++; }
      }
      if (!n || l === "/") break;
      await sleep(300);
    }
  }
  return [...found].map(([detail, titel]) => ({ titel, detail, url: null, quelle: "12gewinn.de", land: "DE", needsDetail: true }));
}

/** Details für 12gewinn nachladen (nur für neue Einträge, begrenzt) */
export async function enrich12gewinn(e) {
  const { html } = await fetchText(e.detail);
  const text = decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " "));
  const ext = [...html.matchAll(/href="(https?:\/\/[^"]+)"[^>]*>\s*(?:Jetzt[^<]*teilnehmen|Zum Gewinnspiel)/gi)].map((m) => m[1]);
  let target = ext[0];
  if (!target) {
    const all = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    target = all.find((u) => !/12gewinn\.de|doubleclick|google|facebook|wa\.me|x\.com|twitter|pinterest|whatsapp|instagram/i.test(u));
  }
  const fr = text.match(/Einsendeschluss\s+(\d{1,2}\.\d{1,2}\.\d{4})/);
  const ld = html.match(/"endDate":"([^"]+)"/);
  const kurz = (html.match(/<meta name="description" content="([^"]+)"/) || [])[1] || "";
  const ohneNL = /ohne Newsletter\/Social\/Werbung/i.test(text);
  const nurDE = /nur (für )?(teilnehmer|personen)? ?(mit wohnsitz )?in deutschland|wohnsitz in deutschland|teilnahmeberechtigt sind (nur )?personen (mit wohnsitz )?in deutschland/i.test(text);
  return {
    ...e,
    url: target || e.detail,
    frist: (ld && ld[1].slice(0, 10)) || (fr && parseDate(fr[1])) || findDeadline(text),
    text: decode(kurz) + " " + text.slice(0, 3000),
    newsletter: !ohneNL,
    land: nurDE ? "nur DE" : /schweiz|österreich|dach|d, a, ch|europa/i.test(text.slice(0, 6000)) ? "DACH" : "DE",
    taeglich: /täglich|jeden tag|adventskalender/i.test(kurz + e.titel),
  };
}

export const SOURCES = [
  { name: "alle-wettbewerbe.ch", run: alleWettbewerbe },
  { name: "alle-schweizer-wettbewerbe.ch", run: alleSchweizerWettbewerbe },
  { name: "gewinnspiele-markt.de", run: gewinnspieleMarkt },
  { name: "12gewinn.de", run: zwoelfGewinn },
];
