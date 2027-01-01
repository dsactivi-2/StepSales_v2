// Lokale Regressionstests für #1073. Nur die Code-Nodes und ihre Verbindungen laufen hier.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const workflows = fileURLToPath(new URL('../../n8n/workflows/', import.meta.url));
const source = (file) => readFileSync(join(workflows, 'src', file + '.ts'), 'utf8');
const block = (file, name) => source(file).split("name: '" + name + "'")[1].split('\n});')[0];

function edges(file) {
  const temp = mkdtempSync(join(tmpdir(), 'stepsales-1073-'));
  try {
    const path = join(temp, 'empty.json');
    writeFileSync(path, JSON.stringify({ nodes: [{ name: 'Dummy', type: 'dummy' }], connections: {} }));
    const result = spawnSync(process.execPath, [join(workflows, 'scripts/compare_export.mjs'),
      '--export', path, '--source', join(workflows, 'src', file + '.ts'), '--json'], { encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    const outputs = {};
    for (const finding of JSON.parse(result.stdout).findings) {
      const match = /^nur im Quelltext: (.+) \[main (\d+)\] → (.+) \[main 0\]$/.exec(finding.text);
      if (match) {
        const key = match[1] + '/' + match[2];
        assert.equal(outputs[key], undefined, 'Paralleler Ausgang ' + key);
        outputs[key] = match[3];
      }
    }
    return outputs;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// Schmale Uhr-Attrappe für feste Testzeiten. Die Tests prüfen weder Luxon noch n8n-Wartezeiten.
function run(file, name, { nodes = {}, input = {}, store = {}, iso = '2026-12-30T12:00:00Z', id = '7' } = {}) {
  const literal = source(file).split("name: '" + name + "'")[1].match(/jsCode: (`[^]*?`)/)[1];
  const code = Function('return ' + literal)();
  const now = {
    toUTC: () => now, toISO: () => iso, setZone: () => now, toISODate: () => iso.slice(0, 10),
    toFormat: (fmt) => {
      const date = iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4);
      const time = iso.slice(11, 19) + '.000';
      if (fmt === 'dd.MM.yyyy HH:mm:ss.SSS') return date + ' ' + time;
      if (fmt === 'dd.MM.yyyy') return date;
      if (fmt === 'HH:mm:ss.SSS') return time;
      assert.equal(fmt, 'yyyy-LL-dd HH');
      return iso.slice(0, 13).replace('T', ' ');
    },
  };
  const items = (values) => ({ isExecuted: values.length > 0, all: () => values.map(json => ({ json })), first: () => ({ json: values[0] }) });
  return Function('$', '$input', 'DateTime', '$getWorkflowStaticData', '$execution', code)(
    key => items(nodes[key] || []), items([input]), { now: () => now }, () => store, { id });
}

const planner = 'nach-zahlung';
const form = 'angaben-formular';
const payment = 'zahlung';

test('Fehler-Meldung schreibt für alle Workflows einen Eintrag je Lauf', () => {
  const entry = (workflow, id, iso) => run('fehler-meldung', 'Build entry', { iso, nodes: {
    'On workflow error': [{ workflow: { name: 'StepSales – ' + workflow },
      execution: { id, url: 'https://example.invalid/?token=VERTRAULICH', lastNodeExecuted: 'Plan', error: { message: 'VERTRAULICH' } } }],
  } })[0].json;
  for (const wf of ['Zahlung', 'Nach Zahlung', 'Angaben-Formular']) {
    const log = entry(wf, '1');
    const daily = wf !== 'Zahlung';
    assert.equal(log.Kurztext, daily ? wf + ' abgebrochen · 30.12.2026 · Lauf 1' : wf + ' abgebrochen · Lauf 1');
    assert.equal(log.Kurztext, entry(wf, '1', '2026-12-30T20:00:00Z').Kurztext);
    if (daily) assert.notEqual(log.Kurztext, entry(wf, '1', '2026-12-31T12:00:00Z').Kurztext);
    assert.notEqual(log.Kurztext, entry(wf, '2').Kurztext);
    assert.equal(log.Stufe, 'critical');
    assert.doesNotMatch(JSON.stringify(log), /VERTRAULICH/);
  }
  assert.equal(entry('Nach Zahlung', 'VERTRAULICH')['Ausführungs-ID'], '');
  assert.doesNotMatch(source('fehler-meldung'), /table: T_CONFIG/);
});

test('Vorhandene Einreichung verhindert erneute Zahlung-ohne-Lead-Schreiblast', () => {
  const nodes = {
    'Find paid payments': [{ id: 'recPay' }],
    'Find submissions': [{ id: 'recSub', Zahlung: ['recPay'], Status: 'eingereicht' }],
  };
  const plan = run(planner, 'Plan', { nodes })[0].json;
  assert.deepEqual(plan.logs, []);
  assert.deepEqual(plan.creates, []);
});

test('Planer meldet die Zahlung ohne Lead unter ihrer ID; keine Einreichung', () => {
  const nodes = { 'Find paid payments': [{ id: 'recPAY', fields: { id: 'VERTRAULICH', 'Zahlungs-Ref': 'VERTRAULICH' } }] };
  const plan = run(planner, 'Plan', { nodes })[0].json;
  assert.deepEqual(plan.creates, []);
  assert.deepEqual(plan.mails, []);
  assert.equal(plan.logs.length, 1);
  assert.equal(plan.logs[0].Kurztext, 'Zahlung ohne Lead · recPAY');
  assert.equal(plan.logs[0].Stufe, 'error');
  assert.doesNotMatch(JSON.stringify(plan.logs), /VERTRAULICH/);
  assert.match(block(planner, 'Write warnings'), /operation: 'upsert'.*columns: BY_KURZ/);
});

test('Alle neun wiederholbaren Planer-Nodes haben drei Versuche, Create submissions nur einen', () => {
  const configs = source(planner).split('// ---------- Teil 2')[0].split('\n')
    .filter(line => line.includes("resource: 'record'"));
  assert.equal(configs.length, 10);
  for (const config of configs) {
    if (config.includes("name: 'Create submissions'")) assert.doesNotMatch(config, /retryOnFail: true/);
    else assert.match(config, /retryOnFail: true, maxTries: 3/);
  }
});

test('Altes Formular erreicht nach Speicherfehler genau einen Log-Upsert und den Kundenhinweis', () => {
  const graph = edges(planner);
  assert.equal(graph['Save answers/1'], 'Form: save failure payload');
  assert.equal(graph['Form: save error read/0'], 'Form: save error ours?');
  assert.equal(graph['Form: save error ours?/0'], 'Form: release claim payload');
  assert.equal(graph['Form: release claim payload/0'], 'Form: release claim');
  assert.equal(graph['Form: save error read/1'], 'Form: save failed');
  assert.equal(graph['Form: save error ours?/1'], 'Form: already submitted');
  assert.equal(graph['Form: release claim/0'], 'Form: save failed');
  assert.equal(graph['Form: save failure payload/0'], 'Form: log save failure');
  assert.equal(graph['Form: log save failure/0'], 'Form: save error read');
  for (const node of ['Form: release claim', 'Form: log save failure']) {
    assert.match(block(planner, node), /onError: 'continueRegularOutput'/);
  }
  assert.match(block(planner, 'Form: log save failure'), /operation: 'upsert'.*columns: BY_KURZ/);
  const rows = run(planner, 'Form: save failure payload', { nodes: {
    'Build form': [{ sub_id: 'recSUB', token: 'VERTRAULICH' }] }, input: { error: 'VERTRAULICH' } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].json.Kurztext, 'Angaben nicht gespeichert · recSUB · Lauf 7');
  assert.equal(rows[0].json.Stufe, 'error');
  assert.doesNotMatch(JSON.stringify(rows), /VERTRAULICH/);
});

test('Neues Formular antwortet vor dem stündlichen Fehler-Log', () => {
  const graph = edges(form);
  for (const node of ['Config lesen', 'Einreichung lesen', 'Fragen lesen', 'Einreichung vormerken',
    'Vormerkung lesen', 'Stand nach Fehler']) assert.equal(graph[node + '/1'], 'Antwort 500');
  assert.equal(graph['Angaben speichern/1'], 'Stand nach Fehler');
  assert.equal(graph['Vormerkung freigeben/0'], 'Antwort 500');
  assert.equal(graph['Antwort 500/0'], 'Störung melden');
  assert.equal(graph['Störung melden/0'], 'Störung schreiben');
  assert.match(block(form, 'Störung schreiben'), /operation: 'upsert'.*columns: BY_KURZ/);
  const report = iso => run(form, 'Störung melden', { iso, input: { error: 'VERTRAULICH' } })[0].json;
  const entry = report('2026-12-30T12:00:00Z');
  assert.equal(report('2026-12-30T12:59:59Z').Kurztext, entry.Kurztext);
  assert.notEqual(report('2026-12-30T13:00:00Z').Kurztext, entry.Kurztext);
  assert.equal(entry.Kurztext, 'Formular-Störung · 2026-12-30 12 UTC');
  assert.equal(entry.Stufe, 'error');
  assert.doesNotMatch(JSON.stringify(entry), /VERTRAULICH/);
});

test('Stripe antwortet 400, überspringt signature_missing und meldet je Stunde einen Vertragscode', () => {
  const graph = edges(payment);
  for (const gate of ['Signature valid?', 'Event id ok?', 'Event valid?']) {
    assert.equal(graph[gate + '/1'], 'Respond 400');
  }
  assert.equal(graph['Respond 400/0'], 'Webhook: rejection payload');
  assert.equal(graph['Webhook: rejection payload/0'], 'Webhook: log rejection');
  assert.match(block(payment, 'Webhook: log rejection'), /operation: 'upsert'.*columns: LOG_MATCH/);
  const store = {};
  const reject = (reason, iso) => run(payment, 'Webhook: rejection payload',
    { store, iso, input: { reason, body: 'VERTRAULICH' } });
  for (const reason of ['signature_unavailable', 'signature_invalid', 'signature_expired',
    'event_id_invalid', 'event_not_found', 'event_invalid']) {
    const [row] = run(payment, 'Webhook: rejection payload', { input: { reason } });
    assert.equal(row.json.Meldung, reason);
    assert.equal(row.json.Kurztext, 'Stripe-Meldung abgelehnt · 2026-12-30 12 UTC');
  }
  assert.deepEqual(reject('signature_missing'), []);
  assert.deepEqual(reject('VERTRAULICH'), []);
  const entry = reject('signature_invalid')[0].json;
  assert.equal(entry.Meldung, 'signature_invalid');
  assert.equal(entry.Stufe, 'error');
  assert.equal(entry.Kurztext, 'Stripe-Meldung abgelehnt · 2026-12-30 12 UTC');
  assert.doesNotMatch(JSON.stringify(entry), /VERTRAULICH/);
  assert.equal(graph['Webhook: log rejection/0'], 'Webhook: remember logged rejection');
  assert.doesNotMatch(block(payment, 'Webhook: log rejection'), /onError:|continueOnFail/);
  // Kein erfolgreicher Upsert: dieselbe Stunde bleibt für die nächste Zustellung offen.
  assert.equal(reject('event_not_found')[0].json.Kurztext, entry.Kurztext);
  run(payment, 'Webhook: remember logged rejection', { nodes: { 'Webhook: rejection payload': [entry] }, store });
  assert.deepEqual(reject('event_not_found', '2026-12-30T12:59:59Z'), []);
  assert.notEqual(reject('event_not_found', '2026-12-30T13:00:00Z')[0].json.Kurztext, entry.Kurztext);
});

test('Planerwarnung übernimmt weder Firmennamen noch den Token', () => {
  const nodes = {
    'Find questions': [{ id: 'recQ', Platzhalter: true }],
    'Find paid leads': [{ id: 'recLead', Firma: 'VERTRAULICH' }],
    'Find submissions': [{ id: 'recSub', Status: 'offen', Lead: ['recLead'], Token: 'f'.repeat(32) }],
  };
  const [warning] = run(planner, 'Plan', { nodes })[0].json.logs;
  assert.equal(warning['Lead-ID'], 'recLead');
  assert.doesNotMatch(JSON.stringify(warning), /VERTRAULICH|f{32}/);
});

test('Beide Formulare melden Uploadfehler ohne Antworten, Dateinamen und Fehlervolltext', () => {
  const data = { sub_id: 'recSub', lead_id: 'recLead', uploads: [{ filename: 'VERTRAULICH' }],
    files: ['q1'], lost: [], text: 'VERTRAULICH' };
  for (const [file, payload, check, nodes] of [
    [planner, 'Task text', 'Task sent?', { 'Build form': [data], 'Collect answers': [data],
      'Upload file': [{ error: { message: 'VERTRAULICH' } }] }],
    [form, 'Aufgabe', 'Aufgabe angekommen?', { 'Bewerten': [data],
      'Datei hochladen': [{ error: { message: 'VERTRAULICH' } }] }],
  ]) {
    const task = run(file, payload, { nodes })[0].json;
    assert.deepEqual(task.lost, ['Upload abgelehnt']);
    const upload = file === planner ? 'Upload file' : 'Datei hochladen';
    assert.match(block(file, upload), /fullResponse: true, neverError: true/);
    for (const [response, lost] of [
      [{ statusCode: 413, body: { id: 'recBad', error: 'VERTRAULICH' } }, ['Upload abgelehnt (HTTP 413)']],
      [{ statusCode: 503, body: 'VERTRAULICH' }, ['Upload abgelehnt (HTTP 503)']],
      [{ statusCode: 'VERTRAULICH' }, ['Upload abgelehnt']],
      [{ statusCode: 200, body: {} }, ['Upload ohne gültigen Datensatz']],
      [{ statusCode: 200, body: { id: 'recSub' } }, []],
      [{ id: 'recSub' }, []],
    ]) {
      const result = run(file, payload, { nodes: { ...nodes, [upload]: [response] } })[0].json;
      assert.deepEqual(result.lost, lost);
      const logs = run(file, check, { nodes: { ...nodes, [payload]: [result] } });
      if (lost.length) assert.ok(logs[0].json.Meldung.includes(lost[0]));
      assert.doesNotMatch(JSON.stringify(logs), /VERTRAULICH/);
    }
  }
});

test('Rechnungsversand meldet nur den HTTP-Status aus der Stripe-Fehlerantwort', () => {
  const nodes = {
    'Invoice: prepare': [{ lead_id: 'recLead', offer_id: 'recOffer', email: 'VERTRAULICH' }],
    'Invoice: build records': [{ response: { data: { payment_ref: 'in_TEST' } } }],
    'Stripe: send invoice': [{ statusCode: 400, body: { error: { message: 'VERTRAULICH' } } }],
  };
  const { log } = run(payment, 'Invoice: after send', { nodes })[0].json;
  assert.match(log.Meldung, /HTTP 400/);
  assert.doesNotMatch(JSON.stringify(log), /VERTRAULICH/);
});

test('Planer übergibt Lead-ID, Empfänger und Testkennzeichnung an den Mailpfad', () => {
  assert.match(block(planner, 'Find paid leads'), /fields: \['E-Mail', 'Status'\]/);
  assert.match(block(planner, 'Find paid leads'), /OR\(\{Status\}='paid', \{Status\}='onboarding_pending'\)/);
  assert.match(block('mail-senden', 'Get lead'), /operation: 'get'[^]*\$\('Start'\).first\(\).json.lead_id/);
  const token = 'a'.repeat(32);
  const nodes = {
    'Find paid leads': [{ id: 'recLead', fields: { 'E-Mail': 'lead@example.test', Status: 'paid' } }],
    'Find submissions': [{ id: 'recSub', Token: token, Lead: ['recLead'], Status: 'offen', Testdaten: true }],
  };
  for (const hasPaymentMail of [false, true]) {
    nodes['Find payment mails'] = hasPaymentMail
      ? [{ id: 'recMail', Lead: ['recLead'], Empfänger: 'billing@example.test' }] : [];
    const plan = run(planner, 'Plan', { nodes })[0].json;
    assert.deepEqual(plan.lead_updates, [{ id: 'recLead', Status: 'onboarding_pending' }]);
    const [item] = run(planner, 'Mail payload', { nodes: { Plan: [plan] } });
    const req = item.json;
    assert.equal(req.lead_id, 'recLead');
    assert.equal(req.empfaenger, hasPaymentMail ? 'billing@example.test' : 'lead@example.test');
    assert.equal(req._test, true);
    assert.equal(req.zweck, 'post_sale_request');
    const render = changes => run('mail-senden', 'Render mail', { nodes: {
      Start: [req],
      'Get lead': [{ id: req.lead_id, Firma: 'Testfirma', Ansprechpartner: 'Testperson',
        Status: 'paid', Testdaten: true, ...changes }],
      'Find template': [{ id: 'recTpl', Betreff: '{{firma}}', Text: '{{ansprechpartner}} {{link}}' }],
      'Load config': [{ Schlüssel: 'mail_dienst', Wert: 'gmail' },
        { Schlüssel: 'absender_adresse', Wert: 'sender@example.test' }],
    } })[0].json;
    const sent = render({});
    assert.equal(sent._action, 'send');
    assert.equal(sent._subject, 'Testfirma');
    assert.equal(sent._body, 'Testperson ' + req.vars.link);
    assert.equal(render({ DNC: true })._response.error.code, 'lead_dnc');
    assert.equal(render({ Status: 'dnc' })._response.error.code, 'lead_dnc');
    assert.equal(render({ Testdaten: false })._response.error.code, 'test_mode');
  }
});

test('Überlappende Ablehnungen können beide denselben Upsert erreichen', async () => {
  // Beide Ausführungen lesen ihren Stand, bevor der erste Schreibvorgang bestätigt wird.
  const requests = [];
  let acknowledge;
  const pending = new Promise(resolve => { acknowledge = resolve; });
  async function execution(reason) {
    const store = {};
    const [item] = run(payment, 'Webhook: rejection payload', { store, input: { reason } });
    requests.push(item.json.Kurztext);
    await pending;
    run(payment, 'Webhook: remember logged rejection', { store, nodes: {
      'Webhook: rejection payload': [item.json],
    } });
    return store.stripe_rejection_logged;
  }
  const workers = Promise.all([execution('event_invalid'), execution('signature_invalid')]);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  acknowledge();
  assert.deepEqual(await workers, requests);
});
