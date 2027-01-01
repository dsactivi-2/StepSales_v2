import { workflow, node, trigger, newCredential, sticky } from '@n8n/workflow-sdk';

const BASE = { __rl: true, mode: 'id', value: 'appLXW1HK6fe213yO', cachedResultName: 'StepSales' };
const T_FEHLERLOG = { __rl: true, mode: 'id', value: 'tbl4Bi56YZstrhe6i', cachedResultName: 'Fehler-Log' };
const LOG_MATCH = { mappingMode: 'autoMapInputData', value: {}, matchingColumns: ['Kurztext'], schema: [{ id: 'Kurztext', displayName: 'Kurztext', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true, removed: false }] };
const AT = { airtableTokenApi: newCredential('StepSales Airtable') };

const onError = trigger({
  type: 'n8n-nodes-base.errorTrigger',
  version: 1,
  config: { name: 'On workflow error' },
  output: [{ json: { execution: { id: '123', url: 'https://n8n.activi.io/execution/123', error: { message: 'Stripe 503' }, lastNodeExecuted: 'Invoice: create' }, workflow: { id: 'abc', name: 'StepSales – Zahlung' } } }]
});

const buildEntry = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build entry',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const ev = $('On workflow error').first().json;
const now = DateTime.now();
const local = now.setZone('Europe/Berlin');
// Scheitert schon der Trigger, fehlen execution.id und execution.url (n8n-Doku „Error Trigger“).
const run = ev.execution || {};
const wf = (ev.workflow && ev.workflow.name) || 'unbekannt';
const rawId = run.id === undefined || run.id === null ? '' : String(run.id).trim();
// Nur eine brauchbare Lauf-ID identifiziert eine Ausführung; sonst gilt der Zeitpunkt.
const id = /^[0-9]{1,100}$/.test(rawId) ? rawId : '';
const short = wf.replace(/^StepSales – /, '');
// „Zahlung“ bleibt je Lauf. „Nach Zahlung“ und „Angaben-Formular“ bilden je Workflow und
// Berliner Kalendertag einen Tagesvorfall; jede Ausführung bekommt eine eigene Zeile, damit
// zwei gleichzeitige Fehlerläufe einander nicht überschreiben. „Alert“ bündelt sie.
const daily = ['StepSales – Nach Zahlung', 'StepSales – Angaben-Formular'].includes(wf);
const day = local.toFormat('dd.MM.yyyy');
// Keine Query und kein Fragment aus der URL übernehmen: Dort können Zugangsdaten stehen.
const url = String(run.url || '').split(/[?#]/)[0];
const kurz = daily
  ? short + ' abgebrochen · ' + day + ' · ' + (id ? 'Lauf ' + id : local.toFormat('HH:mm:ss.SSS'))
  : short + ' abgebrochen · ' + (id ? 'Lauf ' + id : local.toFormat('dd.MM.yyyy HH:mm:ss.SSS'));
const meldung = daily
  ? 'Abgebrochen bei „' + (run.lastNodeExecuted || 'Start') + '“. Das Wählen läuft weiter. Bitte den Vorgang prüfen und nachholen, dann hier auf erledigt setzen. Ursache in n8n: ' + (url || 'Ausführungen des Workflows ansehen')
  : 'Abgebrochen bei „' + (run.lastNodeExecuted || 'Start') + '“. Das Wählen läuft weiter. Bitte prüfen, ob eine Rechnung oder ein Zahlungseingang betroffen ist, nachholen und hier auf erledigt setzen. Ursache in n8n: ' + (url || 'Ausführungen des Workflows ansehen');
// Der Fehlertext bleibt draußen: Er kann Kundendaten aus dem Lauf enthalten.
return [{ json: {
  'Kurztext': kurz,
  'Zeit': now.toISO(),
  'Stufe': 'critical',
  'Quelle': 'n8n',
  'Workflow': wf,
  'Ausführungs-ID': id,
  'Meldung': meldung,
} }];`
    }
  },
  output: [{ json: { Kurztext: 'Zahlung abgebrochen · Lauf 123', Stufe: 'critical' } }]
});

const writeLog = node({
  type: 'n8n-nodes-base.airtable',
  version: 2.2,
  config: {
    name: 'Write error log',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 3000,
    notes: 'Drei Versuche. Scheitert das Schreiben trotzdem, wird die Ausführung rot; der Wächter in Voice Control meldet abgestürzte Workflows unabhängig davon.',
    parameters: { resource: 'record', operation: 'upsert', authentication: 'airtableTokenApi', base: BASE, table: T_FEHLERLOG, columns: LOG_MATCH, options: { typecast: true } },
    credentials: AT
  },
  output: [{ json: { id: 'recLOG0000000001' } }]
});

const note = sticky('## Fehler-Meldung (#895, #1090)\nError-Workflow für „Zahlung“ (je Lauf) sowie „Nach Zahlung“ und „Angaben-Formular“ (je Workflow und Berliner Kalendertag): meldet, stoppt nichts. Eine fehlgeschlagene Rechnung hält die Anrufe nicht an (Entscheidung Denis, 2026-12-29).\nSchreibt einen Eintrag der Stufe critical ins Fehler-Log; „Alert“ schickt ihn innerhalb von 10 Minuten per Mail und Telegram, Voice Control erinnert, bis er erledigt ist. Bei den Tagesvorfällen bekommt jede Ausführung eine eigene Zeile (kein gemeinsamer Tagesstand, kein Überschreiben); „Alert“ bündelt sie je Workflow und Tag und merkt sich den Versand an der Datensatz-ID. Ein neuer Abbruch nach „Erledigt“ löst wieder aus.\nHat keinen Zugriff auf Config und kann dial_enabled deshalb nicht ändern. Alle anderen Workflows behalten „Fehler-Stopp“.', [onError, buildEntry, writeLog], { color: 4 });

export default workflow('stepsales-fehler-meldung', 'StepSales – Fehler-Meldung')
  .add(onError)
  .to(buildEntry)
  .to(writeLog)
  .add(note);
