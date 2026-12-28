// Monatsspeicher der Auswertung (#838): nur Summen, keine Personendaten, Vergleich nach Datenlöschung,
// späte Zahlungen und Erstattungen berichtigen den Monat. Alle Daten sind fiktiv.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EVALUATION_MONTH_PREFIX, loadEvaluationMonths, parseEvaluationMonthSnapshot, syncEvaluationMonths,
} from '../src/evaluation-store.ts';
import { buildEvaluation, buildEvaluationMonthSnapshot } from '../src/pages.ts';
import type { EvaluationCall, EvaluationExtra, EvaluationMonthSnapshot, Offer, Payment, Raw, WatchStore } from '../src/types.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');

function memoryStore(): { store: WatchStore; data: Record<string, string>; puts: string[] } {
  const data: Record<string, string> = {};
  const puts: string[] = [];
  const store: WatchStore = {
    get: async (key) => data[key] ?? null,
    put: async (key, value) => { data[key] = value; puts.push(key); },
    delete: async (key) => { delete data[key]; },
    list: async ({ prefix } = {}) => ({
      keys: Object.keys(data).filter((key) => !prefix || key.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
  return { store, data, puts };
}

const rawOf = (offers: Offer[], payments: Payment[], over: Partial<Raw> = {}): Raw => ({
  fetchedAt: NOW.toISOString(), config: { timezone: 'Europe/Berlin' }, leads: [], calls: [], offers, payments,
  errors: [], campaigns: [], noOfferableChannel: false, truncated: [], ...over,
});
const offer = (id: string, call: string, over: Partial<Offer> = {}): Offer => ({
  id, status: 'paid', finalPrice: 0, validUntil: null, test: false, campaign: null, lead: null, call, hasPrice: true, ...over,
});
const payment = (id: string, over: Partial<Payment> = {}): Payment => ({
  id, status: 'paid', expected: 0, received: 0, test: false, offer: null, lead: null, hasExpected: true, hasReceived: true, paidAt: null, ...over,
});
const call = (id: string, over: Partial<EvaluationCall> = {}): EvaluationCall => ({
  id, start: '2026-10-10T09:00:00.000Z', agent: 'stepsales-gptlive', type: 'erstgespraech', test: false, campaign: 'recKAMPAGNE000001', ...over,
});
const extraOf = (calls: EvaluationCall[]): EvaluationExtra => ({ fetchedAt: NOW.toISOString(), calls, truncated: [] });

test('Monatsspeicher enthält nur Summen je Monat, Agent, Richtung und Kampagne – keine Personendaten', () => {
  const c = call('recCALLSECRET001', { id: 'recCALLSECRET001' });
  const raw = rawOf(
    [offer('recOFFERSECRET01', c.id)],
    [payment('recPAYSECRET0001', { offer: 'recOFFERSECRET01', received: 1000, paidAt: '2026-10-20T10:00:00.000Z' })],
    {
      leads: [{
        id: 'recLEADSECRET001', firma: 'TEST Firma', status: 'new', nextStep: '', callbackAt: null, dialable: false, dnc: false, hasPhone: true,
        eligibility: '', attempts: 0, lastAttempt: null, nextAttempt: null, reservedUntil: null, slot: null, note: 'TEST Person', test: false,
        campaign: null, eligibilityReasons: [], checkedAt: null, reviewDecision: '', phoneGroup: null, storedPhoneGroup: null, companies: [], companyKey: '',
      }],
    },
  );
  const snapshot = buildEvaluationMonthSnapshot(raw, extraOf([c]), '2026-10', NOW);
  assert.deepEqual(Object.keys(snapshot).sort(), ['groups', 'month', 'unassigned']);
  assert.deepEqual(Object.keys(snapshot.groups[0]).sort(), ['agent', 'calls', 'campaign', 'closed', 'direction', 'mismatch', 'paid', 'refunded']);
  assert.deepEqual(snapshot.groups[0].paid, { count: 1, amount: 1000, missing: 0 });
  const text = JSON.stringify(snapshot);
  assert.ok(!text.includes('recCALLSECRET001') && !text.includes('recOFFERSECRET01') && !text.includes('recPAYSECRET0001'));
  assert.ok(!text.includes('recLEADSECRET001') && !text.includes('+4930') && !text.includes('@') && !text.includes('TEST Person'));
  // Auch ein manipulierter Eintrag mit Zusatzfeldern wird nur auf die erlaubten Summenfelder reduziert.
  const parsed = parseEvaluationMonthSnapshot(JSON.stringify({
    month: '2026-10',
    phone: '+4930123456789',
    groups: [{ agent: 'a', direction: 'outbound', campaign: 'K', calls: 2, closed: 1, summary: 'TEST Gespräch', paid: { count: 1, amount: 5, missing: 0, email: 'x@example.com' } }],
    unassigned: { paid: { count: 1, amount: 2, missing: 0, lead: 'recLEAD' } },
    email: 'x@example.com',
  }), '2026-10');
  assert.ok(parsed);
  assert.deepEqual(parsed, {
    month: '2026-10',
    groups: [{
      agent: 'a', direction: 'outbound', campaign: 'K', calls: 2, closed: 1, paid: { count: 1, amount: 5, missing: 0 },
      refunded: { count: 0, amount: 0, missing: 0 }, mismatch: { count: 0, amount: 0, missing: 0 },
    }],
    unassigned: { paid: { count: 1, amount: 2, missing: 0 }, refunded: { count: 0, amount: 0, missing: 0 }, mismatch: { count: 0, amount: 0, missing: 0 } },
  });
  assert.ok(!JSON.stringify(parsed).includes('+4930') && !JSON.stringify(parsed).includes('@') && !JSON.stringify(parsed).includes('TEST Gespräch'));
});

test('Vergleich und Verlauf klappen aus dem Monatsspeicher, auch wenn die Live-Daten gelöscht sind', async () => {
  const memory = memoryStore();
  const sepCall = call('recCALLSEP000001', { start: '2026-09-10T09:00:00.000Z' });
  const octCall = call('recCALLOCT000001', { start: '2026-10-10T09:00:00.000Z' });
  const raw = rawOf(
    [offer('recOFFERSEP00001', sepCall.id), offer('recOFFEROCT00001', octCall.id)],
    [
      payment('recPAYSEP0000001', { offer: 'recOFFERSEP00001', received: 800, paidAt: '2026-09-20T10:00:00.000Z' }),
      payment('recPAYOCT0000001', { offer: 'recOFFEROCT00001', received: 1000, paidAt: '2026-10-20T10:00:00.000Z' }),
    ],
  );
  const extra = extraOf([sepCall, octCall]);
  await syncEvaluationMonths(memory.store, raw, extra, ['2026-09', '2026-10'], NOW);
  assert.ok(memory.data[`${EVALUATION_MONTH_PREFIX}2026-09`]);
  assert.ok(memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`]);

  // Live sind die Daten weg (keine Anrufe, keine Angebote, keine Zahlungen); der Speicher trägt den Vergleich.
  const stored = await loadEvaluationMonths(memory.store, ['2026-09', '2026-10', '2026-12', '2026-11', '2026-08', '2026-07']);
  const page = buildEvaluation(rawOf([], []), extraOf([]), '2026-10', NOW, stored);
  assert.deepEqual([page.current.calls, page.current.paid.count, page.current.paid.amount, page.current.refunded.count], [1, 1, 1000, 0]);
  assert.deepEqual([page.previous.calls, page.previous.paid.count, page.previous.paid.amount], [1, 1, 800]);
  assert.equal(page.agents.length, 1);
  assert.deepEqual([page.agents[0].agent, page.agents[0].calls, page.agents[0].paid.amount, page.agents[0].previous.paid.amount], ['stepsales-gptlive', 1, 1000, 800]);
  const oct = page.trend.find((entry) => entry.month === '2026-10')!;
  const sep = page.trend.find((entry) => entry.month === '2026-09')!;
  assert.deepEqual([oct.outbound.calls, oct.outbound.closed, sep.outbound.calls, sep.outbound.closed], [1, 1, 1, 1]);

  // Ein leerer Live-Lauf überschreibt den archivierten Monat nicht mit Nullen.
  const before = memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`];
  const updated = await syncEvaluationMonths(memory.store, rawOf([], []), extraOf([]), ['2026-10'], NOW);
  assert.deepEqual(updated, []);
  assert.equal(memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`], before);
});

test('Späte Zahlungen und Erstattungen berichtigen den gespeicherten Monat; die Quote folgt dem Anrufmonat', async () => {
  const memory = memoryStore();
  const c1 = call('recCALLOCT000001');
  const c2 = call('recCALLOCT000002');
  const o1 = offer('recOFFEROCT00001', c1.id);
  const o2 = offer('recOFFEROCT00002', c2.id);
  const initialRaw = rawOf([o1, o2], [payment('recPAYOCT0000001', { offer: o1.id, received: 1000, paidAt: '2026-10-20T10:00:00.000Z' })]);
  const extra = extraOf([c1, c2]);
  await syncEvaluationMonths(memory.store, initialRaw, extra, ['2026-10'], NOW);
  let saved = JSON.parse(memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`]) as EvaluationMonthSnapshot;
  assert.deepEqual([saved.groups[0].paid.count, saved.groups[0].paid.amount, saved.groups[0].refunded.count], [1, 1000, 0]);

  // Späte Zahlung für den zweiten Anruf und Erstattung der ersten Zahlung im selben Monat.
  const latePayment = payment('recPAYOCT0000002', { offer: o2.id, received: 500, paidAt: '2026-10-30T10:00:00.000Z' });
  const refund = payment('recPAYOCT0000003', { status: 'refunded', offer: o1.id, received: 200, paidAt: '2026-10-31T10:00:00.000Z' });
  const correctedRaw = rawOf([o1, o2], [payment('recPAYOCT0000001', { offer: o1.id, received: 1000, paidAt: '2026-10-20T10:00:00.000Z' }), latePayment, refund]);
  const updated = await syncEvaluationMonths(memory.store, correctedRaw, extra, ['2026-10'], NOW);
  assert.equal(updated.length, 1);
  saved = JSON.parse(memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`]) as EvaluationMonthSnapshot;
  const g = saved.groups[0];
  assert.deepEqual([g.calls, g.paid.count, g.paid.amount, g.refunded.count, g.refunded.amount, g.mismatch.count], [2, 2, 1500, 1, 200, 0]);
  const stored = await loadEvaluationMonths(memory.store, ['2026-10']);
  const page = buildEvaluation(correctedRaw, extra, '2026-10', NOW, stored);
  assert.deepEqual([page.current.paid.count, page.current.paid.amount, page.current.refunded.count, page.current.refunded.amount], [2, 1500, 1, 200]);

  // Einzahlung im Oktober für einen Anruf aus September: Quote im September wird berichtigt, Umsatz bleibt im Oktober.
  const sepCall = call('recCALLSEP000001', { start: '2026-09-10T09:00:00.000Z' });
  const sepOffer = offer('recOFFERSEP00001', sepCall.id);
  const sepRaw = rawOf([sepOffer], []);
  const sepExtra = extraOf([sepCall]);
  await syncEvaluationMonths(memory.store, sepRaw, sepExtra, ['2026-09'], NOW);
  saved = JSON.parse(memory.data[`${EVALUATION_MONTH_PREFIX}2026-09`]) as EvaluationMonthSnapshot;
  assert.deepEqual([saved.groups[0].calls, saved.groups[0].closed, saved.groups[0].paid.count], [1, 0, 0]);
  const lateForSep = rawOf([sepOffer], [payment('recPAYSEP0000001', { offer: sepOffer.id, received: 700, paidAt: '2026-10-05T10:00:00.000Z' })]);
  await syncEvaluationMonths(memory.store, lateForSep, sepExtra, ['2026-09'], NOW);
  saved = JSON.parse(memory.data[`${EVALUATION_MONTH_PREFIX}2026-09`]) as EvaluationMonthSnapshot;
  assert.deepEqual([saved.groups[0].closed, saved.groups[0].paid.count], [1, 0]);
  const sepPage = buildEvaluation(lateForSep, sepExtra, '2026-09', NOW, await loadEvaluationMonths(memory.store, ['2026-09']));
  assert.deepEqual([sepPage.current.calls, sepPage.current.closed, sepPage.current.quota, sepPage.current.paid.count], [1, 1, 1, 0]);
});

test('gekürzte oder unvollständige Live-Daten überschreiben keinen vollständigen gespeicherten Monat', async () => {
  const memory = memoryStore();
  const c = call('recCALLOCT000001');
  const o = offer('recOFFEROCT00001', c.id);
  const extra = extraOf([c]);
  const complete = rawOf([o], [payment('recPAYOCT0000001', { offer: o.id, received: 1000, paidAt: '2026-10-20T10:00:00.000Z' })]);
  await syncEvaluationMonths(memory.store, complete, extra, ['2026-10'], NOW);
  const before = memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`];
  const partialPayment = payment('recPAYOCT0000002', { offer: o.id, received: 100, paidAt: '2026-10-21T10:00:00.000Z' });
  const partialRaw = rawOf([o], [partialPayment]);
  // Gekürzte Anrufliste (extra.truncated) und gekürzte Grunddaten (Angebote/Zahlungen) werden nicht geschrieben.
  assert.deepEqual(await syncEvaluationMonths(memory.store, partialRaw, { ...extra, truncated: ['Anrufe (Auswertung)'] }, ['2026-10'], NOW), []);
  assert.deepEqual(await syncEvaluationMonths(memory.store, { ...partialRaw, truncated: ['Zahlungen'] }, extra, ['2026-10'], NOW), []);
  assert.deepEqual(await syncEvaluationMonths(memory.store, { ...partialRaw, truncated: ['Angebote'] }, extra, ['2026-10'], NOW), []);
  assert.equal(memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`], before);
});

test('Lesefehler im Monatsspeicher überschreibt kein Archiv; gekürzte Live-Daten zeigen den gespeicherten Monat', async () => {
  const memory = memoryStore();
  const c1 = call('recCALLOCT000001');
  const c2 = call('recCALLOCT000002');
  const o1 = offer('recOFFEROCT00001', c1.id);
  const o2 = offer('recOFFEROCT00002', c2.id);
  const fullExtra = extraOf([c1, c2]);
  const fullRaw = rawOf([o1, o2], [payment('recPAYOCT0000001', { offer: o1.id, received: 1000, paidAt: '2026-10-20T10:00:00.000Z' })]);
  await syncEvaluationMonths(memory.store, fullRaw, fullExtra, ['2026-10'], NOW);
  const before = memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`];

  // Lesefehler: sync schreibt nichts (kein put), der Archivwert bleibt unverändert.
  const putsBefore = memory.puts.length;
  const brokenStore: WatchStore = { ...memory.store, get: async () => { throw new Error('KV nicht erreichbar'); } };
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await syncEvaluationMonths(brokenStore, fullRaw, fullExtra, ['2026-10'], NOW), []);
    assert.equal(memory.puts.length, putsBefore);
    assert.equal(memory.data[`${EVALUATION_MONTH_PREFIX}2026-10`], before);
    await assert.rejects(() => loadEvaluationMonths(brokenStore, ['2026-10']));
  } finally {
    console.error = originalError;
  }

  // Gekürzte Live-Daten (nur noch ein Anruf): Anzeige nutzt den vollständigen gespeicherten Monat.
  const stored = await loadEvaluationMonths(memory.store, ['2026-10']);
  const truncatedExtra = { ...extraOf([c1]), truncated: ['Anrufe (Auswertung)'] };
  const livePartialRaw = rawOf([o1], [payment('recPAYOCT0000001', { offer: o1.id, received: 1000, paidAt: '2026-10-20T10:00:00.000Z' })]);
  const truncatedPage = buildEvaluation(livePartialRaw, truncatedExtra, '2026-10', NOW, stored);
  assert.deepEqual([truncatedPage.current.calls, truncatedPage.current.paid.count], [2, 1]);
  assert.equal(truncatedPage.agents[0].calls, 2);
  assert.ok(truncatedPage.truncated.includes('Anrufe (Auswertung)'));
});
