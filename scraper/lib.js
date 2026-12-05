// Gemeinsame Helfer für den Scraper: Abruf, Datum, Kategorien, Prüfung.
export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const SB_KEY = process.env.SCRAPINGBEE_KEY || "";
let sbUsed = 0;
const SB_MAX = Number(process.env.SCRAPINGBEE_MAX || 150); // Credits-Schutz pro Lauf

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Seite holen. Erst direkt, bei Sperre (403/429/5xx/Timeout) über ScrapingBee, falls Schlüssel vorhanden. */
export async function fetchText(url, { timeout = 20000, render = false, tries = 2 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      const r = await fetch(url, {
        headers: { "User-Agent": UA, "Accept-Language": "de-CH,de;q=0.9,en;q=0.7", Accept: "text/html,*/*" },
        redirect: "follow",
        signal: ctl.signal,
      });
      clearTimeout(t);
      if (r.ok) return { html: await r.text(), finalUrl: r.url, status: r.status, headers: r.headers };
      lastErr = new Error("HTTP " + r.status);
      if (r.status === 404 || r.status === 410) break;
    } catch (e) {
      lastErr = e;
    }
    await sleep(800);
  }
  if (SB_KEY && sbUsed < SB_MAX) {
    sbUsed++;
    try {
      const q = new URLSearchParams({ api_key: SB_KEY, url, render_js: render ? "true" : "false", country_code: "ch" });
      const r = await fetch("https://app.scrapingbee.com/api/v1/?" + q, { signal: AbortSignal.timeout(60000) });
      if (r.ok) return { html: await r.text(), finalUrl: r.headers.get("spb-resolved-url") || url, status: 200, headers: r.headers, via: "scrapingbee" };
      lastErr = new Error("ScrapingBee HTTP " + r.status);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("Abruf fehlgeschlagen");
}

/** Weiterleitung auflösen (z. B. /go/-Links der Verzeichnisse) ohne die Zielseite ganz zu laden. */
export async function resolveRedirect(url, max = 8) {
  let cur = url;
  for (let i = 0; i < max; i++) {
    try {
      const r = await fetch(cur, { method: "GET", redirect: "manual", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
      const loc = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && loc) {
        cur = new URL(loc, cur).href;
        continue;
      }
      // Meta-Refresh oder JS-Weiterleitung in kleinen Zwischenseiten
      if (r.ok) {
        const body = (await r.text()).slice(0, 20000);
        const m = body.match(/http-equiv=["']?refresh["']?[^>]*url=([^"'>\s]+)/i) || body.match(/location(?:\.href)?\s*=\s*["']([^"']+)["']/i);
        if (m && i < max - 1 && !/\.(js|css)$/.test(m[1])) {
          const next = new URL(m[1].replace(/&amp;/g, "&"), cur).href;
          if (next !== cur) { cur = next; continue; }
        }
      }
      return cur;
    } catch {
      return cur;
    }
  }
  return cur;
}

export const decode = (s = "") =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&#8217;|&#039;|&#39;|&rsquo;/g, "'")
    .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, "–")
    .replace(/&#8220;|&#8221;|&quot;|&ldquo;|&rdquo;|&#8222;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&auml;/g, "ä").replace(/&ouml;/g, "ö").replace(/&uuml;/g, "ü")
    .replace(/&Auml;/g, "Ä").replace(/&Ouml;/g, "Ö").replace(/&Uuml;/g, "Ü").replace(/&szlig;/g, "ß")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();

export function slug(s) {
  return String(s)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 70);
}

const MONATE = { januar: 1, jan: 1, februar: 2, feb: 2, märz: 3, maerz: 3, mär: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6, juli: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12 };

/** Findet ein Datum (dd.mm.yyyy, dd. Monat yyyy, yyyy-mm-dd) und gibt YYYY-MM-DD zurück. */
export function parseDate(s) {
  if (!s) return null;
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{2,4})/);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    return `${y}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
  }
  m = s.toLowerCase().match(/(\d{1,2})\.?\s+(januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember|jan|feb|mär|apr|jun|jul|aug|sept|sep|okt|nov|dez)\.?\s+(\d{4})/);
  if (m) return `${m[3]}-${String(MONATE[m[2]]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
  return null;
}

/** Teilnahmeschluss aus Fliesstext suchen. */
export function findDeadline(text) {
  const t = text.replace(/\s+/g, " ");
  const re = /(teilnahmeschluss|einsendeschluss|teilnahme bis|endet am|läuft bis|gültig bis|deadline|closing date|ends?:?)\s*:?\s*([^|]{0,40})/gi;
  let m;
  while ((m = re.exec(t))) {
    const d = parseDate(m[2]);
    if (d) return d;
  }
  return null;
}

const KAT = [
  ["Auto", /\b(auto|fahrzeug|tesla|bmw|mercedes|vw\b|volkswagen|audi|porsche|toyota|hyundai|skoda|cupra|mini cooper|leasing|reifen|garage|elektroauto|e-auto)\b/i],
  ["Velo & E-Bike", /\b(velo|e-?bike|fahrrad|bike|pedelec|mountainbike|rennrad|scooter|e-?roller|trottinett)\b/i],
  ["Uhren & Schmuck", /\b(uhr|uhren|watch|schmuck|ring|kette|armband|rolex|omega|tissot|swatch|longines|oris|tag heuer|mondaine)\b/i],
  ["Reisen", /\b(reise|ferien|urlaub|hotel|übernachtung|nächte|kreuzfahrt|flug|flüge|wellness|spa|resort|wochenende|kurzurlaub|städtetrip|mietwagen|camper|ski-?pass|skitag)\b/i],
  ["Technik", /\b(iphone|ipad|apple|samsung|smartphone|handy|laptop|notebook|tablet|fernseher|tv\b|oled|kopfhörer|airpods|playstation|ps5|nintendo|switch|xbox|kamera|drohne|sonos|lautsprecher|smartwatch|dyson|gadget|konsole|gaming)\b/i],
  ["Baby & Kinder", /\b(baby|kinder|kind|windel|kinderwagen|spielzeug|lego|familie|famigros|schwanger|stillen|laufrad|playmobil)\b/i],
  ["Möbel & Wohnen", /\b(möbel|sofa|bett|matratze|küche|küchenmaschine|kaffeemaschine|kaffeevollautomat|thermomix|staubsauger|wohnen|einrichtung|lampe|garten|grill|haushalt|ikea|pfister|micasa|interio|conforama)\b/i],
  ["Mode & Brillen", /\b(mode|kleid|kleider|jacke|schuhe|sneaker|fashion|brille|sonnenbrille|tasche|handtasche|parfum|kosmetik|beauty|outfit|bekleidung)\b/i],
  ["Geld", /\b(bargeld|cash|chf\s?\d|franken bar|euro bar|\d+['.]?\d*\s?(franken|euro) (in bar|bargeld)|sparkonto)\b/i],
  ["Gutscheine", /\b(gutschein|geschenkkarte|einkaufsgutschein|voucher|guthaben|coupon)\b/i],
  ["Lebensmittel", /\b(wein|champagner|schokolade|kaffee|essen|genuss|delikatessen|käse|raclette|fondue|restaurant|dinner|coop|migros|lidl|aldi|denner|volg|spar)\b/i],
  ["Erlebnis", /\b(tickets?|konzert|festival|eintritt|kino|theater|musical|erlebnis|event|stadion|match|freizeitpark|europa-park)\b/i],
];
const AUSSCHLUSS = /\b(pferd|reitsport|reiten|cavallo|equi|hufe?|stall)\w*/i;

export function categorize(text) {
  for (const [k, re] of KAT) if (re.test(text)) return k;
  return "Sonstiges";
}

export function excluded(text) {
  return AUSSCHLUSS.test(text);
}

/** Kostet die Teilnahme etwas? (Kaufnachweis, Mehrwertnummer, kostenpflichtige SMS, Abo) */
export function costly(text) {
  return /(kaufbeleg|kassenbon|kaufnachweis|kassenzettel|mit dem kauf|beim kauf (eines|einer|von)|nur für kunden mit abo|kostenpflichtig|0901|0900|0137|mehrwertnummer|sms kostet|chf 1\.50\/sms|€\s?0,50\/(anruf|sms)|bestellung erforderlich|mindestbestellwert)/i.test(text);
}

export function country(text, fallback) {
  const t = text.toLowerCase();
  if (/wohnsitz in der schweiz|schweizer wohnsitz|in der schweiz wohnhaft|domizil schweiz|ch\/fl|schweiz und liechtenstein/.test(t)) return "CH";
  if (/(d, a, ch|dach|deutschland, österreich und (der )?schweiz|de, at, ch|österreich und der schweiz)/.test(t)) return "DACH";
  return fallback;
}

export function todayISO() {
  return new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // MEZ grob
}

/** Wert in CHF aus Text schätzen (grösste Zahl mit Währung). */
export function estimateValue(text) {
  let best = 0;
  const re = /(chf|fr\.|sfr|€|eur|euro|franken)\s?([\d'’.\s]{2,9})|([\d'’.]{2,9})\s?(chf|franken|€|euro)/gi;
  let m;
  while ((m = re.exec(text))) {
    const raw = (m[2] || m[3] || "").replace(/['’\s]/g, "").replace(/\.(?=\d{3}\b)/g, "");
    const n = Number(raw.replace(/\.$/, ""));
    if (n > best && n < 2_000_000) best = n;
  }
  return best || null;
}
