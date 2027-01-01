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
// Scheitert schon der Trigger, fehlen execution.id und execution.url (n8n-Doku „Error Trigger“).
const run = ev.execution || {};
const wf = (ev.workflow && ev.workflow.name) || 'unbekannt';
const id = /^[0-9]+$/.test(String(run.id || '')) ? String(run.id) : '';
// Je Lauf: Ein gemeinsamer Schlüssel träfe eine erledigte Zeile, der neue Abbruch bliebe ohne Alarm (#1087).
const key = id ? 'Lauf ' + id : now.setZone('Europe/Berlin').toFormat('dd.MM.yyyy HH:mm:ss.SSS');
// Der Fehlertext bleibt draußen: Er kann Kundendaten aus dem Lauf enthalten.
return [{ json: {
  'Kurztext': wf.replace(/^StepSales – /, '') + ' abgebrochen · ' + key,
  'Zeit': now.toISO(),
  'Stufe': 'critical',
  'Quelle': 'n8n',
  'Workflow': wf,
  'Ausführungs-ID': id,
  'Meldung': 'Abgebrochen bei „' + (run.lastNodeExecuted || 'Start') + '“. Das Wählen läuft weiter. Bitte prüfen, was dabei liegen geblieben ist, nachholen und hier auf erledigt setzen. ' + (id ? 'Ursache in n8n bei Lauf ' + id + ' prüfen.' : 'Ausführungen des Workflows in n8n prüfen.'),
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

const note = sticky('## Fehler-Meldung (#895)\nError-Workflow für Zahlung, Nach Zahlung und Angaben-Formular. Ein Eintrag je Lauf.\nSchreibt einen Eintrag der Stufe critical ins Fehler-Log; „Alert“ schickt ihn innerhalb von 10 Minuten per Mail und Telegram, Voice Control erinnert, bis er erledigt ist. Abbrüche von Nach Zahlung und Angaben-Formular bündelt „Alert“ je Tag (#1090).\nHat keinen Zugriff auf Config und kann dial_enabled deshalb nicht ändern.', [onError, buildEntry, writeLog], { color: 4 });

export default workflow('stepsales-fehler-meldung', 'StepSales – Fehler-Meldung')
  .add(onError)
  .to(buildEntry)
  .to(writeLog)
  .add(note);
