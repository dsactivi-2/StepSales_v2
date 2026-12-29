// Alarmzentrale in Voice Control (#829): Wächter-Einträge und Tagesberichte auf /api/alerts, Aktionen über /api/control.
// Alle Daten sind fiktiv.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';

import { handle, resetStateForTests } from '../src/index.ts';
import { makeEnv, makeKeys, mockAirtable, type Keys } from './helpers.ts';

const START = new Date('2026-12-04T10:00:00.000Z');
const ORIGIN = 'https://dashboard.example.com';
const INCIDENT = {
  id: 'w-test-abc', name: 'n8n', problem: 'antwortet mit Fehler (502)', start: '2026-12-04T09:55:00.000Z', end: null,
  notifiedAt: '2026-12-04T10:00:00.000Z', resolvedAt: null, resolvedBy: null, assignee: null, note: '',
  history: [{ at: '2026-12-04T10:00:00.000Z', by: 'Wächter', action: 'notified' }], updatedAt: '2026-12-04T10:00:00.000Z',
};

let keys: Keys;
let token: string;
before(async () => {
  keys = await makeKeys();
  token = await keys.sign();
});
beforeEach(() => resetStateForTests());

function setup(storeMode: 'ok' | 'missing' | 'throwing' = 'ok') {
  const stored: Record<string, string> = {
    incidents: JSON.stringify([INCIDENT]),
    reports: JSON.stringify([{ date: '2026-12-04', generatedAt: START.toISOString(), started: 1, ended: 0, open: 1, text: 'Wächter-Bericht 2026-12-04: 1 begonnen, 0 beendet, 1 offen\n- 10:55–offen n8n: antwortet mit Fehler (502)' }]),
  };
  const kv = storeMode === 'throwing'
    ? { get: async () => { throw new Error('KV nicht erreichbar'); }, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) }
    : {
        get: async (key: string) => stored[key] ?? null,
        put: async (key: string, value: string) => { stored[key] = value; },
        delete: async (key: string) => { delete stored[key]; },
        list: async ({ prefix } = {}) => ({ keys: Object.keys(stored).filter((key) => !prefix || key.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
      };
  const airtable = mockAirtable(START);
  const { env } = makeEnv({ ...(storeMode === 'missing' ? {} : { WATCH_STATE: kv }) });
  let clock = START;
  const deps = { now: () => clock, fetchImpl: airtable.fetchImpl, sleep: async () => {}, keyResolver: keys.resolver };
  const get = (path: string) => handle(new Request(`${ORIGIN}${path}`, { headers: { 'Cf-Access-Jwt-Assertion': token } }), env, deps);
  const post = async (body: unknown) => {
    const response = await handle(new Request(`${ORIGIN}/api/control`, {
      method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': token, Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), env, deps);
    clock = new Date(clock.getTime() + 60_000);
    return response;
  };
  return { stored, kv, airtable, get, post };
}

test('Seite Fehler und Alerts liefert Wächter-Einträge und Tagesberichte mit', async () => {
  const t = setup();
  const response = await t.get('/api/alerts');
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.equal(body.page, 'alerts');
  assert.equal(body.watch.incidents[0].id, INCIDENT.id);
  assert.equal(body.watch.incidents[0].end, null);
  assert.equal(body.watch.reports[0].date, '2026-12-04');
  assert.match(body.watch.reports[0].text, /1 begonnen, 0 beendet, 1 offen/);
});

test('ohne KV-Bindung bleibt die Seite lesbar und zeigt keine Wächter-Einträge', async () => {
  const t = setup('missing');
  const body = (await (await t.get('/api/alerts')).json()) as any;
  assert.deepEqual(body.watch, { incidents: [], reports: [] });
});

test('nicht lesbarer KV-Speicher wird gemeldet statt als leer dargestellt', async () => {
  const t = setup('throwing');
  const response = await t.get('/api/alerts');
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.equal(body.page, 'alerts');
  assert.equal(body.watchError, 'watch_store');
  assert.equal(body.watch, undefined);
});

test('Oberfläche: Treffer aus Telegram wird sichtbar gescrollt und nur einmal; gespeicherte Aktion gilt als Erfolg', () => {
  const pages = readFileSync(new URL('../public/pages.js', import.meta.url), 'utf8');
  assert.ok(pages.indexOf("pageView(page).hidden = false;") < pages.indexOf('row.scrollIntoView({ block: \'center\' })'));
  assert.ok(pages.includes('if (view.focusedEntry !== entry)'));
  assert.ok(pages.includes("!location.hash.includes('entry=')"));
  assert.ok(pages.includes("incident.end === null && !incident.resolvedAt"));
  assert.ok(pages.includes("watch.storeFailed"));
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes("message.key === 'control.done' || message.key === 'control.doneNoLog' || message.key === 'control.unchanged'"));
  const send = app.slice(app.indexOf('async function sendWatchAction'), app.indexOf('const kv ='));
  assert.ok(send.indexOf('await load();') > 0 && send.indexOf('await load();') < send.indexOf('state.watchBusy = false;'));
});

test('Aktion über /api/control: erledigt, zuweist und Notiz mit Person im Protokoll', async () => {
  const t = setup();
  let response = await t.post({ action: 'watch_incident', id: INCIDENT.id, op: 'assign', value: 'adel@example.com', confirm: true });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, changed: true });
  response = await t.post({ action: 'watch_incident', id: INCIDENT.id, op: 'note', value: 'Neu gestartet.', confirm: true });
  assert.equal(response.status, 200);
  response = await t.post({ action: 'watch_incident', id: INCIDENT.id, op: 'resolve', confirm: true });
  assert.equal(response.status, 200);
  // Der Wächter-Eintrag selbst bleibt unberührt; Aktionen liegen in eigenen KV-Schlüsseln und werden beim Lesen gemischt.
  const [storedIncident] = JSON.parse(t.stored.incidents);
  assert.equal(storedIncident.assignee, null);
  const body = (await (await t.get('/api/alerts')).json()) as any;
  const [incident] = body.watch.incidents;
  assert.equal(incident.assignee, 'adel@example.com');
  assert.equal(incident.note, 'Neu gestartet.');
  assert.equal(incident.resolvedBy, 'denis@example.com');
  assert.deepEqual(incident.history.slice(-3).map((entry: any) => [entry.by, entry.action]), [
    ['denis@example.com', 'assigned'], ['denis@example.com', 'note'], ['denis@example.com', 'resolved'],
  ]);
});

test('Aktion braucht Bestätigung, gültige ID und den KV-Speicher', async () => {
  const t = setup();
  assert.equal((await t.post({ action: 'watch_incident', id: INCIDENT.id, op: 'resolve' })).status, 400);
  assert.equal((await t.post({ action: 'watch_incident', id: 'falsch', op: 'resolve', confirm: true })).status, 400);
  assert.equal((await t.post({ action: 'watch_incident', id: 'w-gibtsnicht-1', op: 'resolve', confirm: true })).status, 404);
  const noStore = setup('missing');
  assert.equal((await noStore.post({ action: 'watch_incident', id: INCIDENT.id, op: 'resolve', confirm: true })).status, 503);
});

test('jede Seite nennt die offenen wichtigen Fehler, ohne Airtable zusätzlich zu fragen (#895)', async () => {
  const t = setup();
  t.stored.open_incidents = JSON.stringify([INCIDENT.id]);
  const read = async (path: string) => ((await (await t.get(path)).json()) as any);
  const first = await read('/api/summary?scope=all');
  const open = first.errors.open;
  assert.ok(open.critical + open.error > 0);
  assert.deepEqual(first.alarms, { critical: open.critical, error: open.error, watch: 1, partial: false });
  // Der Filter Echtdaten/Testdaten blendet keine offenen Fehler aus.
  const calls = t.airtable.calls.length;
  assert.deepEqual((await read('/api/summary?scope=real')).alarms, first.alarms);
  assert.equal(t.airtable.calls.length, calls);
  for (const page of ['leads', 'settings', 'setup', 'calls', 'alerts']) assert.deepEqual((await read(`/api/${page}`)).alarms, first.alarms, page);
  await t.post({ action: 'watch_incident', id: INCIDENT.id, op: 'resolve', confirm: true });
  assert.equal((await read('/api/leads')).alarms.watch, 0);
  assert.equal((await read('/api/alerts')).alarms.watch, 0);
});

test('nach einem Schreiben fällt Airtable aus: der Hinweis bleibt mit dem letzten Stand, höchstens 10 Minuten (#895)', async () => {
  const t = setup();
  const read = async () => ((await (await t.get('/api/summary')).json()) as any);
  const { alarms } = await read();
  assert.ok(alarms.critical + alarms.error > 0);
  // Auch ein gescheitertes Schreiben verlangt danach frische Daten; jeder Aufruf stellt die Uhr eine Minute weiter.
  const write = () => t.post({ action: 'lead_unlock', id: 'recTESTLEAD000001', seen: '0123456789abcdef', reason: 'mistake', confirm: true });
  t.airtable.failWith = 503;
  await write();
  const stale = await read();
  assert.deepEqual([stale.source.ok, stale.source.stale], [false, true]);
  assert.deepEqual(stale.alarms, alarms);
  for (let minute = 1; minute < 10; minute += 1) await write();
  assert.equal((await read()).alarms, undefined);
});

test('nicht lesbarer Speicher: die Zahl des Wächters ist unbekannt und nicht 0 (#895)', async () => {
  const body = (await (await setup('throwing').get('/api/summary')).json()) as any;
  assert.equal(body.alarms.watch, null);
});
