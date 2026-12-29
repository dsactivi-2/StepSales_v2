// Seite „Anrufzeiten und Leitungen“ (#846). Alle Daten sind fiktiv; die Köder-Werte dürfen nirgends auftauchen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';

import { DateTime, Settings } from 'luxon';

import { TABLES } from '../src/airtable.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { parseSettingsAction, SETTING_KEYS } from '../src/settings.ts';
import { makeEnv, makeKeys, type Keys } from './helpers.ts';

await import('../public/i18n.js');
const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;

const NOW = new Date('2026-12-10T10:00:00.000Z');
const ORIGIN = 'https://dashboard.example.com';
const VALUES: [string, string][] = [
  ['call_days', '1,2,3,4,5'], ['call_window_start', '09:00'], ['call_window_end', '17:00'], ['sperrtage', '2026-12-25'], ['max_parallel_calls', '1'], ['max_attempts', '12'],
];
const BAIT: [string, string][] = [
  'dial_enabled', 'test_mode', 'payment_enabled', 'max_parallel_hard_limit', 'timezone', 'retry_cycles', 'livekit_api_key', 'livekit_http_url', 'absender_adresse', 'anzeigenummer',
].map((key, i) => [key, key === 'max_parallel_hard_limit' ? '3' : `KOEDER-${i}`]);

let keys: Keys;
let token: string;
before(async () => {
  keys = await makeKeys();
  token = await keys.sign();
});
beforeEach(() => resetStateForTests());

interface Options {
  config?: [string, string][];
  failLog?: number;
  failLogFrom?: number;
  failPatch?: number;
  /** Netzfehler beim Schreiben: 'lost' kommt nicht an, 'arrived' kommt an. */
  timeout?: 'lost' | 'arrived';
  failReadFrom?: number;
  /** Der erste Aufruf wird nie fertig, wie nach einem Abbruch durch den Browser. */
  hangFirst?: boolean;
  /** Läuft direkt nach dem ersten Eintrag im Fehler-Log, zum Beispiel eine fremde Änderung. */
  afterLog?: (set: (key: string, value: string) => void) => void;
}

/** Airtable-Ersatz, der die Formel absichtlich ignoriert: Er liefert immer alle Zeilen, auch die Köder. */
function world(options: Options = {}) {
  const rows = (options.config ?? [...VALUES, ...BAIT]).map(([key, value], i) => ({ id: `recCFG${String(i).padStart(11, '0')}`, fields: { Schlüssel: key, Wert: value } as Record<string, unknown> }));
  const set = (key: string, value: string): void => { for (const row of rows) if (row.fields['Schlüssel'] === key) row.fields.Wert = value; };
  const calls: { kind: 'read' | 'log' | 'patch'; body: any; auth: string | null }[] = [];
  const count = (kind: string): number => calls.filter((call) => call.kind === kind).length;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    await new Promise((resolve) => { setTimeout(resolve, 5); }); // damit sich gleichzeitige Anfragen wirklich überschneiden
    const path = new URL(String(input)).pathname.split('/').slice(3).join('/');
    const body = JSON.parse(String(init?.body));
    const push = (kind: 'read' | 'log' | 'patch') => calls.push({ kind, body, auth: new Headers(init?.headers).get('authorization') });
    if (path === `${TABLES.config}/listRecords`) {
      push('read');
      if (options.hangFirst && calls.length === 1) return new Promise<Response>(() => {});
      return options.failReadFrom && count('read') >= options.failReadFrom ? new Response('{}', { status: 500 }) : Response.json({ records: structuredClone(rows) });
    }
    if (path === TABLES.errors) {
      push('log');
      if (options.failLog || (options.failLogFrom && count('log') >= options.failLogFrom)) return new Response('{}', { status: options.failLog ?? 500 });
      if (count('log') === 1) options.afterLog?.(set);
      return Response.json({ records: [{ id: 'recLOG' }] });
    }
    assert.equal(path, TABLES.config, 'nur Config und Fehler-Log');
    assert.equal(init?.method, 'PATCH');
    push('patch');
    if (options.timeout === 'lost') throw new Error('timeout');
    if (options.failPatch) return new Response('{}', { status: options.failPatch });
    for (const record of body.records) Object.assign(rows.find((row) => row.id === record.id)!.fields, record.fields);
    if (options.timeout === 'arrived') throw new Error('timeout');
    return Response.json({ records: body.records });
  }) as typeof fetch;
  const send = async (path: string, init: RequestInit = {}, envOver: Record<string, unknown> = {}) => {
    const { env } = makeEnv({ AIRTABLE_WRITE_TOKEN: 'write-token-kein-echter', ...envOver });
    const response = await handle(new Request(`${ORIGIN}${path}`, { ...init, headers: { 'Cf-Access-Jwt-Assertion': token, ...init.headers } }), env, {
      now: () => NOW, fetchImpl, keyResolver: keys.resolver, sleep: async () => {}, inflightWaitMs: options.hangFirst ? 20 : 2_000,
    });
    const text = await response.text();
    return { status: response.status, text, body: JSON.parse(text) };
  };
  const post = (body: unknown, headers: Record<string, string> = {}, envOver: Record<string, unknown> = {}) =>
    send('/api/control', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }, envOver);
  return {
    calls, post, get: (envOver?: Record<string, unknown>) => send('/api/settings', {}, envOver),
    value: (key: string) => rows.filter((row) => row.fields['Schlüssel'] === key).map((row) => row.fields.Wert),
    order: () => calls.map((call) => call.kind).join(' '),
    logs: () => calls.filter((call) => call.kind === 'log').map((call) => ({ short: call.body.records[0].fields.Kurztext as string, ...JSON.parse(call.body.records[0].fields.Meldung) })),
  };
}
const save = (values: Record<string, unknown>, seen: Record<string, unknown>) => ({ action: 'settings_save', values, seen, confirm: true });
const WINDOW_SEEN = { call_window_start: '09:00', call_window_end: '17:00' };

/** Fängt console ab, damit auch die Zeilen im Log des Workers geprüft werden. */
async function captured<T>(job: () => Promise<T>): Promise<{ result: T; output: string }> {
  const { log, error } = console;
  const lines: string[] = [];
  console.log = console.error = (...args: unknown[]) => { lines.push(args.join(' ')); };
  try {
    return { result: await job(), output: lines.join('\n') };
  } finally {
    Object.assign(console, { log, error });
  }
}

test('nur die feste Liste wird gelesen; Köder-Zeilen stehen weder in der Antwort noch im Log', async () => {
  const w = world();
  const { result, output } = await captured(() => w.get());
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.settings, VALUES.map(([key, value]) => ({ key, state: 'ok', value })));
  assert.equal(w.calls.length, 1); // eine Anfrage, ohne den Grundstand
  for (const [key, value] of BAIT) {
    if (value.startsWith('KOEDER')) assert.ok(!result.text.includes(value) && !output.includes(value), key);
    assert.ok(!result.text.includes(key) && !output.includes(key), key);
    assert.ok(!w.calls[0].body.filterByFormula.includes(key), key);
  }
  assert.equal(w.calls[0].auth, 'Bearer test-token-kein-echter'); // lesen mit dem Lese-Token
  assert.equal(result.body.writable, true);
  assert.equal((await w.get({ AIRTABLE_WRITE_TOKEN: '' })).body.writable, false);
  assert.equal(w.calls.length, 1, 'der zweite Abruf kommt aus dem Zwischenspeicher');
});

test('gesperrte und unbekannte Schlüssel lassen sich nicht ändern, auch nicht neben einem erlaubten', async () => {
  const w = world();
  const { output } = await captured(async () => {
    for (const [key] of [...BAIT, ['max_parallel_calls'], ['unbekannt'], ['__proto__']] as [string][]) {
      const alone = await w.post(JSON.parse(`{"action":"settings_save","confirm":true,"values":{"${key}":"true"},"seen":{"${key}":"x"}}`));
      assert.deepEqual([alone.status, alone.body.code], [400, 'bad_setting'], key);
      const beside = await w.post(JSON.parse(`{"action":"settings_save","confirm":true,"values":{"max_attempts":"3","${key}":"true"},"seen":{"max_attempts":"12"}}`));
      assert.equal(beside.status, 400, key);
    }
  });
  assert.ok(!output.includes('KOEDER'));
  assert.equal(w.calls.length, 0);
});

test('Rückfrage, Ursprung, JSON, Anmeldung und Schreib-Token sind Pflicht', async () => {
  const w = world();
  const body = save({ max_attempts: '3' }, { max_attempts: '12' });
  assert.equal((await w.post({ ...body, confirm: undefined })).body.code, 'confirm_missing');
  assert.equal((await w.post({ ...body, seen: undefined })).body.code, 'bad_seen');
  assert.equal((await w.post({ ...body, seen: {} })).body.code, 'bad_seen');
  assert.equal((await w.post(body, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await w.post(body, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await handle(new Request(`${ORIGIN}/api/settings`), makeEnv().env, { keyResolver: keys.resolver })).status, 403);
  const none = await w.post(body, {}, { AIRTABLE_WRITE_TOKEN: '' });
  assert.deepEqual([none.status, none.body.code], [503, 'not_configured']);
  assert.equal(w.calls.length, 0);
});

const REJECTED: [Record<string, unknown>, string][] = [
  [{ call_days: '1,2,3,4,5,6' }, 'weekend_blocked'], [{ call_days: '7' }, 'weekend_blocked'],
  ...['', '1;2', 'Mo', '1,,2', '0', '1,1', '1.0'].map((v): [Record<string, unknown>, string] => [{ call_days: v }, 'call_days_invalid']),
  ...['2027-02-30', '25.12.2026', '2026-12-25,morgen', '2026-1-1'].map((v): [Record<string, unknown>, string] => [{ sperrtage: v }, 'blocked_days_invalid']),
  ...['0', '13', '', '-1', '1.5', '03', 'viele'].map((v): [Record<string, unknown>, string] => [{ max_attempts: v }, 'attempts_invalid']),
  [{ max_attempts: 3 }, 'bad_value'],
  ...[['17:00', '09:00'], ['09:00', '09:00'], ['09:00', '09:16']].map(([a, b]): [Record<string, unknown>, string] => [{ call_window_start: a, call_window_end: b }, 'window_order_invalid']),
  ...[['9:00', '17:00'], ['09:00', '24:00'], ['', '17:00'], ['09:60', '17:00']].map(([a, b]): [Record<string, unknown>, string] => [{ call_window_start: a, call_window_end: b }, 'window_time_invalid']),
  [{ call_window_start: '07:59', call_window_end: '17:00' }, 'window_outside_schedule'], [{ call_window_start: '09:00', call_window_end: '18:01' }, 'window_outside_schedule'],
  // Ein halbes Fenster geht nie durch.
  [{ call_window_start: '10:00' }, 'bad_setting'], [{ call_window_end: '10:00' }, 'bad_setting'], [{}, 'bad_setting'],
];

test('ungültige Werte werden abgelehnt, ohne Airtable zu fragen, und haben in drei Sprachen einen Text', async () => {
  const w = world();
  for (const [values, code] of REJECTED) {
    const seen = Object.fromEntries(Object.keys(values).map((key) => [key, 'x']));
    const result = await w.post(save(values, seen));
    assert.deepEqual([result.status, result.body.code], [400, code], JSON.stringify(values));
    if (code !== 'bad_setting') for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang][`settings.fail.${code}`], `${lang}:${code}`);
  }
  assert.equal(w.calls.length, 0);
});

test('Oberfläche: jeder zusammengesetzte Schlüssel hat in drei Sprachen einen Text', () => {
  const pages = readFileSync(new URL('../public/pages.js', import.meta.url), 'utf8');
  const fails = /const SETTINGS_FAILS = \[([\s\S]*?)\];/.exec(pages)![1].match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1));
  assert.equal(fails.length, 15);
  const heads = ['call_days', 'call_window_start', 'sperrtage', 'max_parallel_calls', 'max_attempts'];
  const used = [...fails.map((c) => `fail.${c}`), ...SETTING_KEYS.map((k) => `label.${k}`), ...heads.flatMap((k) => [`title.${k}`, `note.${k}`]), 'missing', 'duplicate'];
  for (const key of used) for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang][`settings.${key}`], `${lang}:settings.${key}`);
});

/** Führt das „Gate“ aus dem Quelltext des Dispatchers mit diesen Werten aus. */
function gate(over: Record<string, string>, berlin: string): Record<string, unknown>[] {
  const source = readFileSync(new URL('../../n8n/workflows/src/dispatcher.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = source.indexOf('jsCode: `', source.indexOf("name: 'Gate'")) + 9;
  let end = start;
  while (source[end] !== '`') end += source[end] === '\\' ? 2 : 1;
  const code = new Function(`return \`${source.slice(start, end)}\`;`)() as string;
  const config = { ...Object.fromEntries(VALUES), dial_enabled: 'true', livekit_api_key: 'APITESTKEY0001', sperrtage: '', ...over };
  const items: Record<string, unknown[]> = { 'Load config': Object.entries(config).map(([k, v], i) => ({ json: { id: `r${i}`, Schlüssel: k, Wert: v } })), 'Find offerable channels': [] };
  const before = Settings.now;
  const at = DateTime.fromISO(berlin, { zone: 'Europe/Berlin' }).toMillis();
  Settings.now = () => at;
  try {
    return (new Function('$', 'DateTime', code)((name: string) => ({ all: () => items[name] }), DateTime) as { json: Record<string, unknown> }[]).map((item) => item.json);
  } finally {
    Settings.now = before;
  }
}

test('was die Seite annimmt, liest das Gate des Dispatchers genau so', () => {
  const accepted = (values: Record<string, string>) => {
    const parsed = parseSettingsAction(save(values, Object.fromEntries(Object.keys(values).map((key) => [key, '']))));
    assert.ok(typeof parsed !== 'string', String(parsed));
    return parsed.values as Record<string, string>;
  };
  // 2026-12-07 ist ein Montag.
  const days = accepted({ call_days: '3, 1' });
  assert.equal(days.call_days, '1,3');
  assert.deepEqual([7, 8, 9, 10, 11].map((d) => gate(days, `2026-12-${String(d).padStart(2, '0')}T10:00`).length), [1, 0, 1, 0, 0]);
  const blocked = accepted({ sperrtage: '2026-12-08\n2026-12-07; 2026-12-08' });
  assert.equal(blocked.sperrtage, '2026-12-07,2026-12-08');
  assert.deepEqual([7, 8, 9].map((d) => gate(blocked, `2026-12-0${d}T10:00`).length), [0, 0, 1]);
  assert.equal(gate(accepted({ sperrtage: '' }), '2026-12-07T10:00').length, 1);
  // Das kleinste erlaubte Fenster enthält immer einen Lauf im 2-Minuten-Takt (hier 09:02 Uhr und eine halbe Sekunde).
  const smallest = accepted({ call_window_start: '09:01', call_window_end: '09:18' });
  assert.equal(gate(smallest, '2026-12-07T09:02:00.500').length, 1);
  assert.equal(gate(smallest, '2026-12-07T09:04').length, 0);
  const widest = accepted({ call_window_start: '08:00', call_window_end: '18:00' });
  assert.deepEqual(['07:59', '08:00', '17:45', '17:46'].map((time) => gate(widest, `2026-12-07T${time}`).length), [0, 1, 1, 0]);
  for (const n of ['1', '12']) assert.equal(gate(accepted({ max_attempts: n }), '2026-12-07T10:00')[0].max_attempts, Number(n));
});

test('der Dispatcher liest jeden Schlüssel der Liste, retry_cycles nicht', () => {
  const source = readFileSync(new URL('../../n8n/workflows/src/dispatcher.ts', import.meta.url), 'utf8');
  for (const key of SETTING_KEYS) assert.ok(source.includes(`cfg.${key}`), key);
  assert.ok(!source.includes('retry_cycles'), 'retry_cycles wird jetzt gelesen: Liste in settings.ts prüfen');
});

test('erst protokollieren, dann ändern: alter und neuer Wert stehen im Fehler-Log', async () => {
  const w = world();
  await w.get();
  const { result, output } = await captured(() => w.post(save({ max_attempts: '6' }, { max_attempts: '12' })));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, action: 'settings_save', old: { max_attempts: '12' }, new: { max_attempts: '6' }, changed: true, logged: true });
  assert.equal(w.order(), 'read read log read patch');
  const [entry] = w.logs();
  assert.equal(entry.short, 'Voice Control: Config.max_attempts "12" → "6"');
  assert.deepEqual([entry.wer, entry.was, entry.alt, entry.neu], ['denis@example.com', 'Config.max_attempts', { max_attempts: '12' }, { max_attempts: '6' }]);
  assert.deepEqual(w.value('max_attempts'), ['6']);
  for (const [key, value] of BAIT) assert.deepEqual(w.value(key), [value]);
  assert.ok(!JSON.stringify([result.body, w.logs(), output]).includes('KOEDER'));
  assert.ok(w.calls.slice(1).every((call) => call.auth === 'Bearer write-token-kein-echter'));
  // Der Zwischenspeicher ist geleert: Die Seite zeigt den neuen Wert.
  assert.equal((await w.get()).body.settings.at(-1).value, '6');
  // Unverändert: kein Eintrag, kein Schreiben.
  const same = await w.post(save({ max_attempts: '6' }, { max_attempts: '6' }));
  assert.deepEqual([same.body.changed, w.logs().length], [false, 1]);
});

test('Fensterbeginn und -ende gehen immer zusammen in einem Aufruf, auch wenn sich nur eins ändert', async () => {
  const w = world();
  assert.equal((await w.post(save({ call_window_start: '10:00', call_window_end: '17:00' }, WINDOW_SEEN))).status, 200);
  const patches = w.calls.filter((call) => call.kind === 'patch');
  assert.equal(patches.length, 1);
  assert.deepEqual(patches[0].body.records.map((record: any) => record.fields), [{ Wert: '10:00' }, { Wert: '17:00' }]);
  // Scheitert das Schreiben, bleibt das alte Fenster ganz stehen.
  const broken = world({ failPatch: 500 });
  const result = await broken.post(save({ call_window_start: '15:00', call_window_end: '18:00' }, WINDOW_SEEN));
  assert.deepEqual([result.status, result.body.code], [502, 'airtable_error']);
  assert.deepEqual([...broken.value('call_window_start'), ...broken.value('call_window_end')], ['09:00', '17:00']);
  assert.match(broken.logs()[1].short, /nicht ausgeführt/);
});

test('zwei gleichzeitige Speicherungen mit demselben Stand: eine gilt, die andere bekommt conflict', async () => {
  const w = world();
  const results = await Promise.all([
    w.post(save({ call_window_start: '15:00', call_window_end: '18:00' }, WINDOW_SEEN)),
    w.post(save({ call_window_start: '08:00', call_window_end: '10:00' }, WINDOW_SEEN)),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const pair = [...w.value('call_window_start'), ...w.value('call_window_end')].join('-');
  assert.ok(['15:00-18:00', '08:00-10:00'].includes(pair), pair);
});

test('zwei gleichzeitige Änderungen der Leitungen: eine gilt, die andere bekommt conflict', async () => {
  const w = world();
  const results = await Promise.all([2, 3].map((value) => w.post({ action: 'max_parallel_calls', value, seen: '1', confirm: true })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(w.logs().length, 1);
});

test('eine nie fertige Speicherung hält die nächste nicht dauerhaft auf', async () => {
  const w = world({ hangFirst: true });
  void w.post(save({ max_attempts: '3' }, { max_attempts: '12' }));
  while (w.calls.length === 0) await new Promise((resolve) => { setTimeout(resolve, 1); });
  assert.equal((await w.post(save({ max_attempts: '6' }, { max_attempts: '12' }))).status, 200);
  assert.deepEqual(w.value('max_attempts'), ['6']);
});

test('veralteter Stand: 409 conflict vor dem Eintrag und zwischen Eintrag und Schreiben', async () => {
  const w = world();
  const stale = await w.post(save({ max_attempts: '6' }, { max_attempts: '5' }));
  assert.deepEqual([stale.status, stale.body.code, w.order()], [409, 'conflict', 'read']);
  const between = world({ afterLog: (set) => set('call_window_end', '12:00') });
  const result = await between.post(save({ call_window_start: '13:00', call_window_end: '16:00' }, WINDOW_SEEN));
  assert.deepEqual([result.status, result.body.code, between.order()], [409, 'conflict', 'read log read log']);
  assert.deepEqual([between.logs()[1].ausgefuehrt, between.logs()[1].grund], [false, 'conflict']);
  assert.deepEqual(between.value('call_window_end'), ['12:00']);
});

test('fehlende oder doppelte Zeilen werden gemeldet, nie angelegt', async () => {
  const w = world({ config: [['max_attempts', '12'], ['max_attempts', '3'], ['call_window_start', '09:00']] });
  const states = Object.fromEntries((await w.get()).body.settings.map((s: any) => [s.key, [s.state, s.value]]));
  assert.deepEqual(states.max_attempts, ['duplicate', '']);
  assert.deepEqual(states.call_window_end, ['missing', '']);
  const duplicate = await w.post(save({ max_attempts: '6' }, { max_attempts: '12' }));
  assert.deepEqual([duplicate.status, duplicate.body.code], [409, 'config_key_duplicate']);
  const missing = await w.post(save({ call_window_start: '10:00', call_window_end: '17:00' }, WINDOW_SEEN));
  assert.deepEqual([missing.status, missing.body.code], [409, 'config_key_missing']);
  assert.equal(w.calls.filter((call) => call.kind !== 'read').length, 0);
});

test('ohne Protokoll keine Änderung; Zeitüberschreitung beim Schreiben wird nachgelesen', async () => {
  const body = save({ max_attempts: '6' }, { max_attempts: '12' });
  const noLog = world({ failLog: 422 });
  assert.equal((await noLog.post(body)).body.code, 'log_failed_not_changed');
  assert.deepEqual(noLog.value('max_attempts'), ['12']);
  assert.equal((await world({ timeout: 'arrived' }).post(body)).body.changed, true);
  const lost = world({ timeout: 'lost' });
  assert.equal((await lost.post(body)).status, 502);
  assert.equal(lost.logs()[1].ausgefuehrt, false);
  const unclear = world({ timeout: 'lost', failReadFrom: 3 });
  assert.equal((await unclear.post(body)).body.code, 'change_unclear');
  assert.equal(unclear.logs()[1].ausgefuehrt, null);
  assert.equal((await world({ failPatch: 500, failLogFrom: 2 }).post(body)).body.code, 'not_changed_log_stale');
});

test('Leitungen laufen über den vorhandenen Schalter: Obergrenze, gesehener Stand, Seite danach frisch', async () => {
  const w = world();
  await w.get();
  const lines = (value: number, seen?: unknown) => w.post({ action: 'max_parallel_calls', value, confirm: true, ...(seen === undefined ? {} : { seen }) });
  const over = await lines(4, '1');
  assert.deepEqual([over.status, over.body], [422, { ok: false, code: 'over_hard_limit' }]);
  assert.deepEqual([(await lines(2, '3')).status, (await lines(2, 1)).body.code], [409, 'bad_seen']);
  assert.equal(w.calls.filter((call) => call.kind !== 'read').length, 0);
  assert.equal((await lines(2, '1')).status, 200);
  assert.equal((await w.get()).body.settings.find((s: any) => s.key === 'max_parallel_calls').value, '2');
  assert.equal((await lines(3)).status, 200, 'die Karte „Steuerung“ schickt weiter keinen gesehenen Stand');
});
