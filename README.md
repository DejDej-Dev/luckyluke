# 🤠 Lucky Luke – Gewinnspiel-Leitstand

Findet laufend Gewinnspiele (Schweiz + international), füllt die Formulare automatisch aus,
sendet ab, wo es erlaubt und ohne Captcha geht, und sammelt alles, was einen Menschen braucht
(Captchas, Quizfragen, «selbst absenden»), in **einer Captcha-Runde**.

```
GitHub Actions (alle 4 h)  ──►  data/contests.json  ──►  GitHub Pages (Dashboard, öffentlich, ohne Personendaten)
                                       │
                                       ▼  git pull
                      Station auf deinem Mac (127.0.0.1:4777)
                      ├─ eigenes Chrome-Fenster (Playwright), 6 Tabs parallel
                      ├─ füllt mit deinem Profil aus (bleibt lokal!)
                      ├─ sendet ab, wenn kein Captcha / keine offene Frage
                      ├─ lässt Captcha-Tabs offen → Captcha-Runde im Dashboard
                      └─ liest optional Bestätigungsmails (IMAP) und klickt den Link
```

## Start

1. Einmalig: [Node.js LTS](https://nodejs.org) installieren.
2. Doppelklick auf **`start-station.command`** (beim ersten Mal: Rechtsklick → Öffnen).
   Installiert beim ersten Start die Abhängigkeiten, holt die neuesten Gewinnspiele und öffnet
   das Dashboard unter <http://127.0.0.1:4777>.
3. Im Tab **Profil** deine Daten prüfen (werden nur in `station/profile.json` auf deinem Mac gespeichert).
4. **Leitstand → Runde starten.** Die Station öffnet ein eigenes Chrome-Fenster und arbeitet los.
5. **Captcha-Runde:** `N` = nächsten Tab zeigen, Captcha lösen, absenden. Danke-Meldung wird
   automatisch erkannt. `D` = erledigt, `S` = überspringen. Tab schliessen = erledigt.

Autopilot (Leitstand-Schalter): startet stündlich eine Runde mit 30 offenen Gewinnspielen.

## Warum die Formulare nicht direkt im Dashboard eingebettet sind

Fast alle Veranstalter verbieten das Einbetten ihrer Seite (`X-Frame-Options` / `Content-Security-Policy`),
und Captchas (reCAPTCHA, hCaptcha, Turnstile) sind an die Domain des Veranstalters gebunden –
eingebettet würden sie nicht funktionieren. Darum öffnet die Station echte Tabs und die
Captcha-Runde bringt sie dir der Reihe nach nach vorne. Ergebnis ist dasselbe: alle Captchas
in einem Durchgang.

## Regeln (fest eingebaut)

- **Nie kostenpflichtig:** Gewinnspiele mit Kosten/Abo/Kauf werden übersprungen. «Probe-Abo»-Häkchen werden nie gesetzt.
- Ja/Nein-Fragen → **nein**. Datenschutz/Teilnahmebedingungen → akzeptiert.
- Newsletter nur, wenn Pflicht für die Teilnahme.
- Verbietet der Veranstalter Automatik (`selbst absenden`), wird nur ausgefüllt – du sendest selbst.
- Captchas löst immer ein Mensch. Keine Captcha-Löse-Dienste.
- Teilnahme per E-Mail: Die Mail wird fertig vorbereitet (Button «✉ Mail senden»), du schickst sie ab.
- Keine Pferde-Artikel.

## Dashboard von unterwegs (GitHub Pages)

`https://dejdej-dev.github.io/luckyluke/` zeigt alle Gewinnspiele. Um die Station von dort aus zu
steuern: in der lokalen Station unter **Profil → Koppeln** den Link öffnen (enthält ein Token, das
nur zu deiner Station passt). Die Station lauscht nur auf 127.0.0.1 – also nur auf diesem Mac.

## Bestätigungsmails automatisch (optional)

1. Google-Konto → Sicherheit → 2-Faktor aktivieren → **App-Passwörter** → neues anlegen.
2. `station/config.example.json` nach `station/config.json` kopieren und ausfüllen:
   ```json
   { "imap": { "host": "imap.gmail.com", "port": 993, "user": "deine@gmail.com", "pass": "app-passwort" } }
   ```
3. Station neu starten. Sie prüft alle 30 Min. ungelesene Mails, öffnet Bestätigungslinks und
   markiert das Gewinnspiel als bestätigt. Abmelde-Links werden nie angeklickt.

## Scraper

`npm run scrape` lädt Quellen (alle-wettbewerbe.ch, alle-schweizer-wettbewerbe.ch,
gewinnspiele-markt.de, 12gewinn.de), löst Weiterleitungen zum Veranstalter auf, erkennt Frist,
Kategorie, Land, Kosten und schreibt `data/contests.json`.
Optional mit [ScrapingBee](https://www.scrapingbee.com) als Fallback bei Sperren: in GitHub unter
*Settings → Secrets and variables → Actions* ein Secret `SCRAPINGBEE_KEY` anlegen.

## Datenschutz

Im Repo liegen nur öffentliche Gewinnspiel-Daten. Profil, Status, Konten, Mail-Zugang und das
Chrome-Profil der Station sind in `.gitignore` und verlassen deinen Mac nie.
