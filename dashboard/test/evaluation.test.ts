// Seite „Auswertung“ (#834): bezahlte Abschlüsse, Zuordnung, Abschlussquote und offene Monate. Alle Daten fiktiv.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildEvaluation, buildEvaluationCallDetail, buildEvaluationDrill, parseEvaluationDrillQuery, parseEvaluationMonth } from '../src/pages.ts';
import { toOffer } from '../src/airtable.ts';
import type { EvaluationAppointment, EvaluationCall, EvaluationCallRecord, EvaluationExtra, Offer, Payment, Raw, TranscriptItem } from '../src/types.ts';

// Dienstag, 2026-12-15, 13:00 Uhr in Berlin (UTC+1).
const NOW = new Date('2026-12-15T12:00:00.000Z');

const baseRaw = (over: Partial<Raw> = {}): Raw => ({
  fetchedAt: NOW.toISOString(),
  config: { timezone: 'Europe/Berlin' },
  leads: [],
  calls: [],
  offers: [],
  payments: [],
  errors: [],
  campaigns: [],
  noOfferableChannel: false,
  truncated: [],
  ...over,
});

const offer = (id: string, call: string | null, over: Partial<Offer> = {}): Offer => ({
  id,
  status: 'paid',
  finalPrice: 0,
  validUntil: null,
  test: false,
  campaign: null,
  lead: null,
  call,
  hasPrice: true,
  ...over,
});

const payment = (id: string, over: Partial<Payment> = {}): Payment => ({
  id,
  status: 'paid',
  expected: 0,
  received: 0,
  test: false,
  offer: null,
  lead: null,
  hasExpected: true,
  hasReceived: true,
  paidAt: null,
  ...over,
});

let seq = 0;
const call = (over: Partial<EvaluationCall> = {}): EvaluationCall => ({
  id: `recCALL${String(++seq).padStart(10, '0')}`,
  start: '2026-10-10T09:00:00.000Z',
  agent: 'stepsales-gptlive',
  type: 'erstgespraech',
  test: false,
  campaign: null,
  outcome: 'offer_promised',
  durationSec: 120,
  objection: '',
  responseMedianMs: null,
  responseMaxMs: null,
  responseMeasurements: null,
  assistantMessages: null,
  overlaps: null,
  toolErrors: null,
  toolFailures: null,
  promptVersion: '2026-12-10.1+k1a2b3c4d',
  ...over,
});

/** Fester Datensatz: zwei ausgehende Agenten, eingehend, Erstattung, falscher Betrag, fehlende Zuordnung, Testdaten. */
function dataset(): { raw: Raw; extra: EvaluationExtra } {
  seq = 0;
  const cA1 = call({ start: '2026-10-05T09:00:00.000Z' });
  const cA2 = call({ start: '2026-10-06T09:00:00.000Z' });
  const cA3 = call({ start: '2026-10-07T09:00:00.000Z' });
  const cG1 = call({ agent: 'stepsales-gemini', start: '2026-10-07T10:00:00.000Z' });
  const cIn1 = call({ agent: 'stepsales-inbound', type: 'inbound', start: '2026-10-08T09:00:00.000Z' });
  const cTest = call({ start: '2026-10-09T09:00:00.000Z', test: true });
  const calls: EvaluationCall[] = [cA1, cA2, cA3, cG1, cIn1, cTest];
  // Je 30 Anrufe im Oktober für die beiden ausgehenden Agenten, 5 eingehende (auch mit leerem Agenten? nein, Agent gesetzt).
  for (let i = 0; i < 27; i += 1) calls.push(call({ start: `2026-10-${String(11 + (i % 15)).padStart(2, '0')}T09:00:00.000Z` }));
  for (let i = 0; i < 29; i += 1) calls.push(call({ agent: 'stepsales-gemini', start: `2026-10-${String(11 + (i % 15)).padStart(2, '0')}T10:00:00.000Z` }));
  for (let i = 0; i < 4; i += 1) calls.push(call({ agent: 'stepsales-inbound', type: 'inbound', start: `2026-10-${String(11 + i).padStart(2, '0')}T11:00:00.000Z` }));
  // September für den Vergleich: 10 Anrufe gptlive, 20 gemini, eine bezahlte Zahlung an gemini.
  const sepCalls: EvaluationCall[] = [];
  for (let i = 0; i < 10; i += 1) sepCalls.push(call({ start: `2026-09-${String(10 + i).padStart(2, '0')}T09:00:00.000Z` }));
  for (let i = 0; i < 20; i += 1) sepCalls.push(call({ agent: 'stepsales-gemini', start: `2026-09-${String(10 + i).padStart(2, '0')}T10:00:00.000Z` }));
  const sepCall = sepCalls[15];

  const offers: Offer[] = [
    offer('recOFFER000000001', cA1.id),
    offer('recOFFER000000002', cA2.id),
    offer('recOFFER000000003', cG1.id),
    offer('recOFFER000000004', cA3.id),
    offer('recOFFER000000005', cIn1.id),
    offer('recOFFER000000006', null),
    offer('recOFFER000000007', 'recUNBEKANNTER01'),
    offer('recOFFER000000008', cTest.id, { test: true }),
    offer('recOFFER000000009', sepCall.id),
  ];
  const payments: Payment[] = [
    // Zugeordnet, Zahlungsdatum Oktober.
    payment('recPAY00000000001', { offer: offers[0].id, received: 1000, paidAt: '2026-10-20T10:00:00.000Z' }),
    // Zugeordnet, aber erst im November bezahlt: zählt im November, für die Oktober-Quote nach Anrufmonat.
    payment('recPAY00000000002', { offer: offers[1].id, received: 1500, paidAt: '2026-11-05T10:00:00.000Z' }),
    payment('recPAY00000000003', { offer: offers[2].id, received: 800, paidAt: '2026-10-15T10:00:00.000Z' }),
    // Bezahlter Abschluss ohne Betrag in Airtable: zählt als 0 und wird als fehlend gemeldet.
    payment('recPAY00000000004', { offer: offers[3].id, received: 0, hasReceived: false, paidAt: '2026-10-18T10:00:00.000Z' }),
    payment('recPAY00000000005', { offer: offers[4].id, received: 1200, paidAt: '2026-10-22T10:00:00.000Z' }),
    // Ohne Zuordnung: kein Angebot, Angebot ohne Anruf, Anruf unbekannt.
    payment('recPAY00000000006', { offer: null, received: 500, paidAt: '2026-10-25T10:00:00.000Z' }),
    payment('recPAY00000000007', { offer: offers[5].id, received: 300, paidAt: '2026-10-26T10:00:00.000Z' }),
    payment('recPAY00000000008', { offer: offers[6].id, received: 700, paidAt: '2026-10-27T10:00:00.000Z' }),
    // Erstattung und falscher Betrag: getrennt, nicht gegengerechnet.
    payment('recPAY00000000009', { status: 'refunded', offer: offers[0].id, received: 200, paidAt: '2026-10-28T10:00:00.000Z' }),
    payment('recPAY00000000010', { status: 'amount_mismatch', offer: offers[2].id, received: 50, paidAt: '2026-10-29T10:00:00.000Z' }),
    // Ohne Zahlungsdatum: nicht in einem Monat, aber sichtbar in undated.
    payment('recPAY00000000011', { offer: offers[0].id, received: 400, paidAt: null }),
    // Testdaten bleiben draußen.
    payment('recPAY00000000012', { offer: offers[7].id, received: 9999, paidAt: '2026-10-21T10:00:00.000Z', test: true }),
    // September für den Vergleich.
    payment('recPAY00000000013', { offer: offers[8].id, received: 2000, paidAt: '2026-09-20T10:00:00.000Z' }),
  ];
  return {
    raw: baseRaw({ offers, payments }),
    extra: { fetchedAt: NOW.toISOString(), calls: [...calls, ...sepCalls], truncated: [] },
  };
}

test('Auswertung: feste Zahlen für Oktober, getrennte Erstattung, falscher Betrag, Unzugeordnete und Testdaten', () => {
  const { raw, extra } = dataset();
  const page = buildEvaluation(raw, extra, '2026-10', NOW);
  assert.equal(page.page, 'evaluation');
  assert.equal(page.month, '2026-10');
  assert.equal(page.previousMonth, '2026-09');
  assert.equal(page.today, '2026-12-15');
  assert.equal(page.scope, 'real');

  assert.deepEqual(page.current.paid, { count: 7, amount: 4500, missing: 1 });
  assert.deepEqual(page.current.assigned, { count: 4, amount: 3000, missing: 1 });
  assert.deepEqual(page.current.unassigned, { count: 3, amount: 1500, missing: 0 });
  assert.deepEqual(page.current.refunded, { count: 1, amount: 200, missing: 0 });
  assert.deepEqual(page.current.mismatch, { count: 1, amount: 50, missing: 0 });
  assert.equal(page.current.calls, 65);
  // Sechs bezahlte Abschlüsse mit Anruf im Oktober: fünf zugeordnete Zahlungen (eine davon mit Zahlungsdatum
  // im November) und eine ohne Zahlungsdatum.
  assert.equal(page.current.closed, 6);
  assert.equal(page.current.quota, 6 / 65);
  assert.equal(page.current.open, false);
  assert.deepEqual(page.undated, { paid: 1, refunded: 0, mismatch: 0 });

  assert.deepEqual(page.current.byDirection.outbound, {
    calls: 60, closed: 5, quota: 5 / 60, paid: { count: 3, amount: 1800, missing: 1 },
  });
  assert.deepEqual(page.current.byDirection.inbound, {
    calls: 5, closed: 1, quota: 1 / 5, paid: { count: 1, amount: 1200, missing: 0 },
  });

  // Vergleich zum Vormonat: September hat 30 Anrufe und eine bezahlte Zahlung (2.000 €).
  assert.equal(page.previous.calls, 30);
  assert.equal(page.previous.closed, 1);
  assert.deepEqual(page.previous.assigned, { count: 1, amount: 2000, missing: 0 });
  assert.deepEqual(page.previous.unassigned, { count: 0, amount: 0, missing: 0 });

  // Agenten getrennt nach Richtung, eingehend ohne Rangliste (nur ein Agent, 5 Anrufe).
  assert.deepEqual(page.canRank, { outbound: true, inbound: false });
  assert.deepEqual(page.agents.map((r) => [r.direction, r.agent, r.calls, r.closed, r.quota, r.paid.count, r.paid.amount, r.paid.missing, r.rank]), [
    ['outbound', 'stepsales-gptlive', 30, 4, 4 / 30, 2, 1000, 1, 1],
    ['outbound', 'stepsales-gemini', 30, 1, 1 / 30, 1, 800, 0, 2],
    ['inbound', 'stepsales-inbound', 5, 1, 1 / 5, 1, 1200, 0, null],
  ]);
  const gemini = page.agents.find((r) => r.agent === 'stepsales-gemini')!;
  assert.deepEqual(gemini.previous, { calls: 20, closed: 1, quota: 1 / 20, paid: { count: 1, amount: 2000, missing: 0 } });
  const gpt = page.agents.find((r) => r.agent === 'stepsales-gptlive')!;
  assert.deepEqual(gpt.previous, { calls: 10, closed: 0, quota: 0, paid: { count: 0, amount: 0, missing: 0 } });

  // Verlauf: neueste zuerst; Dezember und November sind am 15.12. noch offen, Oktober abgeschlossen.
  assert.deepEqual(page.trend.map((m) => [m.month, m.open]), [
    ['2026-12', true], ['2026-11', true], ['2026-10', false], ['2026-09', false], ['2026-08', false], ['2026-07', false],
  ]);
  assert.deepEqual(page.trend[2], {
    month: '2026-10', open: false,
    outbound: { calls: 60, closed: 5, quota: 5 / 60 },
    inbound: { calls: 5, closed: 1, quota: 1 / 5 },
  });
});

test('Auswertung: Quote zählt nach Anrufmonat, nicht nach Zahlungsmonat', () => {
  const { raw, extra } = dataset();
  const november = buildEvaluation(raw, extra, '2026-11', NOW);
  // Die im November bezahlte Zahlung (1.500 €) zählt im November, nicht im Oktober.
  assert.deepEqual(november.current.paid, { count: 1, amount: 1500, missing: 0 });
  assert.deepEqual(november.current.assigned, { count: 1, amount: 1500, missing: 0 });
  assert.equal(november.current.calls, 0);
  assert.equal(november.current.closed, 0); // der Anruf dazu liegt im Oktober
  assert.equal(november.current.open, true);
  const gpt = november.agents.find((r) => r.agent === 'stepsales-gptlive')!;
  assert.deepEqual([gpt.calls, gpt.closed, gpt.quota, gpt.paid.count, gpt.paid.amount], [0, 0, null, 1, 1500]);
  assert.equal(gpt.rank, null);
  assert.deepEqual(november.canRank, { outbound: false, inbound: false });
});

test('Auswertung: wenige Anrufe oder offener Monat ergeben keine Rangliste', () => {
  const { raw, extra } = dataset();
  const september = buildEvaluation(raw, extra, '2026-09', NOW);
  // September ist abgeschlossen, aber gptlive hat nur 10 und gemini 20 Anrufe: unter 30 je Agent.
  assert.equal(september.current.open, false);
  assert.deepEqual(september.canRank, { outbound: false, inbound: false });
  assert.deepEqual(september.agents.map((r) => [r.agent, r.rank]), [
    ['stepsales-gemini', null],
    ['stepsales-gptlive', null],
  ]);
  // Im offenen Dezember gibt es keine Rangliste, auch wenn genug Anrufe da wären.
  const december = buildEvaluation(raw, extra, '2026-12', NOW);
  assert.equal(december.current.open, true);
  assert.deepEqual(december.canRank, { outbound: false, inbound: false });
});

test('Auswertung: Monatsgrenzen gelten in der Zeitzone aus Config', () => {
  const cSep = call({ start: '2026-09-30T22:30:00.000Z' }); // 1.10. 00:30 in Berlin
  const cOct = call({ start: '2026-10-31T23:30:00.000Z' }); // 1.11. 00:30 in Berlin
  const offers = [offer('recOFFERZEIT00001', cSep.id), offer('recOFFERZEIT00002', cOct.id)];
  const payments = [
    payment('recPAYZEIT0000001', { offer: offers[0].id, received: 100, paidAt: '2026-09-30T22:30:00.000Z' }),
    payment('recPAYZEIT0000002', { offer: offers[1].id, received: 200, paidAt: '2026-10-31T23:30:00.000Z' }),
  ];
  const raw = baseRaw({ config: { timezone: 'Europe/Berlin' }, offers, payments });
  const extra: EvaluationExtra = { fetchedAt: NOW.toISOString(), calls: [cSep, cOct], truncated: [] };
  const october = buildEvaluation(raw, extra, '2026-10', NOW);
  assert.equal(october.current.calls, 1); // cSep liegt in Berlin im Oktober
  assert.deepEqual(october.current.paid, { count: 1, amount: 100, missing: 0 });
  assert.equal(october.current.closed, 1);
  const november = buildEvaluation(raw, extra, '2026-11', NOW);
  assert.equal(november.current.calls, 1); // cOct liegt in Berlin im November
  assert.deepEqual(november.current.paid, { count: 1, amount: 200, missing: 0 });
  assert.equal(november.current.closed, 1);
});

test('Auswertung: Testdaten bleiben draußen; eine Zahlung ohne echte Kette wird nie geraten', () => {
  const testCall = call({ start: '2026-09-10T09:00:00.000Z', test: true });
  const testOffer = offer('recTESTANGEBOT01', testCall.id, { test: true });
  const realOffer = offer('recREALANGEBOT01', testCall.id);
  const raw = baseRaw({
    offers: [testOffer, realOffer],
    payments: [
      // Testzahlung auf ein echtes Angebot: ganz draußen.
      payment('recPAYZEIT0000001', { offer: realOffer.id, received: 700, paidAt: '2026-09-20T09:00:00.000Z', test: true }),
      // Echte Zahlungen auf Test-Angebot bzw. auf einen Anruf mit Testdaten: nie zugeordnet, sichtbar daneben.
      payment('recPAYZEIT0000002', { offer: testOffer.id, received: 100, paidAt: '2026-09-21T09:00:00.000Z' }),
      payment('recPAYZEIT0000003', { offer: realOffer.id, received: 50, paidAt: '2026-09-22T09:00:00.000Z' }),
    ],
  });
  const extra: EvaluationExtra = { fetchedAt: NOW.toISOString(), calls: [testCall], truncated: [] };
  const page = buildEvaluation(raw, extra, '2026-09', NOW);
  assert.equal(page.current.calls, 0);
  assert.deepEqual(page.current.paid, { count: 2, amount: 150, missing: 0 });
  assert.deepEqual(page.current.assigned, { count: 0, amount: 0, missing: 0 });
  assert.deepEqual(page.current.unassigned, { count: 2, amount: 150, missing: 0 });
  assert.equal(page.current.closed, 0);
  assert.deepEqual(page.agents, []);
});

test('Auswertung: Monatseingabe wird streng geprüft; Angebot liest die Anruf-Verknüpfung', () => {
  assert.equal(parseEvaluationMonth(null, '2026-12'), '2026-12');
  assert.equal(parseEvaluationMonth('', '2026-12'), '2026-12');
  assert.equal(parseEvaluationMonth('2026-10', '2026-12'), '2026-10');
  for (const bad of ['2026-13', '2026-00', '2026-1', '2026-10-01', 'abc', "2026-10'", '2026-10 ']) {
    assert.equal(parseEvaluationMonth(bad, '2026-12'), bad === '2026-10 ' ? '2026-10' : null, bad);
  }
  const parsed = toOffer({
    id: 'recOFFER000000001',
    fields: { Status: 'paid', Endpreis: 1000, Testdaten: false, Anruf: ['recCALL000000001'] },
  });
  assert.equal(parsed.call, 'recCALL000000001');
  assert.equal(toOffer({ id: 'recOFFER000000002', fields: {} }).call, null);
});

// ---- Anrufdetails und Ursachen (#837) ----

const drillQuery = (metric: string, extra = '') => parseEvaluationDrillQuery(new URLSearchParams(`metric=${metric}${extra ? `&${extra}` : ''}`))
  ?? assert.fail(`ungültige Drill-Abfrage: ${metric}${extra}`);

test('Auswertung-Anrufliste: ein Klick auf eine Zahl zeigt genau die gezählten Anrufe und Zahlungen', () => {
  const { raw, extra } = dataset();
  const calls = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('calls', 'agent=stepsales-gptlive'), NOW);
  assert.equal(calls.rows.length, 30);
  assert.equal(calls.transactions, 30);
  assert.ok(calls.rows.every((r) => r.agent === 'stepsales-gptlive' && r.direction === 'outbound' && r.payments === 1));

  // Bezahlt im Oktober: 4 zugeordnete Zahlungen auf 4 Anrufe, 3 ohne Zuordnung.
  const paid = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('paid'), NOW);
  assert.deepEqual([paid.rows.length, paid.transactions, paid.withoutCall], [4, 4, 3]);
  assert.deepEqual(paid.rows.map((r) => [r.direction, r.payments, r.amount]), [
    ['inbound', 1, 1200], ['outbound', 1, 800], ['outbound', 1, 0], ['outbound', 1, 1000],
  ]);
  const paidAgent = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('paid', 'agent=stepsales-gptlive'), NOW);
  assert.deepEqual([paidAgent.rows.length, paidAgent.transactions, paidAgent.withoutCall], [2, 2, 0]);
  assert.ok(paidAgent.rows.every((r) => r.agent === 'stepsales-gptlive' && r.offers >= 1));

  // Abschlussquote nach Anrufmonat: 6 Zahlungen auf 5 Anrufe (cA1 trägt zwei Zahlungen: Oktober und ohne Datum).
  const closed = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('closed'), NOW);
  assert.deepEqual([closed.rows.length, closed.transactions, closed.withoutCall], [5, 6, 0]);
  assert.deepEqual(closed.rows.map((r) => r.payments).sort(), [1, 1, 1, 1, 2]);
  const closedGpt = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('closed', 'agent=stepsales-gptlive'), NOW);
  assert.deepEqual([closedGpt.rows.length, closedGpt.transactions], [3, 4]);

  const inbound = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('calls', 'direction=inbound'), NOW);
  assert.deepEqual([inbound.rows.length, inbound.transactions], [5, 5]);
  assert.ok(inbound.rows.every((r) => r.direction === 'inbound' && r.agent === 'stepsales-inbound'));

  // Erstattung und falscher Betrag zeigen ihre zugeordneten Anrufe; ohne Zuordnung gibt es keine Anrufe.
  const refunded = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('refunded'), NOW);
  assert.deepEqual([refunded.rows.length, refunded.transactions, refunded.rows[0].payments, refunded.rows[0].amount, refunded.withoutCall], [1, 1, 1, 200, 0]);
  const mismatch = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('mismatch'), NOW);
  assert.deepEqual([mismatch.rows.length, mismatch.transactions, mismatch.rows[0].direction, mismatch.rows[0].amount], [1, 1, 'outbound', 50]);
  const unassigned = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('unassigned'), NOW);
  assert.deepEqual([unassigned.rows, unassigned.transactions, unassigned.withoutCall], [[], 3, 3]);
  const unassignedAgent = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('unassigned', 'agent=stepsales-gptlive'), NOW);
  assert.deepEqual([unassignedAgent.transactions, unassignedAgent.withoutCall], [0, 0]);
  const none = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('calls', 'agent=unbekannt'), NOW);
  assert.deepEqual([none.rows, none.transactions, none.withoutCall], [[], 0, 0]);

  // Testdaten tauchen in keiner Liste auf.
  for (const metric of ['calls', 'paid', 'closed', 'refunded', 'mismatch']) {
    const page = buildEvaluationDrill(raw, extra, '2026-10', drillQuery(metric), NOW);
    assert.ok(page.rows.every((r) => r.id !== 'recTESTCALL'), metric);
  }
});

test('Auswertung-Anrufliste: Eingaben werden streng geprüft; fehlende Werte bleiben null', () => {
  for (const bad of ['', 'zahlen', 'sql', 'revenue']) assert.equal(parseEvaluationDrillQuery(new URLSearchParams(`metric=${bad}`)), null, bad);
  assert.equal(parseEvaluationDrillQuery(new URLSearchParams('metric=calls&direction=seitwaerts')), null);
  assert.deepEqual(parseEvaluationDrillQuery(new URLSearchParams('metric=calls&agent=%20gptlive%20')), { metric: 'calls', direction: null, agent: 'gptlive' });
  const { raw, extra } = dataset();
  const page = buildEvaluationDrill(raw, extra, '2026-10', drillQuery('calls', 'agent=stepsales-gptlive'), NOW);
  assert.equal(page.rows[0].responseMedianMs, null);
  assert.equal(page.rows[0].toolErrors, null);
  assert.equal(page.rows[0].objection, '');
});

test('Anrufdetail: Zusammenfassung, Transkript, Langfuse-Link, Angebote, Termine und fehlende Messwerte als null', () => {
  const base = call({
    id: 'recCALLDETAIL0001', agent: 'stepsales-gptlive', type: 'erstgespraech', outcome: 'closed', durationSec: 95, objection: 'price',
    responseMedianMs: 1200, responseMaxMs: 1700, responseMeasurements: 3, assistantMessages: 5, overlaps: 1, toolErrors: 0, toolFailures: null, promptVersion: 'v1',
  });
  const record: EvaluationCallRecord = {
    ...base, callId: 'call-TEST-1', summary: 'TEST Zusammenfassung', langfuseUrl: 'https://cloud.langfuse.com/trace/abc',
  };
  const appointment: EvaluationAppointment = { id: 'recAPPT000000001', start: '2026-10-10T10:00:00.000Z', status: 'scheduled', execution: 'agent', test: false, call: base.id };
  const offer = (id: string, callId: string | null, over: Partial<Offer> = {}): Offer => ({
    id, status: 'sent', finalPrice: 790, validUntil: '2026-10-20', test: false, campaign: null, lead: null, call: callId, hasPrice: true, ...over,
  });
  const raw = baseRaw({ offers: [offer('recOFFERDETAIL01', base.id), offer('recOFFERDETAIL02', base.id, { test: true }), offer('recOFFERDETAIL03', 'recOTHER00000001')] });
  const extra: EvaluationExtra = { fetchedAt: NOW.toISOString(), calls: [base], truncated: [] };
  const items: TranscriptItem[] = [{ role: 'agent', text: 'TEST Hallo', at: '2026-10-10T09:00:02.000Z' }];
  const page = buildEvaluationCallDetail(raw, extra, { call: record, appointments: [appointment], truncated: [] }, { state: 'ok', items, itemCount: 1 }, NOW);
  assert.equal(page.page, 'evaluationcall');
  assert.deepEqual([page.call.id, page.call.agent, page.call.direction, page.call.summary, page.call.langfuseUrl, page.call.promptVersion], [
    base.id, 'stepsales-gptlive', 'outbound', 'TEST Zusammenfassung', 'https://cloud.langfuse.com/trace/abc', 'v1',
  ]);
  assert.deepEqual(page.call.transcript, { state: 'ok', items, itemCount: 1 });
  assert.deepEqual(page.call.offers, [{ id: 'recOFFERDETAIL01', status: 'sent', finalPrice: 790, validUntil: '2026-10-20' }]);
  assert.deepEqual(page.call.appointments, [{ id: 'recAPPT000000001', start: '2026-10-10T10:00:00.000Z', status: 'scheduled', execution: 'agent' }]);
  assert.equal(page.call.toolErrors, 0); // 0 ist ein Wert
  assert.equal(page.call.toolFailures, null); // fehlt, nie 0
  assert.equal(page.call.responseMeasurements, 3);

  // Leere Zusammenfassung und unsichere Links werden nicht erfunden.
  const missing = buildEvaluationCallDetail(raw, extra, {
    call: { ...record, summary: '   ', langfuseUrl: 'javascript:alert(1)' }, appointments: [], truncated: [],
  }, { state: 'missing', items: [], itemCount: 0 }, NOW);
  assert.equal(missing.call.summary, null);
  assert.equal(missing.call.langfuseUrl, null);
  assert.equal(missing.call.transcript.state, 'missing');
});
