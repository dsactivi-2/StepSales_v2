# ADR-0045: Eigener Login für Voice Control mit WorkOS AuthKit

- **Status:** Vorgeschlagen (Anbieter, Einladungspflicht und zweiter Faktor: entschieden von Denis, Chat 2026-12-29; Technik im PR zu #830; Einrichtung und Einschalten durch den Owner)
- **Datum:** 2026-12-29
- **Issue:** #830. Cloudflare Access abschalten ist #847.
- **Verwandt:** ergänzt [ADR-0019](0019-monitoring-dashboard-und-alerts.md) und [ADR-0029](0029-verwaltung-airtable-interface-und-voice-control.md); lässt [ADR-0043](0043-mcp-zugang-fuer-agenten.md) unverändert.

## Kontext

Voice Control steht hinter Cloudflare Access (Einmal-Code per Mail, kein zweiter Faktor in der Regel, `SECURITY.md`). Der Worker prüft das Access-Token an einer Stelle selbst (`authenticate`). Der Owner hat WorkOS gewählt, mit Zugang nur per Einladung und Pflicht zum zweiten Faktor. Access bleibt vorerst davor.

## Was die WorkOS-Quellen belegen (gelesen am 2026-12-29)

| Frage | Befund | Quelle |
| --- | --- | --- |
| Speicherort | **USA.** WorkOS schreibt (Beitrag vom 2026-11-10): „WorkOS hosts customer data on AWS in the United States, in the us-east-1 region, with backups replicated to us-west-2.“ Eine EU-Region ist nirgends belegt. Der Vertrag erlaubt die Übertragung aus dem EWR in die USA, mit EU-Standardvertragsklauseln (Abschnitte 5.1, 5.2; Fassung vom 2026-12-16). Doku, Preisseite und Datenschutzerklärung nennen keine wählbare Region. Ein Blogbeitrag wirbt dafür, die Anmeldung außerhalb der Region zu lassen. Die Liste der Unterauftragnehmer war nicht lesbar (lädt nur mit Skript). | [Sicherheitsangaben](https://workos.com/blog/workos-security-review), [DPA](https://workos.com/legal/data-processing-addendum), [Blog](https://workos.com/blog/data-residency-for-enterprise-saas) |
| Kosten | AuthKit bis 1 Million aktive Nutzer im Monat kostenlos, zweiter Faktor in der Liste der Funktionen. Eigene Domain für die Anmeldeseite 99 USD im Monat; nicht vorgesehen. Für Produktion ist eine Kreditkarte nötig. | [Preise](https://workos.com/pricing) |
| Einladungspflicht | „Sign up“ je Umgebung abschaltbar; neue Konten entstehen dann nur mit gültiger Einladung. Eine Einladung ohne Organisation kann mit einer **anderen** Adresse angenommen werden. | [Invite-only](https://workos.com/docs/authkit/invite-only-signup), [Invitations](https://workos.com/docs/authkit/invitations) |
| Zweiter Faktor | Einstellung „Required“ erzwingt ihn bei Passwort, Mail-Code und fremden Konten; ein Passkey erfüllt ihn. Für SSO gilt sie nicht. **Das Token enthält keinen Nachweis** (`amr`, `acr` fehlen; `auth_time` ist keiner). Über die API lesbar ist nur, ob ein Faktor eingerichtet ist. | [MFA](https://workos.com/docs/authkit/mfa) |
| Token | JWT, Schlüssel unter `/sso/jwks/<client_id>`, `issuer` laut OpenID-Konfiguration (kann eine andere Client-ID enthalten), kein `aud`; stattdessen `client_id` vergleichen. | [Sessions](https://workos.com/docs/authkit/sessions), [Session tokens](https://workos.com/docs/reference/authkit/session-tokens) |
| Erneuerung | Mit `client_secret` bleibt das Refresh-Token gleich, mehrere gleichzeitige Erneuerungen gelingen. `invalid_grant` ist endgültig; Zeitüberschreitung, 429 und 5xx sind es nicht. | [Session resilience](https://workos.com/docs/authkit/session-resilience) |
| Widerruf | Beendete Sitzungen lassen sich nicht mehr erneuern; ausgestellte Zugriffstoken gelten bis zu ihrem Ablauf weiter. | ebenda |
| Grenzen | Anmeldung: 10 Anfragen je Minute und Adresse. | [Rate limits](https://workos.com/docs/reference/rate-limits) |

## Entscheidung (Vorschlag)

1. **Umschalter `LOGIN_PROVIDER`.** Fehlt er, ist das Verhalten wie heute. `workos` ersetzt für Personen die Prüfung des Access-Tokens. Falscher Wert oder unvollständige Einstellungen: alles zu (503), auch Live-Status und `/mcp`.
2. **Kein SDK, keine neue Abhängigkeit.** Gebraucht werden zwei Adressen im Browser und zwei Aufrufe per `fetch`; Signaturprüfung und Verschlüsselung macht das vorhandene `jose`. Nichts davon ist selbst gebaute Kryptografie.
3. **Autorisierungscode mit `state` und PKCE**, zusätzlich `client_secret`. `state` und Prüfwert liegen 10 Minuten verschlüsselt in `__Host-vc_login`. Ziel nach der Anmeldung ist immer `/`; einen Parameter dafür gibt es nicht.
4. **Sitzung im Cookie `__Host-vc_session`**, verschlüsselt (A256GCM), `HttpOnly`, `Secure`, `SameSite=Lax`. `Strict` ginge nicht, weil der Browser von WorkOS zurückkommt. Kein Speicher im Worker, kein Token im Skript.
5. **Bestätigung alle fünf Minuten.** Der Worker nimmt kein Zugriffstoken an, das älter ist, egal was in WorkOS eingestellt ist (dazu 10 Sekunden für Uhrabweichung). So lange kann ein Widerruf in WorkOS höchstens dauern. `ALLOWED_EMAILS` wird bei jeder Anfrage geprüft.
6. **Zweiter Faktor, so weit prüfbar.** Bei jeder Anmeldung muss WorkOS für die Person einen TOTP-Faktor melden; bei einem Passkey entfällt das. Zugelassen sind nur Passwort, Mail-Code und Passkey. Das beweist nicht, dass der Code in dieser Sitzung abgefragt wurde: Das leistet allein die Einstellung „Required“.
7. **Einladung.** Die Pflicht erzwingt die Einstellung „Sign up: aus“. Weil eine Einladung mit fremder Adresse angenommen werden kann, bleibt `ALLOWED_EMAILS` nötig; die Adresse muss in WorkOS bestätigt sein.
8. **Abmelden** löscht das Cookie und schickt den Browser zur Abmeldeadresse von WorkOS. Darin steht die Sitzungs-ID, wie von WorkOS vorgesehen, kein Token. Dieselbe ID bleibt im Cookie `__Host-vc_logout`, bis die Person sich neu anmeldet oder der Browser seine Sitzungs-Cookies löscht: Trifft danach noch die Antwort einer laufenden Erneuerung ein, wird deren Sitzungs-Cookie abgewiesen.
9. **Schreibwege** prüfen weiter den `Origin` (`ownJson`), auch `/auth/logout`.
10. **Live-Status und `/mcp`** bleiben bei Access-Service-Tokens.

## Verworfene Alternativen

- **`@workos-inc/node` oder ein AuthKit-Paket:** kapselt dieselben Aufrufe und dieselbe Verschlüsselung im Cookie, prüft aber weder `client_id` noch das Alter des Tokens für uns und brächte ein Paket mit weiten Rechten in den Worker.
- **Sitzungen in KV oder Durable Object:** sofortiger Widerruf, aber eigener Speicher mit Personenbezug. Fünf Minuten plus `ALLOWED_EMAILS` reichen für zwei Personen.
- **Eigener zweiter TOTP-Schritt im Dashboard:** gäbe den Nachweis je Sitzung, kostet aber bei jeder Anmeldung einen zweiten Code und eine eigene Oberfläche.
- **Eigene Anmeldeoberfläche** statt der von WorkOS: der Worker sähe Passwörter und Codes.

## Konsequenzen

- Während der Übergangszeit melden sich Personen zweimal an: bei Access und bei WorkOS.
- Fällt WorkOS aus, sperrt das Dashboard nach spätestens fünf Minuten (503). Rückweg: `LOGIN_PROVIDER` löschen, solange Access davor steht. Das betrifft auch den Knopf „Ausschalten“; der Ersatzweg über Airtable bleibt.
- `WORKOS_API_KEY` darf in seiner Umgebung alles; deshalb eine eigene Umgebung nur für Voice Control.
- Ein kopiertes Cookie gilt, bis die Sitzung in WorkOS endet, nach dem Abmelden höchstens rund fünf Minuten.
- Cloudflare schreibt Adressen mit Suchteil ins Log; der Einmal-Code von `/auth/callback` kann dort stehen. Ohne das verschlüsselte Cookie und den API-Schlüssel ist er nicht einlösbar. `observability.redact_query_string` würde ihn entfernen, aber für alle Adressen.
- #847 darf Access erst abschalten, wenn Live-Status und `/mcp` einen anderen Zugang haben.

## Nicht belegt oder nicht geprüft

- Kein Lauf gegen ein echtes WorkOS-Konto; alle Tests laufen gegen einen Ersatz mit eigenen Schlüsseln.
- Ob WorkOS `authentication_method` immer mitschickt (Feldtabelle nennt es, das Beispiel nicht). Fehlt es bei der Anmeldung, bleibt der Zugang zu.
- Ob die Faktorliste einen begonnenen, aber nicht bestätigten TOTP-Faktor enthält.
- Das Signaturverfahren der Zugriffstoken; der Worker folgt den veröffentlichten Schlüsseln.
- Ob das Löschen einer Person ihre Sitzungen sofort beendet; das Runbook beendet sie deshalb zuerst.

## Offen (Owner)

- **Speicherort:** Die Daten liegen laut WorkOS in den USA (AWS us-east-1, Sicherungen us-west-2). Dürfen Name, Mail, IP-Adresse und Anmeldezeiten der Mitarbeitenden dort liegen? **Entschieden: ja** (Denis, 2026-12-30, Fragenboard). Der Vertrag zur Auftragsverarbeitung bleibt vor dem Einschalten zu klären.
- Längste Sitzung und Abmeldung bei Untätigkeit in WorkOS.
- Wann eingeschaltet wird und wer eingeladen ist.
- Ob fremde Konten (Google, Microsoft) später erlaubt sein sollen.

## Nachtrag 2026-12-30: Live-Status und Agenten ohne Cloudflare Access (#847)

- **Status:** vorgeschlagen; nur Quelltext, nicht deployt, nicht eingerichtet. Entscheiden und einschalten: Owner.

**Anlass:** Fällt Access weg, gibt es keine Service-Tokens mehr. `/api/status`, `/mcp` und `/api/engineer` (Ingenieur-Agent, [ADR-0048](0048-ingenieur-agent-opencode.md)) verlören ihren Zugang.

**Vorschlag:** ein eigener Schlüssel je Agent, geprüft an derselben Stelle wie bisher (`authenticate`).

1. Neues optionales Worker-Secret `AGENT_KEYS`: `name=<SHA-256 des Schlüssels, hex>`, kommagetrennt. Im Worker liegt nur der Hash; wer die Liste liest, hat keinen Zugang. Der Schlüssel selbst (32 zufällige Byte) liegt nur beim Agenten und kommt als `Authorization: Bearer …`, nie in der Adresse.
2. **Aus und zu, wenn nichts gesetzt ist:** Ohne `AGENT_KEYS` zählt der Header nicht, der Weg über Access bleibt, wie er ist. Eine fehlerhafte Liste sperrt alle, die mit Schlüssel kommen (503). Zu kurze Schlüssel (unter 43 Zeichen) gelten nie.
3. Der Name `live-status` öffnet nur `/api/status`, alle anderen Namen nur `/mcp`; `/api/engineer` nimmt weiter nur `opencode` mit gültiger Signatur an.
4. **Einzeln sperren:** Eintrag entfernen. Der Name steht wie bisher im Protokoll (`mcp_access`).
5. Verglichen wird der Hash mit jedem Eintrag der Liste, ohne vorzeitigen Abbruch.
6. Kommt ein Schlüssel mit, entscheidet nur er, auch wenn ein gültiges Access-Token dabei ist. So lässt sich der neue Weg prüfen, solange Access noch davor steht.

**Verworfen:**

- **Maschinen-Anmeldung bei WorkOS (M2M):** Preis im Ticket #830 als offen genannt und hier nicht geprüft; Live-Status und Agenten hingen zusätzlich am Ausfall von WorkOS.
- **Access nur für `/api/status` und `/mcp` behalten:** geht ohne neuen Code (eigene Access-Anwendung je Pfad), löst Access aber nicht ab. Bleibt der Ausweg, wenn der Owner keine eigenen Schlüssel will.
- **Signatur je Anfrage (HMAC wie beim Webhook):** schützt auch vor Wiederholung, aber übliche MCP-Clients können nur feste Header senden.

[ADR-0043](0043-mcp-zugang-fuer-agenten.md) hat eigene Schlüssel verworfen, weil Access da war; mit dem Abschalten entfällt dieser Grund.

**Folgen:** Schlüssel laufen nicht von selbst ab (Service-Tokens schon) und müssen von Hand gewechselt werden. Cloudflare ersetzt in den Workers-Logs die Werte von Headern, deren Name `auth` enthält ([Doku](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), gelesen am 2026-12-30). Ohne Access erreicht jede Anfrage aus dem Internet den Worker; abgewiesene Anfragen kosten Aufrufe und Logzeilen, lesen aber keine Daten. Reihenfolge und Rückweg: [Runbook](../runbooks/dashboard.md), „Cloudflare Access ablösen“.
