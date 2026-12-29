// Durable Object `ASK_BUDGET` (#841): eine Instanz führt das Konto der Fragen an die Auswertung. Vor jedem Modellaufruf wird
// der höchstmögliche Preis gebucht, danach auf den gemeldeten Verbrauch berichtigt. Meldet niemand einen Verbrauch
// (Zeitüberschreitung, Absturz, Antwort ohne Preis), bleibt der Höchstpreis stehen. Das KV wäre dafür nicht stark konsistent.

/** Entscheidung des Owners (#841, 2026-12-29): höchstens 10 US-Dollar je Kalendermonat. In Millionstel Dollar. */
export const MONTHLY_LIMIT_MICRO_USD = 10_000_000;
export const REQUESTS_PER_MINUTE = 10;

interface Account { month: string; booked: number; minute: string; count: number }
interface Storage { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void> }
export type BudgetRequest =
  | { op: 'reserve'; amount: number; now: string }
  | { op: 'settle'; month: string; reserved: number; cost: number };
export type BudgetAnswer = { ok: true; month: string } | { ok: false; code: 'budget_used' | 'too_many' | 'budget_unavailable' };

const amountOk = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export class AskBudget {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly storage: Storage;

  constructor(state: { storage: Storage }) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const req = await request.json() as BudgetRequest;
    const run = this.queue.then(() => this.book(req)).catch((): BudgetAnswer => ({ ok: false, code: 'budget_unavailable' }));
    this.queue = run;
    return Response.json(await run);
  }

  private async book(req: BudgetRequest): Promise<BudgetAnswer> {
    const account = await this.storage.get('account') as Account | undefined;
    if (req.op === 'settle') {
      if (!amountOk(req.reserved) || !amountOk(req.cost)) return { ok: false, code: 'budget_unavailable' };
      // Inzwischen ein neuer Monat: Die Buchung gehört zum alten Konto, das neue bleibt unberührt.
      if (account?.month === req.month) await this.storage.put('account', { ...account, booked: account.booked - req.reserved + req.cost });
      return { ok: true, month: req.month };
    }
    if (!amountOk(req.amount) || req.amount === 0 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(req.now)) return { ok: false, code: 'budget_unavailable' };
    // Kalendermonat in UTC wie die Obergrenze des Schlüssels bei OpenRouter. Eine nachgehende Uhr öffnet keinen alten Monat neu.
    const month = account && account.month > req.now.slice(0, 7) ? account.month : req.now.slice(0, 7);
    const minute = req.now.slice(0, 16);
    const booked = account?.month === month ? account.booked : 0;
    const count = account?.minute === minute ? account.count : 0;
    if (count >= REQUESTS_PER_MINUTE) return { ok: false, code: 'too_many' };
    if (booked + req.amount > MONTHLY_LIMIT_MICRO_USD) return { ok: false, code: 'budget_used' };
    await this.storage.put('account', { month, booked: booked + req.amount, minute, count: count + 1 });
    return { ok: true, month };
  }
}
