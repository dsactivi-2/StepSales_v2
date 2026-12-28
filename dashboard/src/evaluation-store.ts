// Monatsspeicher der Auswertung (#838): im KV `WATCH_STATE` liegen je Monat nur Summen je Agent, Richtung und
// Kampagne. Keine Personendaten, keine Anruf-, Lead- oder Zahlungskennungen. Beim Lesen werden nur die erlaubten
// Felder übernommen; fremde Felder aus einem alten oder manipulierten Eintrag gelangen nie in die Antwort.
// Berichtigung: Hat ein Monat live Aktivität, wird sein gespeicherter Stand überschrieben (späte Zahlungen und
// Erstattungen). Ist live nichts mehr da (Daten gelöscht), bleibt der gespeicherte Stand als Archiv erhalten.

import { buildEvaluationMonthSnapshots, evaluationSnapshotHasActivity } from './pages.ts';
import type { EvaluationExtra, EvaluationMonthGroup, EvaluationMonthSnapshot, EvaluationMoney, Raw, WatchStore } from './types.ts';

export const EVALUATION_MONTH_PREFIX = 'evaluation_month:';

const numberOrZero = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const moneyOf = (value: unknown): EvaluationMoney => {
  const v = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return { count: numberOrZero(v.count), amount: numberOrZero(v.amount), missing: numberOrZero(v.missing) };
};
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Übernimmt nur die erlaubten Summenfelder; null bei falschem Monat oder kaputtem Inhalt. */
export function parseEvaluationMonthSnapshot(raw: string, expectedMonth: string): EvaluationMonthSnapshot | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const value = data as Record<string, unknown>;
  if (value.month !== expectedMonth || !Array.isArray(value.groups)) return null;
  const groups: EvaluationMonthGroup[] = [];
  for (const entry of value.groups) {
    if (!entry || typeof entry !== 'object') continue;
    const g = entry as Record<string, unknown>;
    groups.push({
      agent: textOf(g.agent),
      direction: g.direction === 'inbound' ? 'inbound' : 'outbound',
      campaign: textOf(g.campaign),
      calls: numberOrZero(g.calls),
      closed: numberOrZero(g.closed),
      paid: moneyOf(g.paid),
      refunded: moneyOf(g.refunded),
      mismatch: moneyOf(g.mismatch),
    });
  }
  const un = value.unassigned && typeof value.unassigned === 'object' ? (value.unassigned as Record<string, unknown>) : {};
  return {
    month: expectedMonth,
    groups,
    unassigned: { paid: moneyOf(un.paid), refunded: moneyOf(un.refunded), mismatch: moneyOf(un.mismatch) },
  };
}

/** Liest gespeicherte Monatssummen; fehlende oder kaputte Einträge fehlen einfach, die Seite bleibt lesbar. */
export async function loadEvaluationMonths(
  store: WatchStore | undefined, months: string[],
): Promise<Record<string, EvaluationMonthSnapshot>> {
  const out: Record<string, EvaluationMonthSnapshot> = {};
  if (!store) return out;
  for (const month of [...new Set(months)]) {
    try {
      const raw = await store.get(`${EVALUATION_MONTH_PREFIX}${month}`);
      if (!raw) continue;
      const snapshot = parseEvaluationMonthSnapshot(raw, month);
      if (snapshot) out[month] = snapshot;
    } catch (error) {
      console.error(JSON.stringify({ message: 'evaluation_store_read', ok: false, error: error instanceof Error ? error.name : 'unknown' }));
      // Lesefehler ist nicht dasselbe wie ein fehlender Monat: Aufrufer dürfen den Archivstand nicht überschreiben.
      throw error;
    }
  }
  return out;
}

/**
 * Schreibt die live gerechneten Monatssummen fort, wenn sich etwas geändert hat. Monate ohne jede live Aktivität
 * werden nicht mit Nullen überschrieben, damit ein archivierter Monat nach dem Löschen von Daten erhalten bleibt.
 */
export async function syncEvaluationMonths(
  store: WatchStore | undefined, raw: Raw, extra: EvaluationExtra, months: string[], now: Date,
): Promise<EvaluationMonthSnapshot[]> {
  if (!store) return [];
  const unique = [...new Set(months)];
  // Gekürzte oder unvollständige Live-Daten dürfen einen vollständigen archivierten Monat nicht verkleinern.
  const incomplete = extra.truncated.length > 0 || raw.truncated.some((label) => label === 'Angebote' || label === 'Zahlungen');
  if (incomplete) return [];
  let existing: Record<string, EvaluationMonthSnapshot>;
  try {
    existing = await loadEvaluationMonths(store, unique);
  } catch {
    return []; // Archiv nicht lesbar: nichts überschreiben, Seite bleibt mit Live-Stand lesbar.
  }
  const snapshots = buildEvaluationMonthSnapshots(raw, extra, unique, now);
  const updated: EvaluationMonthSnapshot[] = [];
  for (const month of unique) {
    const live = snapshots[month];
    if (!live || !evaluationSnapshotHasActivity(live)) continue;
    const old = existing[month];
    if (old && JSON.stringify(old) === JSON.stringify(live)) continue;
    try {
      await store.put(`${EVALUATION_MONTH_PREFIX}${month}`, JSON.stringify(live));
      updated.push(live);
    } catch (error) {
      console.error(JSON.stringify({ message: 'evaluation_store_write', ok: false, month, error: error instanceof Error ? error.name : 'unknown' }));
    }
  }
  return updated;
}
