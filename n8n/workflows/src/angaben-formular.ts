import { workflow, node, trigger, ifElse, newCredential, expr, sticky } from '@n8n/workflow-sdk';

// „StepSales – Angaben-Formular“ (#180, ADR-0049). Nur Quelltext, in n8n noch nicht angelegt.
// Eingang für das eigene deutsche Formular unter https://stepsales.net/angaben. Aufrufer ist nur der Worker der
// Website (website/worker.js, eigenes Secret). Er schickt multipart/form-data: aktion, token, antworten (JSON), Dateien.
// Wirkt nur mit Config.angaben_formular_neu = true; sonst gilt das n8n-Formular in „Nach Zahlung“.
// Vormerken, warten, zurücklesen, speichern, Upload und Telegram-Aufgabe wie dort (gleiche Vormerkung in Antworten).
// In n8n von Hand einstellen (das SDK kennt keine Workflow-Einstellungen): erfolgreiche und fehlgeschlagene
// Ausführungen nicht speichern, sonst stehen Token und Angaben des Kunden zusätzlich in n8n.

const BASE = { __rl: true, mode: 'id', value: 'appLXW1HK6fe213yO', cachedResultName: 'StepSales' };
const T_CONFIG = { __rl: true, mode: 'id', value: 'tblF7wK3OESuyDoFJ', cachedResultName: 'Config' };
const T_EINR = { __rl: true, mode: 'id', value: 'tblSsyBF6mAQkjGiY', cachedResultName: 'Einreichungen' };
const T_FRAGEN = { __rl: true, mode: 'id', value: 'tblqlb06TtNLtURqr', cachedResultName: 'Abfrageliste' };
const T_FEHLERLOG = { __rl: true, mode: 'id', value: 'tbl4Bi56YZstrhe6i', cachedResultName: 'Fehler-Log' };
const AT = { airtableTokenApi: newCredential('StepSales Airtable') };
const TG = { telegramApi: newCredential('StepSales Alerts (Telegram)') };
const AUTO_ID = { mappingMode: 'autoMapInputData', value: {}, matchingColumns: ['id'], schema: [{ id: 'id', displayName: 'id', required: false, defaultMatch: true, display: true, type: 'string', readOnly: true, removed: false }] };
const BY_KURZ = { mappingMode: 'autoMapInputData', value: {}, matchingColumns: ['Kurztext'], schema: [{ id: 'Kurztext', displayName: 'Kurztext', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true, removed: false }] };
const WAHR = { type: 'boolean', operation: 'true', singleValue: true };
const LOSE = { caseSensitive: true, leftValue: '', typeValidation: 'loose' };
// Das Token ist in „Anfrage prüfen“ auf 16 bis 64 Hex-Zeichen geprüft.
const TOKEN_FORMEL = expr("{Token}='{{ $('Anfrage prüfen').first().json.token }}'");

const hook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.2,
  config: {
    name: 'Formular-Eingang',
    notes: 'Eigenes Secret (Header X-StepSales-Secret), nicht das der Agents. Aufrufer: website/worker.js.',
    parameters: { httpMethod: 'POST', path: 'stepsales-angaben-eingang', authentication: 'headerAuth', responseMode: 'responseNode', options: {} },
    credentials: { httpHeaderAuth: newCredential('StepSales Formular Secret') }
  },
  output: [{ json: { body: { aktion: 'oeffnen', token: 'a'.repeat(32) } } }]
});

const pruefeAnfrage = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Anfrage prüfen',
    notes: 'Umschlag und Dateien, vor dem ersten Airtable-Zugriff. Der Dateityp kommt aus den ersten Bytes, nie aus Name oder Angabe des Browsers.',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const item = $input.first();
const b = (item.json || {}).body || {};
const bin = item.binary || {};
const bad = () => [{ json: { valid: false, response: { status: 'ungueltig' } } }];
const token = typeof b.token === 'string' ? b.token : '';
if (!/^[a-f0-9]{16,64}$/.test(token)) return bad();
if (b.aktion === 'oeffnen') return [{ json: { valid: true, aktion: 'oeffnen', token: token } }];
if (b.aktion !== 'absenden' || typeof b.antworten !== 'string' || b.antworten.length > 300000) return bad();
let e;
try { e = JSON.parse(b.antworten); } catch (err) { return bad(); }
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
if (!isObj(e) || typeof e.stand !== 'string' || !isObj(e.werte)) return bad();
const keys = Object.keys(bin);
if (keys.length > 5) return bad();
const typeOf = (buf) => {
  const head = buf.subarray(0, 12).toString('latin1');
  if (head.startsWith('%PDF-')) return ['application/pdf', 'pdf'];
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return ['image/png', 'png'];
  if (buf.subarray(0, 3).toString('hex') === 'ffd8ff') return ['image/jpeg', 'jpg'];
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return ['image/webp', 'webp'];
  return null;
};
const dateien = [];
for (const k of keys) {
  const m = /^datei_(rec[A-Za-z0-9]+)_[0-9]+$/.exec(k);
  if (!m) return bad();
  const d = { frage: m[1] };
  dateien.push(d);
  let buf;
  try { buf = await this.helpers.getBinaryDataBuffer(0, k); } catch (err) { d.problem = 'Die Datei war nicht lesbar. Bitte wählen Sie sie erneut aus.'; continue; }
  if (buf.length > 5 * 1024 * 1024) { d.problem = 'Die Datei ist größer als 5 MB.'; continue; }
  const t = typeOf(buf);
  if (!t) { d.problem = 'Erlaubt sind PDF, PNG, JPG und WebP.'; continue; }
  const stem = String(bin[k].fileName || '').replace(/[.][^.]*$/, '').replace(/[^A-Za-z0-9ÄÖÜäöüß _-]/g, '_').trim().slice(0, 80) || 'datei';
  d.upload = { contentType: t[0], filename: stem + '.' + t[1], file: buf.toString('base64') };
}
return [{ json: { valid: true, aktion: 'absenden', token: token, stand: e.stand, werte: e.werte, dateien: dateien } }];`
    }
  },
  output: [{ json: { valid: true, aktion: 'oeffnen', token: 'a'.repeat(32) } }]
});

const anfrageGueltig = ifElse({ version: 2.2, config: { name: 'Anfrage gültig?', parameters: { conditions: { options: LOSE, conditions: [{ leftValue: expr('{{ $json.valid === true }}'), operator: WAHR }], combinator: 'and' } } } });

const antwort400 = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Antwort 400', parameters: { respondWith: 'json', responseBody: expr('{{ $json.response }}'), options: { responseCode: 400 } } }
});

const antwort500 = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Antwort 500', notes: 'Ohne Inhalt: kein Fehlertext nach außen.', parameters: { respondWith: 'noData', options: { responseCode: 500 } } }
});

const ladeConfig = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Config lesen', executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput', parameters: { resource: 'record', operation: 'search', authentication: 'airtableTokenApi', base: BASE, table: T_CONFIG, returnAll: true, options: { fields: ['Schlüssel', 'Wert'] } }, credentials: AT },
  output: [{ json: { id: 'recCONFIG00000001', 'Schlüssel': 'angaben_formular_neu', 'Wert': 'true' } }]
});

const findeEinreichung = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Einreichung lesen', executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput', parameters: { resource: 'record', operation: 'search', authentication: 'airtableTokenApi', base: BASE, table: T_EINR, returnAll: true, filterByFormula: TOKEN_FORMEL, options: { fields: ['Token', 'Status', 'Lead', 'Testdaten', 'Eingeladen am', 'Erinnert am', 'Antworten'] } }, credentials: AT },
  output: [{ json: { id: 'recEINR0000000001', Token: 'a'.repeat(32), Status: 'offen' } }]
});

const findeFragen = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Fragen lesen', executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput', parameters: { resource: 'record', operation: 'search', authentication: 'airtableTokenApi', base: BASE, table: T_FRAGEN, returnAll: true, filterByFormula: '{Aktiv}', options: { fields: ['Frage', 'Reihenfolge', 'Typ', 'Pflicht', 'Hilfetext', 'Auswahloptionen', 'Platzhalter'] } }, credentials: AT },
  output: [{ json: { id: 'recQ00000000001', Frage: 'Stellentitel', Reihenfolge: 10, Typ: 'text_kurz', Pflicht: true } }]
});

const bewerte = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Bewerten',
    notes: 'Entscheidet, was der Link darf, baut die Fragen und prüft jede Antwort gegen die Abfrageliste.',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const flat = (j) => Object.assign({}, j.fields || j, { id: j.id });
const rows = (name) => $(name).all().map((i) => flat(i.json)).filter((r) => r.id);
const v = $('Anfrage prüfen').first().json;
const say = (status, extra) => [{ json: { speichern: false, response: Object.assign({ status: status }, extra) } }];
const cfg = {};
rows('Config lesen').forEach((r) => { if (r['Schlüssel']) cfg[r['Schlüssel']] = String(r['Wert'] == null ? '' : r['Wert']).trim(); });
if (cfg.angaben_formular_neu !== 'true') return say('aus');
const sub = rows('Einreichung lesen').find((s) => s['Token'] === v.token);
if (!sub) return say('ungueltig');
if (['eingereicht', 'veröffentlicht'].includes(sub['Status'])) return say('vorhanden');
if (sub['Status'] !== 'offen') return say('ungueltig');
// Der Link gilt 30 Tage ab der letzten Mail, die ihn enthielt. Ohne Einladung gilt er nicht.
const now = DateTime.now().toMillis();
const sent = Math.max(...['Eingeladen am', 'Erinnert am'].map((f) => Date.parse(sub[f] || '') || 0));
if (!sent) return say('ungueltig');
if (now - sent > 30 * 86400000) return say('abgelaufen');
if (now - Number(String(sub['Antworten'] || '').split(' · ')[1]) < 120000) return say('laeuft');
const qs = rows('Fragen lesen').sort((a, b) => (Number(a['Reihenfolge']) || 0) - (Number(b['Reihenfolge']) || 0));
if (!qs.length || (sub['Testdaten'] !== true && qs.some((q) => q['Platzhalter'] === true))) return say('aus');
const TYPES = ['text_kurz', 'text_lang', 'datei', 'auswahl', 'ja_nein', 'bestaetigung', 'datum', 'url', 'email', 'telefon'];
const fragen = qs.map((q) => {
  const typ = TYPES.includes(q['Typ']) ? q['Typ'] : 'text_kurz';
  const f = { id: q.id, frage: String(q['Frage'] || '').replace(/^PLATZHALTER:\\s*/, ''), hilfe: String(q['Hilfetext'] || '').trim(), typ: typ, pflicht: q['Pflicht'] === true || typ === 'bestaetigung' };
  if (typ === 'auswahl') f.optionen = String(q['Auswahloptionen'] || '').split('\\n').map((o) => o.trim()).filter(Boolean);
  if (typ === 'ja_nein') f.optionen = ['Ja', 'Nein'];
  if (typ === 'bestaetigung') f.optionen = ['Ja, ich bestätige das.'];
  return f;
});
// Der Browser schickt den Stand zurück, den der Kunde gesehen hat. So wird nie ein Wortlaut bestätigt, den er nicht kannte.
const stand = JSON.stringify(fragen);
if (v.aktion === 'oeffnen') return say('offen', { fragen: fragen, stand: stand });
if (v.stand !== stand) return say('geaendert');
const known = Object.fromEntries(fragen.map((f) => [f.id, f]));
if (Object.keys(v.werte).some((k) => !known[k] || known[k].typ === 'datei') || v.dateien.some((d) => !known[d.frage] || known[d.frage].typ !== 'datei')) return say('ungueltig');
const isDate = (t) => {
  const m = /^([0-9]{1,2})[.]([0-9]{1,2})[.]([0-9]{4})$/.exec(t);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCFullYear() === +m[3] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[1];
};
const problemOf = (f, t) => {
  if (t.length > (f.typ === 'text_lang' ? 20000 : 500)) return 'Der Text ist zu lang (höchstens ' + (f.typ === 'text_lang' ? '20.000' : '500') + ' Zeichen).';
  if (f.optionen && !f.optionen.includes(t)) return f.typ === 'bestaetigung' ? 'Bitte setzen Sie das Häkchen.' : 'Bitte wählen Sie eine der Antworten aus.';
  if (f.typ === 'datum' && !isDate(t)) return 'Bitte geben Sie das Datum so ein: TT.MM.JJJJ.';
  if (f.typ === 'url' && !/^https?:[/][/][^/ ]+[.][^ ]+$/i.test(t)) return 'Bitte geben Sie eine vollständige Adresse ein, zum Beispiel https://www.example.com.';
  if (f.typ === 'email' && !/^[^@ ]+@[^@ ]+[.][^@ .]+$/.test(t)) return 'Bitte geben Sie eine gültige E-Mail-Adresse ein.';
  if (f.typ === 'telefon' && !/^[+]?[0-9 ()/.-]{6,30}$/.test(t)) return 'Bitte geben Sie eine gültige Telefonnummer ein.';
  return '';
};
const MISSING = { datei: 'Bitte wählen Sie eine Datei aus.', auswahl: 'Bitte wählen Sie eine Antwort aus.', ja_nein: 'Bitte wählen Sie eine Antwort aus.', bestaetigung: 'Bitte setzen Sie das Häkchen.' };
const fehler = {};
const lines = [];
const uploads = [];
fragen.forEach((f) => {
  let t = '';
  if (f.typ === 'datei') {
    const own = v.dateien.filter((d) => d.frage === f.id);
    const broken = own.find((d) => d.problem);
    if (broken) fehler[f.id] = broken.problem;
    own.filter((d) => d.upload).forEach((d) => uploads.push(d.upload));
    t = own.filter((d) => d.upload).map((d) => d.upload.filename).join(', ');
  } else {
    const raw = v.werte[f.id];
    if (raw !== undefined && typeof raw !== 'string') { fehler[f.id] = 'Diese Eingabe ist ungültig.'; return; }
    t = String(raw || '').replace(/\\r\\n?/g, '\\n').replace(/[\\u0000-\\u0008\\u000b-\\u001f\\u007f]/g, '').trim();
    if (f.typ !== 'text_lang') t = t.replace(/\\s+/g, ' ');
    if (t) { const p = problemOf(f, t); if (p) fehler[f.id] = p; }
  }
  if (!t && f.pflicht && !fehler[f.id]) fehler[f.id] = MISSING[f.typ] || 'Bitte füllen Sie dieses Feld aus.';
  lines.push(f.frage + (f.hilfe ? ' (' + f.hilfe + ')' : '') + ':\\n' + (t || '–'));
});
const text = lines.join('\\n\\n');
// Ein Textfeld in Airtable fasst 100.000 Zeichen. Nie still kürzen.
if (text.length > 95000) fragen.filter((f) => f.typ === 'text_lang').forEach((f) => { fehler[f.id] = 'Alle Texte zusammen sind zu lang. Bitte kürzen Sie.'; });
if (Object.keys(fehler).length) return say('fehler', { fehler: fehler });
return [{ json: { speichern: true, sub_id: sub.id, lead_id: (sub['Lead'] || [])[0] || '', test: sub['Testdaten'] === true, chat: cfg.telegram_chat_id || '', text: text, uploads: uploads } }];`
    }
  },
  output: [{ json: { speichern: true, sub_id: 'recEINR0000000001', lead_id: 'recTESTLEAD000001', test: true, chat: '-100123', text: 'Stellentitel:\nX', uploads: [] } }]
});

const sollSpeichern = ifElse({ version: 2.2, config: { name: 'Speichern?', parameters: { conditions: { options: LOSE, conditions: [{ leftValue: expr('{{ $json.speichern === true }}'), operator: WAHR }], combinator: 'and' } } } });

const antwortStand = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Antwort Stand', parameters: { respondWith: 'json', responseBody: expr('{{ $json.response }}'), options: { responseCode: 200 } } }
});

// Airtable kennt keine Sperre: vormerken, warten, zurücklesen (wie „Nach Zahlung“, Restfenster dort beschrieben).
const vormerkung = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: { name: 'Vormerkung', parameters: { mode: 'runOnceForAllItems', jsCode: `return [{ json: { id: $('Bewerten').first().json.sub_id, 'Antworten': 'Wird gespeichert · ' + DateTime.now().toMillis() + ' · ' + $execution.id } }];` } },
  output: [{ json: { id: 'recEINR0000000001', Antworten: 'Wird gespeichert · 1796000000000 · 1' } }]
});

const schreibeVormerkung = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Einreichung vormerken', onError: 'continueErrorOutput', parameters: { resource: 'record', operation: 'update', authentication: 'airtableTokenApi', base: BASE, table: T_EINR, columns: AUTO_ID, options: { typecast: true } }, credentials: AT },
  output: [{ json: { id: 'recEINR0000000001' } }]
});

const warte = node({
  type: 'n8n-nodes-base.wait',
  version: 1.1,
  config: { name: 'Kurz warten', notes: 'Bis eine gleichzeitige Absendung ihre Vormerkung geschrieben hat.', parameters: { resume: 'timeInterval', amount: 5, unit: 'seconds' } },
  output: [{ json: { id: 'recEINR0000000001' } }]
});

const leseVormerkung = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Vormerkung lesen', executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput', parameters: { resource: 'record', operation: 'search', authentication: 'airtableTokenApi', base: BASE, table: T_EINR, returnAll: true, filterByFormula: TOKEN_FORMEL, options: { fields: ['Status', 'Antworten'] } }, credentials: AT },
  output: [{ json: { id: 'recEINR0000000001', Status: 'offen' } }]
});

const eigene = ifElse({ version: 2.2, config: { name: 'Eigene Vormerkung?', parameters: { conditions: { options: LOSE, conditions: [{ leftValue: expr("{{ ($json.fields || $json).Status === 'offen' && ($json.fields || $json).Antworten === $('Vormerkung').first().json.Antworten }}"), operator: WAHR }], combinator: 'and' } } } });

const antwortLaeuft = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Antwort läuft', parameters: { respondWith: 'json', responseBody: '{"status":"laeuft"}', options: { responseCode: 200 } } }
});

const angaben = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: { name: 'Angaben', parameters: { mode: 'runOnceForAllItems', jsCode: `const b = $('Bewerten').first().json;
return [{ json: { id: b.sub_id, 'Antworten': b.text, 'Status': 'eingereicht', 'Eingereicht am': DateTime.now().toUTC().toISO() } }];` } },
  output: [{ json: { id: 'recEINR0000000001', Status: 'eingereicht' } }]
});

const speichere = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Angaben speichern', onError: 'continueErrorOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 1000, parameters: { resource: 'record', operation: 'update', authentication: 'airtableTokenApi', base: BASE, table: T_EINR, columns: AUTO_ID, options: { typecast: true } }, credentials: AT },
  output: [{ json: { id: 'recEINR0000000001' } }]
});

const antwortGespeichert = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Antwort gespeichert', notes: 'Sofort nach dem Speichern: Upload und Telegram dürfen dem Kunden keinen Fehler zeigen.', parameters: { respondWith: 'json', responseBody: '{"status":"gespeichert"}', options: { responseCode: 200 } } }
});

// Scheitert das Speichern endgültig, darf die eigene Vormerkung keinen neuen Versuch blockieren.
const leseNachFehler = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Stand nach Fehler', executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput', parameters: { resource: 'record', operation: 'search', authentication: 'airtableTokenApi', base: BASE, table: T_EINR, returnAll: true, filterByFormula: TOKEN_FORMEL, options: { fields: ['Status', 'Antworten'] } }, credentials: AT },
  output: [{ json: { id: 'recEINR0000000001', Status: 'offen' } }]
});

const nochEigene = ifElse({ version: 2.2, config: { name: 'Noch eigene Vormerkung?', parameters: { conditions: { options: LOSE, conditions: [{ leftValue: expr("{{ ($json.fields || $json).Status === 'offen' && ($json.fields || $json).Antworten === $('Vormerkung').first().json.Antworten }}"), operator: WAHR }], combinator: 'and' } } } });

const freigabe = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: { name: 'Freigabe', parameters: { mode: 'runOnceForAllItems', jsCode: `return [{ json: { id: $('Bewerten').first().json.sub_id, 'Antworten': '' } }];` } },
  output: [{ json: { id: 'recEINR0000000001', Antworten: '' } }]
});

const gibFrei = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Vormerkung freigeben', onError: 'continueRegularOutput', parameters: { resource: 'record', operation: 'update', authentication: 'airtableTokenApi', base: BASE, table: T_EINR, columns: AUTO_ID, options: { typecast: true } }, credentials: AT },
  output: [{ json: { id: 'recEINR0000000001' } }]
});

const dateien = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Dateien',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const b = $('Bewerten').first().json;
const out = b.uploads.map((body) => ({ json: { url: 'https://content.airtable.com/v0/appLXW1HK6fe213yO/' + b.sub_id + '/fldFhNnIEyVc8B9Ad/uploadAttachment', body: body } }));
return out.length ? out : [{ json: { _skip: true } }];`
    }
  },
  output: [{ json: { _skip: true } }]
});

const hatDateien = ifElse({ version: 2.2, config: { name: 'Dateien da?', parameters: { conditions: { options: LOSE, conditions: [{ leftValue: expr('{{ $json._skip !== true }}'), operator: WAHR }], combinator: 'and' } } } });

const ladeHoch = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.2,
  config: {
    name: 'Datei hochladen',
    onError: 'continueRegularOutput',
    parameters: { method: 'POST', url: expr('{{ $json.url }}'), authentication: 'predefinedCredentialType', nodeCredentialType: 'airtableTokenApi', sendBody: true, specifyBody: 'json', jsonBody: expr('{{ JSON.stringify($json.body) }}'), options: { response: { response: { fullResponse: true, neverError: true } } } },
    credentials: AT
  },
  output: [{ json: { id: 'recEINR0000000001' } }]
});

const aufgabe = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Aufgabe',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const b = $('Bewerten').first().json;
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Gründe je fehlender Datei fürs Fehler-Log, nie mit Dateinamen (können Personendaten enthalten, #639).
const lost = [];
if ($('Datei hochladen').isExecuted) $('Datei hochladen').all().forEach((i) => {
  const { statusCode, body, error, id } = i.json;
  if (id && statusCode === undefined && error === undefined) return; // Antwortformat früherer Läufe
  if (Number.isInteger(statusCode) && statusCode >= 200 && statusCode < 300 && error === undefined) {
    if (!body || !body.id || body.error !== undefined) lost.push('Upload ohne gültigen Datensatz');
    return;
  }
  const httpError = Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599;
  lost.push(httpError ? 'Upload abgelehnt (HTTP ' + statusCode + ')' : 'Upload abgelehnt');
});
const n = b.uploads.length;
const files = n ? '\\n\\nDateien: ' + (n - lost.length) + ' (in Airtable)' + (lost.length ? ', ' + lost.length + ' nicht gespeichert (siehe Fehler-Log)' : '') : '';
const body = (b.test ? '[TEST] ' : '') + '📝 Neue Anzeige zur Veröffentlichung\\n\\n' + b.text.slice(0, 3400) + files + '\\n\\nNach Veröffentlichung in Airtable Status auf „veröffentlicht“ setzen: https://airtable.com/appLXW1HK6fe213yO/tblSsyBF6mAQkjGiY/' + b.sub_id;
return [{ json: { chat: b.chat, text: esc(body), lost: lost } }];`
    }
  },
  output: [{ json: { chat: '-100123', text: 'Neue Anzeige', lost: [] } }]
});

const sendeAufgabe = node({
  type: 'n8n-nodes-base.telegram',
  version: 1.2,
  config: {
    name: 'Aufgabe senden',
    onError: 'continueRegularOutput',
    parameters: { resource: 'message', operation: 'sendMessage', chatId: expr('{{ $json.chat }}'), text: expr('{{ $json.text }}'), additionalFields: { appendAttribution: false, parse_mode: 'HTML' } },
    credentials: TG
  },
  output: [{ json: { ok: true } }]
});

const pruefeAufgabe = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Aufgabe angekommen?',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const r = ($input.first() || {}).json || {};
const t = $('Aufgabe').first().json;
const b = $('Bewerten').first().json;
const failed = !t.chat || r.error !== undefined || r.ok === false || (r.ok !== true && r.result === undefined && r.message_id === undefined);
const log = (kurz, meldung) => ({ json: { 'Kurztext': kurz + ' · ' + b.sub_id, 'Zeit': DateTime.now().toUTC().toISO(), 'Quelle': 'n8n', 'Stufe': 'error', 'Workflow': 'StepSales – Angaben-Formular', 'Meldung': meldung, 'Lead-ID': b.lead_id, 'Testdaten': b.test } });
const logs = [];
if (t.lost.length) logs.push(log('Datei nicht gespeichert', t.lost.length + ' Datei(en) aus dem Formular fehlen in der Einreichung. Grund: ' + [...new Set(t.lost)].join('; ') + '. Die Antworten sind gespeichert.'));
if (failed) logs.push(log('Telegram-Aufgabe gescheitert', 'Angaben sind eingereicht, aber die Aufgabe ging nicht per Telegram ans Team' + (t.chat ? '' : ' (Config.telegram_chat_id ist leer)') + '. Einreichung in Airtable öffnen, Anzeige veröffentlichen und Status auf „veröffentlicht“ setzen.'));
return logs.length ? logs : [{ json: { _skip: true } }];`
    }
  },
  output: [{ json: { _skip: true } }]
});

const hatWarnung = ifElse({ version: 2.2, config: { name: 'Warnung?', parameters: { conditions: { options: LOSE, conditions: [{ leftValue: expr('{{ $json._skip !== true }}'), operator: WAHR }], combinator: 'and' } } } });

const schreibeWarnung = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: { name: 'Warnung schreiben', parameters: { resource: 'record', operation: 'upsert', authentication: 'airtableTokenApi', base: BASE, table: T_FEHLERLOG, columns: BY_KURZ, options: { typecast: true } }, credentials: AT },
  output: [{ json: { id: 'recLOG00000000001' } }]
});

const stoerung = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Störung melden',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const now = DateTime.now().toUTC();
return [{ json: {
  'Kurztext': 'Formular-Störung · ' + now.toFormat('yyyy-LL-dd HH') + ' UTC',
  'Zeit': now.toISO(), 'Quelle': 'n8n', 'Stufe': 'error',
  'Workflow': 'StepSales – Angaben-Formular', 'Meldung': 'Airtable-Zugriff fehlgeschlagen (HTTP 500).'
} }];`
    }
  }
});

const schreibeStoerung = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: {
    name: 'Störung schreiben', retryOnFail: true, maxTries: 3,
    parameters: { resource: 'record', operation: 'upsert', authentication: 'airtableTokenApi', base: BASE, table: T_FEHLERLOG, columns: BY_KURZ, options: { typecast: true } },
    credentials: AT
  }
});

const note = sticky('## StepSales – Angaben-Formular (#180, ADR-0049)\nEingang für das eigene Formular unter stepsales.net/angaben. Aufrufer: Worker der Website mit „StepSales Formular Secret“.\n\n**Aus**, solange Config.angaben_formular_neu nicht `true` ist. Der Link gilt 30 Tage ab der letzten Mail; verlängern: „Eingeladen am“ in der Einreichung auf heute setzen.\n\n**Einstellung von Hand:** Ausführungen nicht speichern (weder erfolgreiche noch fehlgeschlagene), sonst stehen die Angaben des Kunden in n8n.', [pruefeAnfrage, bewerte], { color: 4 });

const nachSpeichern = aufgabe.to(sendeAufgabe.to(pruefeAufgabe.to(hatWarnung.onTrue(schreibeWarnung))));

export default workflow('stepsales-angaben-formular', 'StepSales – Angaben-Formular')
  .add(hook)
  .to(pruefeAnfrage.to(anfrageGueltig
    .onTrue(ladeConfig.to(findeEinreichung.to(findeFragen.to(bewerte.to(sollSpeichern
      .onTrue(vormerkung.to(schreibeVormerkung.to(warte.to(leseVormerkung.to(eigene
        .onTrue(angaben.to(speichere.to(antwortGespeichert.to(dateien.to(hatDateien
          .onTrue(ladeHoch.to(nachSpeichern))
          .onFalse(nachSpeichern))))))
        .onFalse(antwortLaeuft))))))
      .onFalse(antwortStand))))))
    .onFalse(antwort400)))
  .add(ladeConfig.onError(antwort500))
  .add(findeEinreichung.onError(antwort500))
  .add(findeFragen.onError(antwort500))
  .add(schreibeVormerkung.onError(antwort500))
  .add(leseVormerkung.onError(antwort500))
  .add(speichere.onError(leseNachFehler.to(nochEigene
    .onTrue(freigabe.to(gibFrei.to(antwort500)))
    .onFalse(antwort500))))
  .add(leseNachFehler.onError(antwort500))
  .add(antwort500.to(stoerung.to(schreibeStoerung)))
  .add(note);
