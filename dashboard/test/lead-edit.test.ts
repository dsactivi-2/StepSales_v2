// Leads suchen, anlegen, bearbeiten, entsperren (#832). Alle Daten sind fiktiv.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { TABLES } from '../src/airtable.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import {
  companyKey, contactFormula, detectExclusions, dialablePhone, EXCLUSION_PATTERNS, LEAD_FIELDS, leadVersion, normPhone, parseLeadAction, POSTINGS_TABLE, runLeadAction, runLeadActionDirect, type LeadAction,
} from '../src/lead-edit.ts';
import { PriceLock } from '../src/price-lock.ts';
import { COMPANIES_TABLE, runReview } from '../src/review.ts';
import { makeEnv, makeKeys, mockAirtable, type Keys } from './helpers.ts';

await import('../public/i18n.js');
const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;
const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const schema = JSON.parse(read('../../airtable/schema.json')) as { tables: { id: string; fields: { name: string; type: string; choices?: string[] }[] }[] };

const NOW = new Date('2026-12-10T10:00:00.000Z');
const ORIGIN = 'https://dashboard.example.com';
const LEAD = 'recLEADA000000001';
const DNC_LEAD = 'recLEADD000000001';
const FIRM = 'recFIRMA000000001';
const DNC_FIRM = 'recFIRMD000000001';
const AD = 'recADXXX000000001';
const PHONE = '+49300000001';
const DNC_PHONE = '+49300000009';
const FIRM_DNC_PHONE = '+49300000008';
const ENV = { AIRTABLE_WRITE_TOKEN: 'schreib-token-kein-echter', AIRTABLE_BASE_ID: 'appTEST', AIRTABLE_API_URL: 'https://airtable.invalid' } as any;

type Fields = Record<string, any>;
type Rows = Record<string, Record<string, Fields>>;
const seed = (): Rows => ({
  [TABLES.leads]: {
    [LEAD]: {
      Firma: 'TEST Muster GmbH', Telefon: PHONE, 'E-Mail': 'alt@example.com', Ansprechpartner: 'TEST Person', Status: 'new', Wählbar: true, 'Firmen-Schlüssel': 'testmuster',
      'Firma (Datensatz)': [FIRM], Anzeige: [AD], 'Eligibility Status': 'eligible', 'Eligibility Gründe': 'review_approved: ad_age_unknown', 'Geprüft am': '2026-12-01T08:00:00.000Z',
      'Prüfung Entscheidung': 'freigegeben', 'Prüfung Gründe': 'ad_age_unknown', Rechtsgrundlage: 'uwg7_b2b_presumed_consent_job_ad',
    },
    [DNC_LEAD]: { Firma: 'TEST Sperre KG', Telefon: '030 0000009', Status: 'new', DNC: true, 'Firmen-Schlüssel': 'testsperre' },
  },
  [COMPANIES_TABLE]: {
    [FIRM]: { Name: 'TEST Muster GmbH', 'Firmen-Schlüssel': 'testmuster', Telefone: PHONE, Leads: [LEAD], Stellenanzeigen: [AD] },
    [DNC_FIRM]: { Name: 'TEST Firmensperre AG', 'Firmen-Schlüssel': 'testfirmensperre', Telefone: '0300000007\n+49 (0)30 0000008', DNC: true },
  },
  [POSTINGS_TABLE]: { [AD]: { Quelle: 'indeed', Titel: 'TEST Anzeige', URL: 'https://jobs.example.com/1', Ort: 'Teststadt', 'Veröffentlicht am': '2026-12-01', Online: true } },
  [TABLES.errors]: {},
});

/** Airtable-Ersatz, der die Formeln dieses Moduls wirklich rechnet. */
function world(change: (rows: Rows) => void = () => {}, options: { onLog?: (rows: Rows) => void; failLog?: boolean; timeout?: 'arrived' | 'lost'; timeoutTable?: string } = {}) {
  const rows = seed();
  change(rows);
  const calls: { kind: 'get' | 'list' | 'create' | 'patch'; table: string; fields: Fields; formula: string; url: string }[] = [];
  let next = 0;
  const holds = (formula: string, id: string, f: Fields): boolean => new Function('F', 'FIND', 'LOWER', 'TRIM', 'REGEX_REPLACE', 'RECORD_ID', 'OR', 'AND', 'SUBSTITUTE', 'REGEX_MATCH',
    `return ${formula.replace(/\{([^}]+)\}/g, "F('$1')").replace(/&''/g, '').replace(/=/g, '===')}`)(
    (name: string) => (name === 'Telefon normalisiert' ? String(f.Telefon ?? '').replace(/[^0-9+]/g, '') : name === 'E-Mail normalisiert' ? String(f['E-Mail'] ?? '').trim().toLowerCase() : f[name] ?? ''),
    (needle: string, text: string) => String(text).includes(needle), (s: string) => s.toLowerCase(), (s: string) => s.trim(),
    (s: string, re: string, to: string) => s.replace(new RegExp(re, 'g'), to), () => id, (...all: boolean[]) => all.some(Boolean), (...all: boolean[]) => all.every(Boolean),
    (s: string, from: string, to: string) => s.replaceAll(from, to), (s: string, re: string) => new RegExp(re).test(s));
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const [table, id] = new URL(url).pathname.split('/').slice(3);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const record = body.records?.[0];
    const kind = init.method === 'GET' ? 'get' : id === 'listRecords' ? 'list' : init.method === 'PATCH' ? 'patch' : 'create';
    calls.push({ kind, table, fields: record?.fields ?? {}, formula: body.filterByFormula ?? '', url });
    const all = rows[table];
    if (kind === 'get') return all[id] ? Response.json({ id, fields: structuredClone(all[id]) }) : new Response('{}', { status: 404 });
    if (kind === 'list') return Response.json({ records: Object.entries(all).filter(([rec, f]) => holds(body.filterByFormula ?? 'true', rec, f)).map(([rec, f]) => ({ id: rec, fields: structuredClone(f) })) });
    if (table === TABLES.errors && options.failLog) return new Response('{}', { status: 500 });
    const hit = options.timeout && table === (options.timeoutTable ?? TABLES.leads);
    if (hit && options.timeout === 'lost') throw new TypeError('timeout');
    const target = kind === 'patch' ? record.id : `recNEU${String(next += 1).padStart(11, '0')}`;
    all[target] = { ...all[target], ...record.fields };
    if (kind === 'create' && table === TABLES.errors) options.onLog?.(rows);
    if (hit) throw new TypeError('timeout');
    return Response.json({ records: [{ id: target, fields: all[target] }] });
  }) as typeof fetch;
  const run = (req: LeadAction) => runLeadActionDirect(req, ENV, 'denis@example.com', NOW, fetchImpl, async () => {});
  const seen = (id = LEAD): string => leadVersion(rows[TABLES.leads][id]);
  return {
    rows, calls, fetchImpl, run, seen,
    get lead() { return rows[TABLES.leads][LEAD]; },
    update: (values: Fields, id = LEAD) => run({ action: 'lead_update', id, seen: seen(id), values }),
    unlock: (id = LEAD) => run({ action: 'lead_unlock', id, seen: seen(id), reason: 'mistake' }),
    create: (values: Fields) => run({ action: 'lead_create', values }),
    writes: () => calls.filter((c) => c.kind === 'create' || c.kind === 'patch'),
    changes: () => calls.filter((c) => (c.kind === 'create' || c.kind === 'patch') && c.table !== TABLES.errors),
    logs: () => Object.values(rows[TABLES.errors]),
  };
}
const NEW = { Firma: 'TEST Neubau GmbH', Telefon: '+49300000055' };
const reject = (lead: Fields): void => { Object.assign(lead, { 'Prüfung Entscheidung': 'abgelehnt', 'Eligibility Status': 'blocked', 'Eligibility Gründe': 'review_rejected\nad_age_unknown', Wählbar: false }); };

test('Firmen-Schlüssel und Nummern werden genau wie in lead-core.js normalisiert', () => {
  const core = vm.runInNewContext(`${read('../../n8n/workflows/src/lib/lead-core.js')}\n;({ companyKey, normPhone, dialablePhone, detectExclusions, EXCLUSION_PATTERNS })`) as any;
  const blocklist = JSON.parse(read('../../n8n/workflows/config/sperrliste.json'));
  assert.deepEqual(EXCLUSION_PATTERNS.map(String), [...core.EXCLUSION_PATTERNS].map(String));
  for (const name of ['Muster Rechtsanwälte', 'Stadt Teststadt', 'TEST Zeitarbeit GmbH', 'I.K. Hofmann GmbH', 'Mercedes-Benz AG', 'TEST Muster GmbH', 'Notarzt Muster', '']) {
    assert.deepEqual(detectExclusions(name), [...core.detectExclusions(name, [], blocklist)], name);
  }
  for (const name of ['TEST Müller & Söhne GmbH & Co. KG', 'Muster UG (haftungsbeschränkt)', 'Straßenbau e. K.', 'Bau (Nord) AG', 'Muster Gruppe Deutschland', 'AB', '', 'Kanzlei PartG mbB', 'Muster\u200bBau e.V.']) {
    assert.equal(companyKey(name), core.companyKey(name), name);
  }
  for (const phone of ['030 0000001', '0049 30 0000001', '+49 (0)30 0000001', '+49 030 0000001', '+41 44 0000001', '0800 0000001', '0180 5000001', '110', '', '30 0000001', '+49 30/00 00-001']) {
    assert.equal(normPhone(phone), core.normPhone(phone), phone);
    assert.equal(dialablePhone(phone), core.dialablePhone(phone), phone);
  }
});

test('Eingabe: nur die feste Feldliste, Rückfrage Pflicht, jeder Wert geprüft', () => {
  const base = { action: 'lead_update', confirm: true, id: LEAD, seen: '0'.repeat(16) };
  for (const field of ['DNC', 'Wählbar', 'Status', 'Testdaten', 'Eligibility Status', 'Prüfung Entscheidung', 'Kampagne', 'Notizen Team', '__proto__']) {
    assert.equal(parseLeadAction({ ...base, values: JSON.parse(`{"${field}":"x"}`) }), 'unknown_field', field);
  }
  assert.equal(parseLeadAction({ ...base, confirm: undefined, values: { Rolle: 'x' } }), 'confirm_missing');
  assert.equal(parseLeadAction({ ...base, id: 'x', values: { Rolle: 'x' } }), 'bad_id');
  assert.equal(parseLeadAction({ ...base, seen: 'x', values: { Rolle: 'x' } }), 'bad_seen');
  assert.equal(parseLeadAction({ ...base, values: {} }), 'bad_request');
  assert.equal(parseLeadAction({ ...base, values: { Rolle: ' ' } }), 'bad_value');
  assert.equal(parseLeadAction({ ...base, values: { Rolle: true } }), 'bad_value');
  assert.equal(parseLeadAction({ ...base, values: { Telefon: '0180 5000001' } }), 'bad_phone');
  assert.equal(parseLeadAction({ ...base, values: { 'E-Mail': "a'b@example.com" } }), 'bad_email');
  assert.equal(parseLeadAction({ ...base, values: { Firma: 'GmbH' } }), 'bad_company');
  assert.equal(parseLeadAction({ ...base, action: 'lead_unlock', reason: 'weil' }), 'bad_reason');
  assert.equal(parseLeadAction({ action: 'lead_create', confirm: true, values: { Firma: 'TEST Neubau' } }), 'bad_phone');
  assert.deepEqual(parseLeadAction({ action: 'lead_create', confirm: true, values: { Firma: ' TEST  Neubau ', Telefon: '030 0000055', 'E-Mail': 'A@Example.com' } }),
    { action: 'lead_create', values: { Firma: 'TEST Neubau', Telefon: '+49300000055', 'E-Mail': 'a@example.com' } });
  const leads = schema.tables.find((t) => t.id === TABLES.leads)!;
  for (const field of LEAD_FIELDS) assert.ok(leads.fields.some((f) => f.name === field), field);
});

// ---- DNC: je Weg ein Test ----

const inboundDnc = (r: Rows): void => { r[TABLES.leads][DNC_LEAD] = { Firma: 'TEST Inbound GmbH', Telefon: DNC_PHONE, Status: 'dnc', DNC: true }; };
const dncPaths: [string, (w: ReturnType<typeof world>) => Promise<any>, ((rows: Rows) => void)?][] = [
  ['Entsperren: DNC am Lead', (w) => w.unlock(), (r) => { reject(r[TABLES.leads][LEAD]); r[TABLES.leads][LEAD].DNC = true; }],
  ['Entsperren: Status dnc', (w) => w.unlock(), (r) => { reject(r[TABLES.leads][LEAD]); r[TABLES.leads][LEAD].Status = 'dnc'; }],
  ['Entsperren: DNC an der Firma', (w) => w.unlock(), (r) => { reject(r[TABLES.leads][LEAD]); r[COMPANIES_TABLE][FIRM].DNC = true; }],
  ['Entsperren: dieselbe Nummer ist an einem anderen Lead gesperrt', (w) => w.unlock(), (r) => { reject(r[TABLES.leads][LEAD]); r[TABLES.leads][LEAD].Telefon = DNC_PHONE; }],
  ['Entsperren: ein anderer Lead derselben Firma ist gesperrt', (w) => w.unlock(), (r) => {
    reject(r[TABLES.leads][LEAD]);
    r[COMPANIES_TABLE][FIRM].Leads.push(DNC_LEAD);
  }],
  ['Nummer eines DNC-Leads ändern', (w) => w.update({ Telefon: '+49300000077' }, DNC_LEAD)],
  ['Nummer eines Leads mit Firmen-DNC ändern', (w) => w.update({ Telefon: '+49300000077' }), (r) => { r[COMPANIES_TABLE][FIRM].DNC = true; }],
  ['Nummer auf eine gesperrte Nummer ändern (andere Schreibweise)', (w) => w.update({ Telefon: DNC_PHONE })],
  ['Nummer auf die Nummer einer DNC-Firma ändern', (w) => w.update({ Telefon: FIRM_DNC_PHONE })],
  ['Gesperrte Nummer gegen eine freie tauschen', (w) => w.update({ Telefon: '+49300000077' }), (r) => { r[TABLES.leads][LEAD].Telefon = DNC_PHONE; }],
  ['Firma eines DNC-Leads wechseln', (w) => w.update({ Firma: 'TEST Muster GmbH' }, DNC_LEAD)],
  ['Firma verlassen, die DNC hat', (w) => w.update({ Firma: 'TEST Neubau GmbH' }), (r) => { r[COMPANIES_TABLE][FIRM].DNC = true; }],
  ['Zu einer DNC-Firma wechseln (andere Rechtsform)', (w) => w.update({ Firma: 'Test Firmensperre GmbH' })],
  ['Zur Firma eines DNC-Leads wechseln', (w) => w.update({ Firma: 'TEST Sperre' })],
  ['Neu anlegen mit der Nummer eines DNC-Leads', (w) => w.create({ ...NEW, Telefon: DNC_PHONE })],
  ['Neu anlegen mit einer gesperrten Nummer samt Zusatz', (w) => w.create({ ...NEW, Telefon: DNC_PHONE }), (r) => { r[TABLES.leads][DNC_LEAD].Telefon = '030 0000009 / 030 0000010'; }],
  ['Neu anlegen mit der Nummer einer DNC-Firma', (w) => w.create({ ...NEW, Telefon: FIRM_DNC_PHONE })],
  ['Neu anlegen mit dem Namen einer DNC-Firma', (w) => w.create({ ...NEW, Firma: 'Test Firmensperre' })],
  ['Neu anlegen mit dem Namen einer DNC-Firma ohne Schlüssel', (w) => w.create({ ...NEW, Firma: 'TEST Firmensperre AG' }), (r) => { delete r[COMPANIES_TABLE][DNC_FIRM]['Firmen-Schlüssel']; }],
  ['Neu anlegen mit der E-Mail eines DNC-Leads', (w) => w.create({ ...NEW, 'E-Mail': 'gesperrt@example.com' }), (r) => { r[TABLES.leads][DNC_LEAD]['E-Mail'] = ' Gesperrt@example.com'; }],
  // Inbound legt Leads ohne Schlüssel und ohne Firma an; der Name weicht in Rechtsform, Umlaut und Füllwort ab.
  ...['TEST Inbound AG', 'Test-Inbound Gruppe'].map((firma): (typeof dncPaths)[number] => [`Neu anlegen zu einem Inbound-DNC-Lead ohne Schlüssel (${firma})`, (w) => w.create({ ...NEW, Firma: firma }), inboundDnc]),
  ['Firma wechseln zu einem Inbound-DNC-Lead ohne Schlüssel', (w) => w.update({ Firma: 'TEST Inbound AG' }), inboundDnc],
  ['Neu anlegen zu einer DNC-Firma ohne Schlüssel, andere Schreibweise', (w) => w.create({ ...NEW, Firma: 'Test Straßenbau Müller KG' }), (r) => { r[COMPANIES_TABLE][DNC_FIRM] = { Name: 'TEST Strassenbau & Mueller (Nord) GmbH', DNC: true }; }],
];
for (const [name, act, change] of dncPaths) {
  test(`DNC bleibt: ${name}`, async () => {
    const w = world(change);
    const result = await act(w);
    assert.deepEqual([result.ok, result.status, result.code], [false, 409, 'lead_dnc']);
    assert.equal(w.writes().length, 0); // weder Lead noch Firma noch Protokoll
  });
}

test('DNC kommt nach dem Protokoll: nichts wird geändert, das Protokoll wird richtiggestellt', async () => {
  for (const act of [(w: any) => w.update({ Telefon: '+49300000077' }), (w: any) => w.unlock(), (w: any) => w.create(NEW)]) {
    let first = true;
    const w = world((r) => reject(r[TABLES.leads][LEAD]), {
      onLog: (r) => { if (!first) return; first = false; r[COMPANIES_TABLE][FIRM].DNC = true; r[TABLES.leads][DNC_LEAD].Telefon = NEW.Telefon; },
    });
    assert.equal((await act(w)).code, 'lead_dnc');
    assert.equal(w.changes().length, 0);
    assert.match(w.logs()[1].Kurztext, /nicht ausgeführt/);
  }
});

// ---- Bearbeiten ----

test('neue Nummer: Freigabe verfällt, Wählbar aus, zurück in die Prüfung mit allen Gründen, ein Schreibaufruf', async () => {
  const w = world();
  assert.deepEqual(await w.update({ Telefon: '+49300000077' }), { ok: true, changed: true, id: LEAD, eligibility: 'needs_review' });
  assert.equal(w.changes().length, 1);
  assert.deepEqual([w.lead.Telefon, w.lead.Wählbar, w.lead['Prüfung Entscheidung'], w.lead['Prüfung Gründe'], w.lead.Rechtsgrundlage], ['+49300000077', false, null, '', null]);
  assert.equal(w.lead['Eligibility Gründe'], 'ad_age_unknown\nchanged_by_hand');
  assert.equal(w.lead['Geprüft am'], NOW.toISOString());
});

test('neue Firma: unbekannte wird angelegt, bekannte verknüpft, Freigabe verfällt', async () => {
  const w = world();
  assert.equal((await w.update({ Firma: 'TEST Neubau GmbH' }) as any).eligibility, 'blocked'); // zur neuen Firma ist keine Anzeige bekannt
  const link = w.lead['Firma (Datensatz)'][0];
  assert.deepEqual([w.rows[COMPANIES_TABLE][link].Name, w.rows[COMPANIES_TABLE][link].Telefone, w.lead['Firmen-Schlüssel'], w.lead.Wählbar], ['TEST Neubau GmbH', PHONE, 'testneubau', false]);

  const known = world((r) => { r[COMPANIES_TABLE].recFIRMN000000001 = { Name: 'TEST Neubau GmbH', 'Firmen-Schlüssel': 'testneubau', Stellenanzeigen: [AD] }; });
  assert.equal((await known.update({ Firma: 'TEST Neubau AG' }) as any).eligibility, 'needs_review');
  assert.deepEqual(known.lead['Firma (Datensatz)'], ['recFIRMN000000001']);
  assert.equal(known.changes().length, 1);
});

test('andere Schreibweise der Firma, neue Ansprechperson: Freigabe und Wählbar bleiben', async () => {
  const w = world();
  assert.equal((await w.update({ Firma: 'TEST Muster GmbH & Co. KG', Ansprechpartner: 'TEST Andere' })).ok, true);
  assert.deepEqual(w.changes().map((c) => c.fields), [{ Firma: 'TEST Muster GmbH & Co. KG', Ansprechpartner: 'TEST Andere' }]);
  assert.deepEqual([w.lead.Wählbar, w.lead['Prüfung Entscheidung']], [true, 'freigegeben']);
});

test('eine Sperre und eine Ablehnung überleben eine neue Nummer; ohne Anzeige gilt no_posting', async () => {
  const w = world((r) => Object.assign(r[TABLES.leads][LEAD], { 'Eligibility Status': 'blocked', 'Eligibility Gründe': 'previously_objected' }));
  assert.equal((await w.update({ Telefon: '+49300000077' }) as any).eligibility, 'blocked');
  assert.equal(w.lead['Eligibility Gründe'], 'previously_objected\nchanged_by_hand');
  const rejected = world((r) => reject(r[TABLES.leads][LEAD]));
  await rejected.update({ Telefon: '+49300000077' });
  assert.deepEqual([rejected.lead['Prüfung Entscheidung'], rejected.lead['Eligibility Status']], ['abgelehnt', 'blocked']);
  const noAd = world((r) => { delete r[TABLES.leads][LEAD].Anzeige; delete r[COMPANIES_TABLE][FIRM].Stellenanzeigen; });
  await noAd.update({ Telefon: '+49300000077' });
  assert.deepEqual([noAd.lead['Eligibility Status'], noAd.lead['Eligibility Gründe']], ['blocked', 'ad_age_unknown\nno_posting\nchanged_by_hand']);
});

test('Bearbeiten: doppelte Nummer, E-Mail oder Firma und veralteter Stand werden abgelehnt', async () => {
  const other = 'recLEADB000000001';
  const add = (r: Rows): void => { r[TABLES.leads][other] = { Firma: 'TEST Andere GmbH', Telefon: '030 0000044', 'E-Mail': 'andere@example.com', Status: 'new', 'Firmen-Schlüssel': 'testandere' }; };
  for (const values of [{ Telefon: '+49300000044' }, { 'E-Mail': 'andere@example.com' }, { Firma: 'Test Andere' }]) {
    const w = world(add);
    assert.deepEqual(await w.update(values), { ok: false, status: 409, code: 'lead_duplicate', leads: [other] });
    assert.equal(w.writes().length, 0);
  }
  const w = world();
  const seen = w.seen();
  w.lead['Eligibility Gründe'] = 'excluded_public';
  assert.equal((await w.run({ action: 'lead_update', id: LEAD, seen, values: { Rolle: 'TEST Leitung' } }) as any).code, 'conflict');
  assert.equal(w.writes().length, 0);
  assert.deepEqual(await w.update({ Telefon: PHONE }), { ok: true, changed: false, id: LEAD, eligibility: '' });
});

test('Änderung zwischen Protokoll und Schreiben: 409, nichts geschrieben', async () => {
  const w = world(undefined, { onLog: (r) => { r[TABLES.leads][LEAD].Status = 'reached'; } });
  assert.equal((await w.update({ Rolle: 'TEST Leitung' }) as any).code, 'conflict');
  assert.equal(w.changes().length, 0);
});

test('neue Firma: ausgeschlossene bleibt gesperrt, die Anzeige der alten Firma zählt nicht und wird gelöst', async () => {
  const target = (fields: Fields) => (r: Rows): void => {
    Object.assign(r[TABLES.leads][LEAD], { 'Anzeigen-Titel': 'TEST Anzeige', 'Anzeigen-Datum': '2026-12-01' });
    r[COMPANIES_TABLE].recFIRMN000000001 = { 'Firmen-Schlüssel': 'testneubau', Name: 'TEST Neubau GmbH', Stellenanzeigen: [AD], ...fields };
  };
  const cases: [Fields, string, string][] = [
    [{ Ausschlüsse: ['zu_gross'] }, 'TEST Neubau', 'excluded_zu_gross'],
    [{ Name: 'TEST Rechtsanwälte', 'Firmen-Schlüssel': 'testrechtsanwaelte' }, 'TEST Rechtsanwälte', 'excluded_rechtsnah'],
    [{ Stellenanzeigen: [] }, 'TEST Neubau', 'no_posting'],
  ];
  for (const [fields, firma, reason] of cases) {
    const w = world(target(fields));
    assert.equal((await w.update({ Firma: firma }) as any).eligibility, 'blocked');
    assert.equal(w.lead['Eligibility Gründe'], `ad_age_unknown\n${reason}\nchanged_by_hand`);
    assert.deepEqual([w.lead.Anzeige, w.lead['Anzeigen-Titel'], w.lead['Anzeigen-Datum']], [[], '', null]);
    const review = await runReview({ id: LEAD, value: 'freigegeben', seen: { reasons: w.lead['Eligibility Gründe'].split('\n'), checkedAt: w.lead['Geprüft am'] } } as any, ENV, 'denis@example.com', NOW, w.fetchImpl, async () => {});
    assert.equal((review as any).code, 'review_blocked');
    assert.equal(w.lead.Wählbar, false);
  }
  const create = world((r) => { target({ Ausschlüsse: ['oeffentlich'] })(r); });
  assert.equal((await create.create(NEW) as any).eligibility, 'blocked');
  const timeout = world(target({}), { timeout: 'arrived' });
  assert.equal((await timeout.update({ Firma: 'TEST Neubau' })).ok, true);
});

test('laufender oder eben beendeter Anruf: Nummer, E-Mail und Firma bleiben, anderes geht', async () => {
  const ago = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();
  for (const fields of [{ 'Reserviert bis': ago(-5) }, { 'Reserviert bis': null, 'Letzter Versuch': ago(10) }]) {
    for (const values of [{ Telefon: '+49300000077' }, { 'E-Mail': 'neu@example.com' }, { Firma: 'TEST Neubau GmbH' }]) {
      const w = world((r) => Object.assign(r[TABLES.leads][LEAD], fields));
      assert.deepEqual([(await w.update(values) as any).code, w.writes().length], ['lead_in_call', 0]);
    }
    assert.equal((await world((r) => Object.assign(r[TABLES.leads][LEAD], fields)).update({ Rolle: 'TEST Leitung' })).ok, true);
  }
  assert.equal((await world((r) => Object.assign(r[TABLES.leads][LEAD], { 'Reserviert bis': ago(1), 'Letzter Versuch': ago(31) })).update({ Telefon: '+49300000077' })).ok, true);
  // Der Dispatcher reserviert zwischen Protokoll und Schreiben.
  const late = world(undefined, { onLog: (r) => { r[TABLES.leads][LEAD]['Reserviert bis'] = ago(-5); } });
  assert.equal((await late.update({ Telefon: '+49300000077' }) as any).code, 'lead_in_call');
  assert.equal(late.changes().length, 0);
});

// ---- Entsperren ----

test('Entsperren hebt no_posting und einen Ausschluss nicht auf, auch nicht nach einem Firmenwechsel', async () => {
  const w = world((r) => reject(r[TABLES.leads][LEAD]));
  assert.equal((await w.update({ Firma: 'TEST Neubau GmbH' }) as any).eligibility, 'blocked');
  // Ohne review_rejected: Darauf verlässt sich auch die Automation „Freigabe nach Ablehnung“.
  assert.equal(w.lead['Eligibility Gründe'], 'ad_age_unknown\nno_posting\nchanged_by_hand');
  assert.equal((await w.unlock() as any).code, 'lead_lock_fixed');
  for (const change of [
    (r: Rows) => { r[COMPANIES_TABLE][FIRM].Ausschlüsse = ['konzern_verbund']; },
    (r: Rows) => { delete r[TABLES.leads][LEAD].Anzeige; delete r[COMPANIES_TABLE][FIRM].Stellenanzeigen; },
  ]) {
    const fixed = world((r) => { reject(r[TABLES.leads][LEAD]); change(r); });
    assert.equal((await fixed.unlock() as any).code, 'lead_lock_fixed');
    assert.equal(fixed.writes().length, 0);
    const shown = await (await call(`/api/lead/edit?id=${LEAD}`, undefined, makeEnv().env, fixed.fetchImpl)).json() as any;
    assert.equal(shown.unlockable, false);
  }
});

test('Entsperren: nur eine Ablehnung, zurück in die Prüfung, nie wählbar', async () => {
  const w = world((r) => reject(r[TABLES.leads][LEAD]));
  assert.equal((await w.unlock() as any).eligibility, 'needs_review');
  assert.deepEqual([w.lead['Eligibility Status'], w.lead['Eligibility Gründe'], w.lead.Wählbar, w.lead['Prüfung Entscheidung']], ['needs_review', 'ad_age_unknown\nunlocked_by_hand', false, null]);
  assert.equal(JSON.parse(w.logs()[0].Meldung).grund_entsperren, 'mistake');
  for (const fields of [
    { 'Prüfung Entscheidung': 'freigegeben' }, { 'Prüfung Entscheidung': null, 'Eligibility Status': 'blocked', 'Eligibility Gründe': 'excluded_public' },
    { 'Prüfung Entscheidung': 'abgelehnt', 'Eligibility Status': 'blocked', 'Eligibility Gründe': 'previously_objected' },
  ]) {
    const fixed = world((r) => Object.assign(r[TABLES.leads][LEAD], fields));
    assert.equal((await fixed.unlock() as any).code, 'lead_lock_fixed');
    assert.equal(fixed.writes().length, 0);
  }
});

// ---- Anlegen ----

test('Anlegen: erst Protokoll, dann Firma, dann Lead; nicht wählbar, ohne Anzeige gesperrt', async () => {
  const w = world();
  const result = await w.create({ ...NEW, 'E-Mail': 'neu@example.com', Ansprechpartner: 'TEST Geheim' }) as any;
  assert.deepEqual([result.ok, result.eligibility], [true, 'blocked']);
  assert.deepEqual(w.writes().map((c) => c.table), [TABLES.errors, COMPANIES_TABLE, TABLES.leads, TABLES.errors]);
  const lead = w.rows[TABLES.leads][result.id];
  assert.deepEqual([lead.Wählbar, lead.Status, lead['Eligibility Gründe'], lead['Firmen-Schlüssel'], 'DNC' in lead], [false, 'new', 'no_posting\ncreated_by_hand', 'testneubau', false]);
  assert.equal(w.rows[COMPANIES_TABLE][lead['Firma (Datensatz)'][0]].Name, NEW.Firma);
  assert.equal(w.logs()[1]['Lead-ID'], result.id);
});

test('Anlegen: bekannte Firma mit Anzeige, noch ohne Lead: verknüpfen statt doppelt anlegen', async () => {
  const w = world((r) => { r[COMPANIES_TABLE].recFIRMN000000001 = { Name: 'TEST Neubau GmbH', 'Firmen-Schlüssel': 'testneubau', Stellenanzeigen: [AD] }; });
  const result = await w.create(NEW) as any;
  assert.equal(result.eligibility, 'needs_review');
  assert.deepEqual(w.rows[TABLES.leads][result.id]['Firma (Datensatz)'], ['recFIRMN000000001']);
  assert.equal(w.changes().filter((c) => c.table === COMPANIES_TABLE).length, 0);
});

test('Anlegen: doppelte Nummer, Firma und E-Mail werden erkannt, auch bei gesperrten Leads; Unklares wird nicht geraten', async () => {
  const blocked = (r: Rows): void => { r[TABLES.leads][LEAD]['Eligibility Status'] = 'blocked'; r[TABLES.leads][LEAD].Telefon = '0049 30 0000001'; };
  for (const values of [{ ...NEW, Telefon: PHONE }, { ...NEW, Firma: 'Test Muster AG' }, { ...NEW, 'E-Mail': 'alt@example.com' }]) {
    const w = world(blocked);
    assert.deepEqual(await w.create(values), { ok: false, status: 409, code: 'lead_duplicate', leads: [LEAD] });
    assert.equal(w.writes().length, 0);
  }
  const phoneElsewhere = world((r) => { r[COMPANIES_TABLE].recFIRMN000000001 = { Name: 'TEST Fremd GmbH', 'Firmen-Schlüssel': 'testfremd', Telefone: NEW.Telefon }; });
  assert.equal((await phoneElsewhere.create(NEW) as any).code, 'lead_company_unclear');
  const twice = world((r) => { for (const n of [1, 2]) r[COMPANIES_TABLE][`recFIRMN00000000${n}`] = { Name: 'TEST Neubau GmbH', 'Firmen-Schlüssel': 'testneubau' }; });
  assert.equal((await twice.create(NEW) as any).code, 'lead_company_unclear');
  assert.equal(phoneElsewhere.writes().length + twice.writes().length, 0);
});

test('Protokoll scheitert: nichts wird geschrieben', async () => {
  const w = world(undefined, { failLog: true });
  assert.equal((await w.create(NEW) as any).code, 'log_failed_not_changed');
  assert.equal(w.changes().length, 0);
});

test('Zeitüberschreitung beim Schreiben: angekommen zählt als Erfolg, sonst unklar; nie ein zweiter Versuch', async () => {
  for (const timeoutTable of [TABLES.leads, COMPANIES_TABLE]) {
    const ok = world(undefined, { timeout: 'arrived', timeoutTable });
    assert.equal((await ok.create(NEW)).ok, true, timeoutTable);
    const lost = world(undefined, { timeout: 'lost', timeoutTable });
    assert.equal((await lost.create(NEW) as any).code, 'change_unclear');
    assert.equal(lost.calls.filter((c) => c.kind === 'create' && c.table === timeoutTable).length, 1);
    assert.match(lost.logs().at(-1)!.Kurztext, /Ausführung unklar/);
  }
  assert.equal((await world(undefined, { timeout: 'arrived' }).update({ Telefon: '+49300000077' })).ok, true);
  assert.equal((await world(undefined, { timeout: 'lost' }).update({ Telefon: '+49300000077' }) as any).code, 'change_unclear');
});

test('Protokoll: nur Feldnamen bei Personendaten, Felder und Auswahlwerte stehen in schema.json, Wählbar nie an', async () => {
  const runs = [
    async (w: any) => w.create({ ...NEW, 'E-Mail': 'neu@example.com', Ansprechpartner: 'TEST Geheim', Rolle: 'TEST Leitung' }),
    async (w: any) => w.update({ Firma: 'TEST Neubau GmbH', Telefon: '+49300000055', 'E-Mail': 'neu@example.com', Ansprechpartner: 'TEST Geheim', Rolle: 'TEST Leitung' }),
    async (w: any) => w.unlock(),
  ];
  for (const act of runs) {
    const w = world((r) => reject(r[TABLES.leads][LEAD]));
    assert.equal((await act(w)).ok, true);
    const logged = JSON.stringify(w.logs());
    for (const secret of ['30000005', '30000000', 'example.com"', 'neu@', 'alt@', 'TEST Geheim', 'TEST Person', 'TEST Leitung', 'Neubau', 'testneubau', 'Muster']) {
      assert.ok(!logged.replaceAll('denis@example.com', '').includes(secret), secret);
    }
    for (const call of w.writes()) {
      assert.notEqual(call.fields.Wählbar, true);
      assert.ok(!('DNC' in call.fields));
      const known = schema.tables.find((t) => t.id === call.table)!.fields;
      for (const [name, value] of Object.entries(call.fields)) {
        const field = known.find((f) => f.name === name);
        assert.ok(field, `${call.table}: ${name}`);
        if (field.type === 'singleSelect' && value) assert.ok(field.choices?.includes(value), `${name}=${value}`);
      }
    }
    for (const call of w.calls) for (const [, name] of call.formula.matchAll(/\{([^}]+)\}/g)) assert.ok(schema.tables.find((t) => t.id === call.table)!.fields.some((f) => f.name === name), name);
    assert.ok(w.calls.length <= 15, String(w.calls.length));
    assert.ok(w.calls.every((c) => !/example|30000/.test(c.url)));
  }
});

// ---- Durable Object, Worker und Oberfläche ----

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const lockFor = (env: any) => {
  const names: string[] = [];
  const objects = new Map<string, PriceLock>();
  return {
    names,
    binding: {
      idFromName: (name: string) => { names.push(name); return name; },
      get: (id: unknown) => {
        if (!objects.has(String(id))) objects.set(String(id), new PriceLock(null, env));
        return { fetch: (input: string, init?: RequestInit) => objects.get(String(id))!.fetch(new Request(input, init)) };
      },
    },
  };
};

test('mehrfach geklicktes Anlegen: ein Datensatz, die anderen Klicks nennen ihn', { timeout: 60_000 }, async () => {
  const w = world();
  globalThis.fetch = w.fetchImpl;
  const lock = lockFor(ENV);
  const env = { ...ENV, PRICE_LOCK: lock.binding };
  const results = await Promise.all([1, 2].map(() => runLeadAction({ action: 'lead_create', values: NEW }, env, 'denis@example.com', NOW))) as any[];
  assert.deepEqual(results.map((r) => r.ok), [true, false]);
  assert.deepEqual([results[1].code, results[1].leads], ['lead_duplicate', [results[0].id]]);
  assert.equal(w.changes().filter((c) => c.table === TABLES.leads).length, 1);
  assert.equal(w.changes().filter((c) => c.table === COMPANIES_TABLE).length, 1);
  assert.deepEqual([...new Set(lock.names)], ['leads']); // eigene Instanz: Leads warten nicht auf Preise
});

let keys: Keys;
let token: string;
before(async () => { keys = await makeKeys(); token = await keys.sign(); });
beforeEach(() => resetStateForTests());
const call = async (path: string, body: unknown, env: any, fetchImpl: typeof fetch, headers: Record<string, string> = {}) => handle(new Request(`${ORIGIN}${path}`, {
  method: body === undefined ? 'GET' : 'POST', headers: { 'Cf-Access-Jwt-Assertion': token, ...(body === undefined ? {} : { origin: ORIGIN, 'content-type': 'application/json' }), ...headers },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}), env, { now: () => NOW, fetchImpl, sleep: async () => {}, keyResolver: keys.resolver });

test('Worker: ohne Schreib-Token 503, fremder Ursprung 403, unbekanntes Feld 400; nichts erreicht Airtable', async () => {
  const w = world();
  const { env } = makeEnv();
  const body = { action: 'lead_create', confirm: true, values: NEW };
  assert.equal((await call('/api/control', body, env, w.fetchImpl)).status, 503);
  assert.equal((await call('/api/control', body, { ...env, AIRTABLE_WRITE_TOKEN: 'x' }, w.fetchImpl)).status, 503); // Bindung PRICE_LOCK fehlt
  assert.equal((await call('/api/control', body, env, w.fetchImpl, { origin: 'https://fremd.example.com' })).status, 403);
  assert.equal((await call('/api/leads', { q: '030 0000001' }, env, w.fetchImpl, { origin: 'https://fremd.example.com' })).status, 403);
  assert.equal((await call('/api/control', { ...body, values: { ...NEW, Wählbar: 'true' } }, env, w.fetchImpl)).status, 400);
  assert.equal(w.calls.length, 0);
});

test('Herkunft und Bearbeitungsstand: Anzeige sichtbar, Kontaktdaten nur als „vorhanden“', async () => {
  const w = world((r) => { r[POSTINGS_TABLE][AD].URL = 'javascript:alert(1)'; });
  const { env } = makeEnv();
  const response = await call(`/api/lead/edit?id=${LEAD}`, undefined, env, w.fetchImpl);
  const text = await response.text();
  const body = JSON.parse(text);
  assert.deepEqual(body.has, { phone: true, mail: true, contact: true });
  assert.deepEqual([body.version, body.dnc, body.unlockable, body.originOf, body.originTotal], [w.seen(), false, false, 'lead', 1]);
  assert.deepEqual([body.origin[0].source, body.origin[0].title, body.origin[0].place, body.origin[0].url], ['indeed', 'TEST Anzeige', 'Teststadt', '']);
  for (const secret of [PHONE, '30000000', 'alt@example.com', 'TEST Person']) assert.ok(!text.includes(secret), secret);
  assert.equal(w.calls.length, 3);
  assert.equal((await call('/api/lead/edit?id=recNIXDA000000001', undefined, env, w.fetchImpl)).status, 404);

  const viaCompany = world((r) => { delete r[TABLES.leads][LEAD].Anzeige; r[COMPANIES_TABLE][FIRM].DNC = true; reject(r[TABLES.leads][LEAD]); });
  const other = await (await call(`/api/lead/edit?id=${LEAD}`, undefined, env, viaCompany.fetchImpl)).json() as any;
  assert.deepEqual([other.originOf, other.origin.length, other.dnc, other.unlockable], ['company', 1, true, false]);
});

test('Suche nach Nummer, E-Mail und Firma: Begriff weder in Adresse noch im Log, keine Kontaktdaten in den Treffern', async () => {
  assert.equal(contactFormula('+49 (0)30 0000001'), "FIND('300000001', {Telefon normalisiert})");
  assert.equal(contactFormula("O'x@Example.com"), "FIND('o\\'x@example.com', {E-Mail normalisiert})");
  assert.equal(contactFormula('Muster 24 GmbH'), null);
  assert.equal(contactFormula('0301'), null);
  const airtable = mockAirtable(NOW);
  const urls: string[] = [];
  const formulas: string[] = [];
  const ids = Object.values((await (await call('/api/leads', undefined, makeEnv().env, airtable.fetchImpl)).json() as any).items).map((l: any) => l.id);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    formulas.push(JSON.parse(String(init?.body)).filterByFormula);
    return Response.json({ records: [{ id: ids[0], fields: {} }] });
  }) as typeof fetch;
  const lines: string[] = [];
  const [oldLog, oldError] = [console.log, console.error];
  console.log = console.error = (...args: unknown[]) => { lines.push(args.join(' ')); };
  try {
    for (const q of ['030 0000001', 'suche@example.org']) {
      const text = await (await call('/api/leads', { q }, makeEnv().env, fetchImpl)).text();
      assert.deepEqual(JSON.parse(text).items.map((l: any) => l.id), [ids[0]]);
    }
    await call('/api/leads', { q: 'TEST' }, makeEnv().env, fetchImpl);
    await call('/api/control', { action: 'lead_create', confirm: true, values: { ...NEW, 'E-Mail': 'suche@example.org' } }, makeEnv().env, fetchImpl);
  } finally {
    [console.log, console.error] = [oldLog, oldError];
  }
  assert.equal(formulas.length, 2); // der Firmenname kommt aus dem Grundstand
  assert.ok(![...urls, ...lines].some((s) => /0000001|0000055|example\.org|Neubau/.test(s)), lines.join('\n'));
  // Mehr als eine Seite: Die Antwort sagt, dass sie unvollständig ist.
  const more = (async () => Response.json({ records: [{ id: ids[0], fields: {} }], offset: 'itrWEITER' })) as typeof fetch;
  assert.equal((await (await call('/api/leads', { q: '@example.org' }, makeEnv().env, more)).json() as any).incomplete, true);
  assert.equal((await call('/api/leads', { q: 5 }, makeEnv().env, fetchImpl)).status, 400);
});

test('Oberfläche: Texte, Elemente und Fehlercodes vollständig; kein HTML, kein Suchbegriff in der Adresse', () => {
  const js = read('../public/lead-edit.js');
  const html = read('../public/index.html');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(js));
  assert.ok(html.indexOf('/pages.js"') < html.indexOf('/lead-edit.js"') && html.indexOf('/lead-edit.js"') < html.indexOf('/app.js"'));
  for (const [, key] of js.matchAll(/'((?:leadedit|banner|elig)\.[a-zA-Z._]+)'/g)) for (const lang of ['de', 'en', 'bs']) assert.ok(key in I18N[lang], `${lang}:${key}`);
  for (const [, id] of js.matchAll(/'(lead-(?:new|edit|unlock|origin)-?[a-z-]*)'/g)) assert.ok(html.includes(`id="${id}`), id);
  for (const prefix of ['lead-new', 'lead-edit']) for (const name of ['company', 'phone', 'mail', 'contact', 'role']) assert.ok(html.includes(`id="${prefix}-${name}"`));
  for (const code of ['created_by_hand', 'changed_by_hand', 'unlocked_by_hand', 'no_posting', ...schema.tables.find((t) => t.id === COMPANIES_TABLE)!.fields.find((f) => f.name === 'Ausschlüsse')!.choices!.map((c) => `excluded_${c}`)]) assert.ok(`inreview.reason.${code}` in I18N.de);
  for (const code of ['lead_dnc', 'lead_duplicate', 'lead_company_unclear', 'lead_lock_fixed', 'lead_in_call', 'conflict', 'bad_company', 'bad_phone', 'bad_email', 'not_configured', 'log_failed_not_changed', 'change_unclear', 'other']) assert.ok(`leadedit.fail.${code}` in I18N.de, code);
  assert.match(read('../public/pages.js'), /if \(value && key !== 'q'\) params\.set\(key, value\);/);
});
