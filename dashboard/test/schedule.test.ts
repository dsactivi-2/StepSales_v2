// Termine und Follow-ups in Voice Control (#833). Alle Daten fiktiv.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TABLES } from '../src/airtable.ts';
import { buildSchedule } from '../src/pages.ts';
import { parseScheduleAction, runScheduleAction, withinCallWindow } from '../src/schedule.ts';
import type { Raw } from '../src/types.ts';
import '../public/i18n.js';

const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;

const NOW = new Date('2026-12-28T09:00:00.000Z'); // Montag, 10:00 in Berlin
const LEAD = 'recTESTLEAD000001';
const APPOINTMENT = 'recTESTAPPT000001';
const FOLLOWUP = 'recTESTFOLLOW0001';
const CONFIG = [
  { id: 'c1', fields: { Schlüssel: 'timezone', Wert: 'Europe/Berlin' } },
  { id: 'c2', fields: { Schlüssel: 'call_days', Wert: '1,2,3,4,5' } },
  { id: 'c3', fields: { Schlüssel: 'call_window_start', Wert: '09:00' } },
  { id: 'c4', fields: { Schlüssel: 'call_window_end', Wert: '17:00' } },
];

function world(over: { config?: Record<string, string>; lead?: Record<string, unknown>; appointment?: Record<string, unknown>; followup?: Record<string, unknown>; failCreate?: boolean; failPatch?: boolean } = {}) {
  const calls: { method: string; path: string; body: any }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.split('/').slice(3).join('/');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path, body });
    if (path === `${TABLES.config}/listRecords`) return Response.json({ records: [...CONFIG, ...Object.entries(over.config ?? {}).map(([key, value]) => ({ id: `x-${key}`, fields: { Schlüssel: key, Wert: value } }))] });
    if (path === `${TABLES.appointments}/listRecords`) return Response.json({ records: over.lead?.DNC ? [] : [] });
    if (path === `${TABLES.errors}`) return Response.json({ records: [{ id: 'recLOG' }] });
    if (path === TABLES.leads) return Response.json({});
    if (method === 'GET' && path === `${TABLES.leads}/${LEAD}`) return Response.json({ id: LEAD, fields: { Firma: 'TEST Firma', DNC: false, Status: 'new', Testdaten: true, ...over.lead } });
    if (method === 'GET' && path === `${TABLES.appointments}/${APPOINTMENT}`) return Response.json({ id: APPOINTMENT, fields: { 'Termin-ID': 'T-1', Start: NOW.toISOString(), 'Dauer Min': 30, Durchführung: 'agent', Status: 'scheduled', Lead: [LEAD], ...over.appointment } });
    if (method === 'GET' && path === `${TABLES.followups}/${FOLLOWUP}`) return Response.json({ id: FOLLOWUP, fields: { 'FU-ID': 'FU-1', Stufe: 'fu1', Status: 'planned', 'Geplant für': NOW.toISOString(), Lead: [LEAD], ...over.followup } });
    if (method === 'POST' && path === TABLES.appointments) {
      if (over.failCreate) return Response.json({}, { status: 500 });
      return Response.json({ records: [{ id: 'recNEWAPPT0000001', fields: body.records[0].fields }] });
    }
    if (method === 'PATCH' && (path === TABLES.appointments || path === TABLES.followups)) {
      if (over.failPatch) return Response.json({}, { status: 500 });
      return Response.json({ records: body.records });
    }
    if (path === TABLES.leads && method === 'POST') return Response.json({ records: [] });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  const env = { AIRTABLE_WRITE_TOKEN: 'w', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.test' };
  return { calls, run: (body: unknown) => { const parsed = parseScheduleAction(body); assert.ok(parsed && typeof parsed === 'object', String(parsed)); return runScheduleAction(parsed, env, 'denis@example.com', NOW, fetchImpl); } };
}

test('Termine: Eingaben werden geprüft', () => {
  assert.equal(parseScheduleAction({ action: 'appointment_create' }), 'confirm_missing');
  assert.equal(parseScheduleAction({ action: 'appointment_create', confirm: true, leadId: 'x', start: NOW.toISOString(), durationMin: 30, execution: 'agent' }), 'bad_id');
  assert.equal(parseScheduleAction({ action: 'appointment_create', confirm: true, leadId: LEAD, start: 'nein', durationMin: 30, execution: 'agent' }), 'bad_start');
  assert.equal(parseScheduleAction({ action: 'appointment_create', confirm: true, leadId: LEAD, start: '15', durationMin: 30, execution: 'agent' }), 'bad_start');
  assert.equal(parseScheduleAction({ action: 'appointment_create', confirm: true, leadId: LEAD, start: '2026-12-28T10:00', durationMin: 30, execution: 'agent' }), 'bad_start');
  assert.equal(parseScheduleAction({ action: 'appointment_create', confirm: true, leadId: LEAD, start: NOW.toISOString(), durationMin: 1, execution: 'agent' }), 'bad_duration');
  assert.equal(parseScheduleAction({ action: 'appointment_create', confirm: true, leadId: LEAD, start: NOW.toISOString(), durationMin: 30, execution: 'roboter' }), 'bad_execution');
  assert.equal(parseScheduleAction({ action: 'appointment_update', confirm: true, id: APPOINTMENT }), 'no_change');
  assert.equal(parseScheduleAction({ action: 'appointment_update', confirm: true, id: APPOINTMENT, status: 'quatsch' }), 'bad_status');
  assert.equal(parseScheduleAction({ action: 'followup_update', confirm: true, id: FOLLOWUP, scheduledAt: 'x' }), 'bad_start');
  assert.equal(parseScheduleAction({ action: 'followup_update', confirm: true, id: FOLLOWUP, status: 'gesendet' }), 'bad_status');
  assert.equal(parseScheduleAction({ action: 'delete_all', confirm: true }), 'bad_action');
});

test('Anrufzeiten: Anrufzeit Montag 10:00 Berlin erlaubt, davor/danach/Wochenende nicht', () => {
  const cfg = { timezone: 'Europe/Berlin', call_days: '1,2,3,4,5', call_window_start: '09:00', call_window_end: '17:00' };
  assert.equal(withinCallWindow('2026-12-28T09:00:00.000Z', 30, cfg), true); // 10:00 Berlin
  assert.equal(withinCallWindow('2026-12-28T07:59:00.000Z', 30, cfg), false); // 08:59 Berlin
  assert.equal(withinCallWindow('2026-12-28T15:45:00.000Z', 30, cfg), false); // 16:45 + 30 > 17:00
  assert.equal(withinCallWindow('2026-12-27T10:00:00.000Z', 30, cfg), false); // Sonntag
});

test('Termin anlegen: erst Protokoll, dann Entwurf mit Testdaten-Kennzeichen; außerhalb Anrufzeiten und DNC abgelehnt', async () => {
  const t = world();
  const result = await t.run({ action: 'appointment_create', confirm: true, leadId: LEAD, start: '2026-12-28T10:00:00.000Z', durationMin: 30, execution: 'mensch' });
  assert.deepEqual(result, { ok: true, changed: true, action: 'appointment_create', newId: 'recNEWAPPT0000001' });
  const paths = t.calls.map((call) => `${call.method} ${call.path}`);
  assert.ok(paths.indexOf(`POST ${TABLES.errors}`) < paths.indexOf(`POST ${TABLES.appointments}`), 'Protokoll vor Anlegen');
  const created = t.calls.find((call) => call.path === TABLES.appointments && call.method === 'POST')!.body.records[0].fields;
  assert.equal(created.Status, 'scheduled');
  assert.equal(created.Testdaten, true);
  assert.equal(created['Durchführung'], 'mensch');

  const outside = world();
  assert.deepEqual(await outside.run({ action: 'appointment_create', confirm: true, leadId: LEAD, start: '2027-01-03T09:00:00.000Z', durationMin: 30, execution: 'agent' }), { ok: false, status: 422, code: 'outside_call_hours' });
  assert.equal(outside.calls.some((call) => call.path === TABLES.appointments), false);

  const blocked = world({ lead: { DNC: true } });
  assert.deepEqual(await blocked.run({ action: 'appointment_create', confirm: true, leadId: LEAD, start: '2026-12-28T10:00:00.000Z', durationMin: 30, execution: 'agent' }), { ok: false, status: 409, code: 'lead_dnc' });
  assert.equal(blocked.calls.some((call) => call.path === TABLES.appointments || call.path === TABLES.errors), false);
});

test('Termin verschieben und abhaken: Protokoll nennt Person, Änderung per PATCH; außerhalb Anrufzeiten abgelehnt', async () => {
  const t = world();
  const moved = await t.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, start: '2026-12-28T11:00:00.000Z' });
  assert.deepEqual(moved, { ok: true, changed: true, action: 'appointment_update' });
  assert.ok(t.calls.some((call) => call.path === TABLES.errors && call.method === 'POST'));
  const patch = t.calls.find((call) => call.path === TABLES.appointments && call.method === 'PATCH')!.body.records[0];
  assert.deepEqual(patch, { id: APPOINTMENT, fields: { Start: '2026-12-28T11:00:00.000Z' } });
  assert.match(t.calls.find((call) => call.path === TABLES.errors && call.method === 'POST')!.body.records[0].fields.Meldung, /denis@example.com/);

  const outside = world();
  assert.deepEqual(await outside.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, start: '2026-12-29T03:00:00.000Z' }), { ok: false, status: 422, code: 'outside_call_hours' });
  assert.equal(outside.calls.some((call) => call.method === 'PATCH'), false);

  const done = await t.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, status: 'done' });
  assert.deepEqual(done, { ok: true, changed: true, action: 'appointment_update' });
  assert.equal(t.calls.at(-1)!.body.records[0].fields.Status, 'done');
});

test('Follow-up verschieben und als gesendet markieren: Protokoll und PATCH', async () => {
  const t = world();
  const result = await t.run({ action: 'followup_update', confirm: true, id: FOLLOWUP, scheduledAt: '2026-12-29T09:00:00.000Z', status: 'sent' });
  assert.deepEqual(result, { ok: true, changed: true, action: 'followup_update' });
  const patch = t.calls.find((call) => call.method === 'PATCH')!;
  assert.equal(patch.path, TABLES.followups);
  assert.equal(patch.body.records[0].fields['Geplant für'], '2026-12-29T09:00:00.000Z');
  assert.equal(patch.body.records[0].fields.Status, 'sent');
  assert.equal(patch.body.records[0].fields['Gesendet am'], NOW.toISOString());
  const logIndex = t.calls.findIndex((call) => call.path === TABLES.errors);
  const patchIndex = t.calls.findIndex((call) => call.method === 'PATCH');
  assert.ok(logIndex >= 0 && logIndex < patchIndex);
});

test('Termin ändern: Dauer über das Anruffenster hinaus und Verschieben eines DNC-Leads werden abgelehnt', async () => {
  const t = world({ appointment: { Start: '2026-12-28T15:30:00.000Z', 'Dauer Min': 30 } });
  assert.deepEqual(await t.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, durationMin: 60 }), { ok: false, status: 422, code: 'outside_call_hours' });
  assert.equal(t.calls.some((call) => call.method === 'PATCH'), false);
  const dnc = world({ lead: { DNC: true } });
  assert.deepEqual(await dnc.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, start: '2026-12-28T11:00:00.000Z' }), { ok: false, status: 409, code: 'lead_dnc' });
  assert.equal(dnc.calls.some((call) => call.method === 'PATCH'), false);
});

test('Fehler beim Schreiben werden protokolliert und als 502 gemeldet', async () => {
  const failingCreate = world({ failCreate: true });
  assert.deepEqual(await failingCreate.run({ action: 'appointment_create', confirm: true, leadId: LEAD, start: '2026-12-28T10:00:00.000Z', durationMin: 30, execution: 'agent' }), { ok: false, status: 502, code: 'airtable_error' });
  assert.equal(failingCreate.calls.filter((call) => call.path === TABLES.errors).length, 2);
  const failingPatch = world({ failPatch: true });
  assert.deepEqual(await failingPatch.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, status: 'done' }), { ok: false, status: 502, code: 'airtable_error' });
  assert.equal(failingPatch.calls.filter((call) => call.path === TABLES.errors).length, 2);
});

test('Seite Termine: Filter, Lead-Name und DNC-Kennzeichen; Termine und Follow-ups nach Zeit sortiert', () => {
  const raw = {
    fetchedAt: NOW.toISOString(), truncated: [], config: { timezone: 'Europe/Berlin' },
    leads: [{ id: LEAD, firma: 'TEST Firma', status: 'dnc', dnc: true, test: false }],
  } as unknown as Raw;
  const extra = {
    fetchedAt: NOW.toISOString(), truncated: [],
    appointments: [
      { id: 'b', key: 'T-2', start: '2026-12-28T11:00:00.000Z', durationMin: 30, execution: 'agent', status: 'scheduled', lead: LEAD, test: false },
      { id: 'a', key: 'T-1', start: '2026-12-28T09:00:00.000Z', durationMin: 15, execution: 'mensch', status: 'done', lead: LEAD, test: true },
    ],
    followups: [
      { id: 'f', key: 'FU-1', stage: 'fu1', status: 'planned', scheduledAt: '2026-12-28T10:00:00.000Z', sentAt: null, lead: LEAD, test: false },
    ],
  };
  const page = buildSchedule(raw, extra, NOW, 'all');
  assert.deepEqual(page.appointments.map((item) => item.id), ['a', 'b']);
  assert.equal(page.appointments[1].leadName, 'TEST Firma');
  assert.equal(page.appointments[1].leadDnc, true);
  assert.equal(buildSchedule(raw, extra, NOW, 'real').appointments.map((item) => item.id).join(), 'b');
  assert.equal(buildSchedule(raw, extra, NOW, 'test').appointments.map((item) => item.id).join(), 'a');
  assert.equal(page.followups[0].stage, 'fu1');
  assert.equal(page.leads[0].dnc, true);
});

// ---- #914: dieselben Regeln wie „Appointment: check slot“ in Agent-Tools, beim Anlegen und beim Verschieben ----
const RULES: { rule: string; start: string; code: string | null; durationMin?: number; config?: Record<string, string> }[] = [
  { rule: 'Vergangenheit', start: '2026-12-25T10:00:00.000Z', code: 'start_too_soon' },
  { rule: 'weniger als 30 Minuten in der Zukunft', start: '2026-12-28T09:29:00.000Z', code: 'start_too_soon' },
  { rule: 'genau 30 Minuten in der Zukunft', start: '2026-12-28T09:30:00.000Z', code: null },
  { rule: 'genau 60 Tage voraus', start: '2027-02-26T09:00:00.000Z', code: null },
  { rule: 'mehr als 60 Tage voraus', start: '2027-02-26T09:01:00.000Z', code: 'start_too_far' },
  { rule: 'Sperrtag', start: '2026-12-31T10:00:00.000Z', code: 'day_blocked', config: { sperrtage: '2026-12-30; 2026-12-31' } },
  { rule: 'Tag neben dem Sperrtag', start: '2026-12-29T10:00:00.000Z', code: null, config: { sperrtage: '2026-12-30; 2026-12-31' } },
  { rule: 'Samstag trotz call_days 6', start: '2027-01-02T10:00:00.000Z', code: 'outside_call_hours', config: { call_days: '1,2,3,4,5,6,7' } },
  { rule: 'Sonntag trotz call_days 7', start: '2027-01-03T10:00:00.000Z', code: 'outside_call_hours', config: { call_days: '1,2,3,4,5,6,7' } },
  { rule: 'kein Werktag in call_days', start: '2026-12-29T10:00:00.000Z', code: 'outside_call_hours', config: { call_days: '6,7' } },
  { rule: 'Start genau 15 Minuten vor Ende', start: '2026-12-28T15:45:00.000Z', durationMin: 10, code: null },
  { rule: 'Start weniger als 15 Minuten vor Ende', start: '2026-12-28T15:46:00.000Z', durationMin: 10, code: 'outside_call_hours' },
];
for (const { rule, start, code, durationMin = 15, config } of RULES) {
  test(`Terminregel wie bei der Agentin: ${rule}`, async () => {
    const actions = [
      { action: 'appointment_create', confirm: true, leadId: LEAD, start, durationMin, execution: 'agent' },
      { action: 'appointment_update', confirm: true, id: APPOINTMENT, start, durationMin },
    ];
    for (const body of actions) {
      const t = world({ config });
      const result = await t.run(body);
      if (code === null) assert.equal(result.ok, true, `${body.action}: ${JSON.stringify(result)}`);
      else {
        assert.deepEqual(result, { ok: false, status: 422, code }, body.action);
        assert.ok(!t.calls.some((call) => call.path === TABLES.errors || call.path === TABLES.appointments), 'nichts protokolliert oder geschrieben');
        for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang][`schedule.error.${code}`], `Fehlertext ${lang}: ${code}`);
      }
    }
  });
}

test('Abhaken und Dauer ändern bleiben bei einem vergangenen Termin möglich; die 30-Minuten-Regel gilt nur für einen neuen Start', async () => {
  const t = world({ appointment: { Start: '2026-12-28T08:30:00.000Z' } });
  assert.equal((await t.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, status: 'done' })).ok, true);
  assert.equal((await t.run({ action: 'appointment_update', confirm: true, id: APPOINTMENT, durationMin: 45 })).ok, true);
});
