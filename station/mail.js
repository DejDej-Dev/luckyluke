// Bestätigungsmails im Gewinnspiel-Postfach finden und die Links öffnen (Double-Opt-in).
// Zugang per IMAP mit Google-App-Passwort (station/config.json → imap). Ohne Konfiguration passiert nichts.

const SUBJECT = /(bestätig|confirm|verif|aktivier|opt-?in|teilnahme|gewinnspiel|wettbewerb|anmeldung|registrier|newsletter|willkommen|welcome|jetzt noch|nur noch ein klick|e-?mail-?adresse)/i;
const LINKTEXT = /(bestätig|confirm|verif|aktivier|opt-?in|teilnahme abschliessen|teilnahme abschließen|anmeldung abschliessen|jetzt anmelden|ja,? ich will|subscribe|validate|e-?mail-?adresse)/i;
const LINKURL = /(confirm|bestaetig|bestätig|verify|verif|activate|aktivier|optin|opt-in|doi|validate|subscribe\/confirm|double)/i;
const BAD = /(unsubscribe|abmelden|abbestellen|austragen|datenschutz|privacy|impressum|imprint|facebook|instagram|twitter|linkedin|youtube|tiktok|mailto:|tel:|view.?in.?browser|im browser|webversion)/i;

export function extractLinks(html, text) {
  const links = [];
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html || ""))) {
    const url = m[1].replace(/&amp;/g, "&");
    const label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!/^https?:/i.test(url) || BAD.test(url + " " + label)) continue;
    const score = (LINKTEXT.test(label) ? 2 : 0) + (LINKURL.test(url) ? 1 : 0);
    if (score) links.push({ url, label, score });
  }
  if (!links.length && text) {
    for (const u of (text.match(/https?:\/\/\S+/g) || [])) if (LINKURL.test(u) && !BAD.test(u)) links.push({ url: u.replace(/[)>.,]+$/, ""), label: "", score: 1 });
  }
  return links.sort((a, b) => b.score - a.score);
}

export async function checkMail({ config, engine, store, log, days = 3 }) {
  if (!config?.imap?.user || !config?.imap?.pass) return { ok: false, msg: "Kein Postfach eingerichtet (station/config.json → imap)" };
  let ImapFlow, simpleParser;
  try {
    ({ ImapFlow } = await import("imapflow"));
    ({ simpleParser } = await import("mailparser"));
  } catch {
    return { ok: false, msg: "imapflow/mailparser fehlen – «npm install» ausführen" };
  }
  const client = new ImapFlow({ host: config.imap.host || "imap.gmail.com", port: 993, secure: true, auth: { user: config.imap.user, pass: config.imap.pass }, logger: false });
  const result = { ok: true, geprueft: 0, geklickt: 0, details: [] };
  await client.connect();
  const lock = await client.getMailboxLock("INBOX");
  try {
    const since = new Date(Date.now() - days * 864e5);
    const uids = await client.search({ since, seen: false }, { uid: true });
    for (const uid of uids.slice(-120)) {
      const msg = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
      if (!msg?.source) continue;
      result.geprueft++;
      const mail = await simpleParser(msg.source);
      const subj = mail.subject || "";
      const from = mail.from?.value?.[0]?.address || "";
      const text = (mail.text || "").slice(0, 20000);
      if (!SUBJECT.test(subj) && !LINKTEXT.test(text.slice(0, 3000))) continue;
      const links = extractLinks(mail.html || "", text);
      if (!links.length) continue;
      const best = links[0];
      try {
        const page = await engine.openLink(best.url);
        result.geklickt++;
        const domain = from.split("@")[1] || "";
        const hit = store.matchDomain(domain);
        if (hit) store.setEntry(hit.id, { status: "bestaetigt", note: "Mail bestätigt: " + subj.slice(0, 80) }, true);
        result.details.push({ von: domain, betreff: subj.slice(0, 90), gewinnspiel: hit?.titel || null, antwort: (page || "").replace(/\s+/g, " ").slice(0, 120) });
        await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      } catch (e) {
        log("Bestätigungslink fehlgeschlagen: " + e.message);
      }
    }
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
  return result;
}
