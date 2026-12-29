// Fragen an die Auswertung (#841, ADR-0046). Voice Control rechnet, das Modell erklärt nur:
// 1. Der Server bildet die Frage selbst auf eine feste Auswahl ab. Der Text der Frage geht nie an das Modell und nie ins Log.
// 2. Die Zahlen kommen aus buildEvaluation(); an das Modell gehen nur Zahlen und feste Bezeichner, keine Namen.
// 3. Das Modell schreibt Platzhalter statt Zahlen. Der Server setzt die Zahlen ein und verwirft jeden Text mit eigener Zahl.
//
// Quellen, gelesen am 2026-12-29:
// - Modell und Preis: https://openrouter.ai/mistralai/mistral-small-2603 (0,15 $ je 1 Mio. Eingabe-, 0,60 $ je 1 Mio. Ausgabe-Token)
// - `provider` mit only, data_collection, zdr, max_price: https://openrouter.ai/docs/guides/routing/provider-selection
// - `usage.cost` in US-Dollar-Guthaben: https://openrouter.ai/docs/cookbook/administration/usage-accounting

import { EVALUATION_CALLS_LABEL } from './airtable.ts';
import type { BudgetAnswer, BudgetRequest } from './ask-budget.ts';
import type { PageResult } from './page-routes.ts';
import type { EvaluationDirection, EvaluationDrillMetric, EvaluationFilter, EvaluationPage, EvaluationPeriodSummary, Lang } from './types.ts';

export interface AskEnv {
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
  ASK_BUDGET?: { idFromName(name: string): unknown; get(id: unknown): { fetch(input: string, init?: RequestInit): Promise<Response> } };
}

const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
/** Preis je 1 Mio. Token = Millionstel Dollar je Token. Als `max_price` mitgeschickt: Teurere Angebote lehnt OpenRouter ab. */
const PRICE = { prompt: 0.15, completion: 0.6 };
const MAX_TOKENS = 400;
/** Aufschlag für das, was der Anbieter um die Nachrichten herum ergänzt. */
const PROMPT_OVERHEAD_TOKENS = 500;
const TIMEOUT_MS = 20_000;
const MAX_TEXT = 1_200;
export const MAX_QUESTION = 300;

// ---- 1. Frage auf eine feste Auswahl abbilden ----

export interface AskSelection extends EvaluationFilter { month: string; metrics: AskMetric[] }
export type AskMetric = EvaluationDrillMetric | 'quota';
export type AskRefusal = 'not_understood' | 'only_months' | 'many_months' | 'unknown_campaign' | 'many_campaigns' | 'many_agents' | 'unassigned_total';

const MONTHS: readonly (readonly string[])[] = [
  ['januar', 'jänner', 'january', 'januara', 'januaru'], ['februar', 'february', 'februara', 'februaru'], ['märz', 'maerz', 'march', 'mart', 'martu'],
  ['april', 'aprila', 'aprilu'], ['mai', 'may', 'maj', 'maju'], ['juni', 'june', 'juna', 'junu'], ['juli', 'july', 'jula', 'julu'],
  ['august', 'avgust', 'augusta', 'augustu', 'avgusta', 'avgustu'], ['september', 'septembar', 'septembra', 'septembru'],
  ['oktober', 'october', 'oktobar', 'oktobra', 'oktobru'], ['november', 'novembar', 'novembra', 'novembru'],
  ['dezember', 'december', 'decembar', 'decembra', 'decembru'],
];
const PREVIOUS_MONTH = / (?:vormonats?|(?:letzte|vergangene|vorige)[nrsm]? monate?s?|(?:last|previous) month|(?:prošl|prethodn)\p{L}+ mjesec\p{L}*) /u;
/** Zeiträume, die es in der Auswertung nicht gibt: lieber ablehnen als still den ganzen Monat zeigen. */
const OTHER_PERIOD = /woche|wöchent|gestern|heute|täglich|quartal|jahr|week|yesterday|today|daily|quarter|sedmi[cč]|juče|danas|kvartal|godin| (?:tag|tage|tagen|tages|days?|years?|dan|dana|danu) /u;
const METRIC_WORDS: readonly (readonly [AskMetric, RegExp])[] = [
  ['calls', /anruf|gespräch|telefonat|\bcalls?\b|poziv/u],
  ['closed', /abschl[uü]ss|\bdeals?\b|\bclosed\b|zaključ/u],
  ['quota', /quote|close rate|\bstopa\b|stopu/u],
  ['paid', /bezahl|umsatz|zahlung|einnahm|revenue|payment|\bpaid\b|promet|plaćen|uplat/u],
  ['refunded', /erstatt|refund|vraćen|povrat/u],
  ['mismatch', /falsche[nrs]? betr[aä]g|wrong amount|pogreš\p{L}+ iznos/u],
  ['unassigned', /ohne zuordnung|nicht zugeordnet|unassigned|bez dodjele|nedodijeljen/u],
];
const ALL_METRICS: readonly AskMetric[] = ['calls', 'closed', 'quota', 'paid', 'refunded', 'mismatch', 'unassigned'];

const plain = (text: string): string => ` ${text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const twoDigits = (n: number): string => String(n).padStart(2, '0');

/** Sucht bekannte Namen in der Frage und nimmt sie heraus, damit „Pflege Oktober“ im Kampagnennamen keinen Monat wählt. */
function takeNames(text: string, names: readonly (readonly [id: string, name: string])[]): { ids: string[]; rest: string } {
  const ids = new Set<string>();
  let rest = text;
  for (const [id, name] of names.map(([key, value]) => [key, plain(value)] as const).filter(([, value]) => value.trim().length >= 3).sort((a, b) => b[1].length - a[1].length)) {
    if (!rest.includes(name)) continue;
    ids.add(id);
    rest = rest.replaceAll(name, '  ');
  }
  return { ids: [...ids], rest };
}

/** Bildet eine Frage auf Monat, Richtung, Agent, Kampagne und Kennzahlen ab. Was nicht erkannt ist, zeigt die Karte als „alle“. */
export function parseEvaluationQuestion(
  question: string, known: { campaigns: readonly { id: string; name: string; key: string }[]; agents: readonly string[] }, currentMonth: string,
): AskSelection | { code: AskRefusal } {
  const campaigns = takeNames(plain(question), known.campaigns.flatMap((c) => [[c.id, c.name], [c.id, c.key]] as const));
  if (campaigns.ids.length > 1) return { code: 'many_campaigns' };
  if (!campaigns.ids.length && /kampagne|campaign|kampanj/u.test(campaigns.rest)) return { code: 'unknown_campaign' };
  const agents = takeNames(campaigns.rest, known.agents.flatMap((a) => [[a, a], [a, a.replace(/^stepsales-/i, '')]] as const));
  if (agents.ids.length > 1) return { code: 'many_agents' };
  const text = agents.rest;

  const words = text.split(' ');
  const [currentYear, currentIndex] = currentMonth.split('-').map(Number) as [number, number];
  const years = [...new Set(words.filter((word) => /^20\d\d$/.test(word)).map(Number))];
  const named = [...new Set(words.map((word) => MONTHS.findIndex((names) => names.includes(word)) + 1).filter((index) => index > 0))];
  const numeric = / (20\d\d) (0?[1-9]|1[0-2]) /.exec(text) ?? / (?<m>0?[1-9]|1[0-2]) (?<y>20\d\d) /.exec(text);
  if (OTHER_PERIOD.test(text)) return { code: 'only_months' };
  if (named.length > 1 || years.length > 1) return { code: 'many_months' };
  let month = currentMonth;
  let monthGiven = true;
  if (named.length) {
    // Ohne Jahr ist der letzte solche Monat gemeint, nie ein künftiger.
    const year = years[0] ?? (named[0]! > currentIndex ? currentYear - 1 : currentYear);
    month = `${year}-${twoDigits(named[0]!)}`;
  } else if (numeric) month = `${numeric.groups?.y ?? numeric[1]}-${twoDigits(Number(numeric.groups?.m ?? numeric[2]))}`;
  else if (years.length) return { code: 'only_months' };
  else if (PREVIOUS_MONTH.test(text)) month = currentIndex === 1 ? `${currentYear - 1}-12` : `${currentYear}-${twoDigits(currentIndex - 1)}`;
  else monthGiven = / (?:monate?s?|month|mjesec\p{L}*) /u.test(text);

  const outbound = /ausgehend|outbound|odlazn/u.test(text);
  const inbound = /eingehend|inbound|dolazn/u.test(text);
  const direction: EvaluationDirection | null = outbound === inbound ? null : outbound ? 'outbound' : 'inbound';
  const asked = METRIC_WORDS.filter(([, words]) => words.test(text)).map(([metric]) => metric);
  const campaign = campaigns.ids[0] ?? null;
  const agent = agents.ids[0] ?? null;
  if (!monthGiven && !outbound && !inbound && !campaign && !agent && !asked.length) return { code: 'not_understood' };
  // „Ohne Zuordnung“ gibt es nur insgesamt: Ohne Anruf sind Agent, Richtung und Kampagne unbekannt.
  const narrowed = Boolean(direction || campaign || agent);
  if (narrowed && asked.includes('unassigned')) return { code: 'unassigned_total' };
  const metrics = asked.length ? asked : ALL_METRICS.filter((metric) => !(narrowed && metric === 'unassigned'));
  return { month, direction, agent, campaign, metrics };
}

// ---- 2. Zahlen aus der Auswertung ----

export interface AskFigure {
  key: string;
  kind: 'count' | 'quota' | 'money';
  value: number | null;
  previous: number | null;
  /** Zahlungen ohne Betrag, die in der Summe als 0 zählen. */
  missing: number;
  /** Anrufliste hinter der Zahl (/api/evaluation/drill). */
  metric: EvaluationDrillMetric;
}

const FIGURES: Record<AskMetric, readonly (readonly [key: string, kind: AskFigure['kind'], metric: EvaluationDrillMetric, meaning: string, read: (s: EvaluationPeriodSummary) => number | null])[]> = {
  calls: [['calls', 'count', 'calls', 'calls in the month', (s) => s.calls]],
  closed: [['closed', 'count', 'closed', 'paid deals that go back to a call of this month', (s) => s.closed]],
  quota: [['quota', 'quota', 'closed', 'close rate: those deals divided by the calls of the month', (s) => s.quota]],
  paid: [['paid', 'count', 'paid', 'payments received in the month', (s) => s.paid.count], ['revenue', 'money', 'paid', 'revenue received in the month', (s) => s.paid.amount]],
  refunded: [['refunded', 'count', 'refunded', 'refunded payments, not deducted from revenue', (s) => s.refunded.count], ['refunded_amount', 'money', 'refunded', 'amount of the refunded payments', (s) => s.refunded.amount]],
  mismatch: [['mismatch', 'count', 'mismatch', 'payments with a wrong amount', (s) => s.mismatch.count], ['mismatch_amount', 'money', 'mismatch', 'amount of the payments with a wrong amount', (s) => s.mismatch.amount]],
  unassigned: [['unassigned', 'count', 'unassigned', 'payments that cannot be traced to a call', (s) => s.unassigned.count], ['unassigned_amount', 'money', 'unassigned', 'amount of the payments that cannot be traced to a call', (s) => s.unassigned.amount]],
};

export const figuresOf = (page: EvaluationPage, metrics: readonly AskMetric[]): AskFigure[] => metrics.flatMap((name) => FIGURES[name].map(([key, kind, metric, , read]) => ({
  key, kind, metric, value: read(page.current), previous: read(page.previous),
  missing: kind === 'money' && metric !== 'calls' && metric !== 'closed' ? page.current[metric].missing : 0,
})));

const hasData = (s: EvaluationPeriodSummary): boolean =>
  s.calls + s.closed + s.paid.count + s.refunded.count + s.mismatch.count > 0;

// ---- 3. Modell: Platzhalter statt Zahlen ----

const LANGUAGE: Record<Lang, string> = { de: 'German', en: 'English', bs: 'Bosnian' };
const SYSTEM = `You explain monthly sales figures to a business owner in two to four short, plain sentences.
You receive JSON with figures that were already calculated. Rules:
- Never write a number yourself: no digits, no number words, no fractions, no multiples, no percent sign, no currency. Do not calculate.
- Wherever a figure belongs, write its placeholder exactly as given, for example {{calls}} or {{calls_previous}}. The unit is inserted with it.
- Never write a month name. Write {{month}} and {{month_previous}} instead.
- Use only placeholders from the JSON. "change" tells you whether the value is higher, lower or equal compared with the previous month.
- If the month is not finished, say that the figures are preliminary.
- Name no causes, no people, no companies. Plain text without lists, links or formatting.`;

const shown = (kind: AskFigure['kind'], value: number | null): number | null => (value === null ? null : kind === 'quota' ? Math.round(value * 1000) / 10 : value);

export function buildMessages(page: EvaluationPage, selection: AskSelection, figures: readonly AskFigure[], lang: Lang): { role: 'system' | 'user'; content: string }[] {
  const meaning = new Map(Object.values(FIGURES).flat().map(([key, , , text]) => [key, text]));
  const data = {
    answer_language: LANGUAGE[lang],
    month_finished: !page.current.open,
    scope: { direction: selection.direction ?? 'all', one_agent: selection.agent !== null, one_campaign: selection.campaign !== null },
    figures: figures.filter((f) => f.value !== null).map((f) => ({
      placeholder: `{{${f.key}}}`, meaning: meaning.get(f.key), value: shown(f.kind, f.value),
      ...(f.previous !== null && {
        previous_placeholder: `{{${f.key}_previous}}`, previous_value: shown(f.kind, f.previous),
        change: f.value === f.previous ? 'equal' : (f.value as number) > f.previous ? 'higher' : 'lower',
      }),
    })),
  };
  return [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(data) }];
}

export type AskPart = { text: string } | { figure: string; previous: boolean } | { month: string };

/** Zahlwörter der drei Sprachen: Teile von Wörtern und ganze Wörter. Zu streng ist erlaubt, dann fehlt nur die Erklärung. */
const NUMBER_STEMS = /zwei|zwo|drei|vier|fünf|sechs|sieben|neun|zehn|zwölf|zwanzig|achtzig|hundert|tausend|million|milliard|hälfte|doppel|drittel|prozent|dutzend|teen|twent|thirt|fort(?:y|ies)|fift|sixt|sevent|eight|ninet|hundred|thousand|billion|percent|double|triple|dozen|quarter|postot|dvadeset|devet|deset|naest|stotin|hiljad|milijun|milion|polovin|dvostruk|trostruk|četvrt|trećin/u;
const NUMBER_WORDS = / (?:null|eins|einmal|acht|elf|halb\p{L}*|kein\p{L}*|euro|zero|none|one|once|two|twice|three|thrice|four|five|six|seven|nine|ten|eleven|twelve|half|halves|halved|third|thirds|euros|nula|jedan|jedna|jedno|jednom|dva|dvije|dvaput|tri|triput|četiri|pet|šest|sedam|osam|sto|posto|pola|nijed\p{L}*|eura) /u;

/** Text des Modells in geprüfte Stücke zerlegen; `null` = verworfen. Zahlen kommen nur über bekannte Platzhalter hinein. */
export function checkText(text: unknown, figures: readonly AskFigure[], page: { month: string; previousMonth: string }): AskPart[] | null {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) return null;
  const parts: AskPart[] = [];
  let used = 0;
  for (const [index, piece] of text.trim().split(/\{\{\s*([a-z_]+)\s*\}\}/).entries()) {
    if (index % 2 === 0) {
      if (piece) parts.push({ text: piece });
      continue;
    }
    if (piece === 'month' || piece === 'month_previous') {
      parts.push({ month: piece === 'month' ? page.month : page.previousMonth });
      continue;
    }
    const previous = piece.endsWith('_previous');
    const figure = figures.find((f) => f.key === (previous ? piece.slice(0, -'_previous'.length) : piece));
    if (!figure || (previous ? figure.previous : figure.value) === null) return null;
    parts.push({ figure: figure.key, previous });
    used += 1;
  }
  const own = parts.map((part) => ('text' in part ? part.text : ' ')).join('');
  if (!used || /[\p{N}%‰€$£{}<>[\]|@/\\`*_#]/u.test(own + own.normalize('NFKC'))) return null;
  const words = plain(own.normalize('NFKC').replace(/\p{Cf}/gu, ''));
  if (NUMBER_STEMS.test(words) || NUMBER_WORDS.test(words)) return null;
  // „may“ und „march“ sind im Englischen auch gewöhnliche Wörter.
  if (words.split(' ').some((word) => word !== 'may' && word !== 'march' && MONTHS.some((names) => names.includes(word)))) return null;
  return parts;
}

// ---- 4. Ablauf ----

export const askConfigured = (env: AskEnv): boolean =>
  // Nur anbieter/modell: Zusätze mit Doppelpunkt schalten bei OpenRouter andere Varianten oder Zusatzfunktionen ein.
  Boolean(env.OPENROUTER_API_KEY && env.ASK_BUDGET && /^[a-z0-9-]+\/[a-z0-9.-]+$/.test(env.OPENROUTER_MODEL ?? ''));

const log = (level: 'log' | 'error', data: Record<string, unknown>): void => console[level](JSON.stringify({ message: 'evaluation_ask', ...data }));

async function budget(env: AskEnv, body: BudgetRequest): Promise<BudgetAnswer> {
  try {
    const lock = env.ASK_BUDGET!;
    const response = await lock.get(lock.idFromName('openrouter')).fetch('https://ask-budget/', { method: 'POST', body: JSON.stringify(body) });
    return await response.json() as BudgetAnswer;
  } catch {
    return { ok: false, code: 'budget_unavailable' };
  }
}

/** Höchstpreis in Millionstel Dollar: Ein Token ist mindestens ein Byte lang, also gibt es nie mehr Token als Bytes. */
export const maxCost = (messages: unknown): number =>
  Math.ceil((new TextEncoder().encode(JSON.stringify(messages)).length + PROMPT_OVERHEAD_TOKENS) * PRICE.prompt + MAX_TOKENS * PRICE.completion);

/** Ein Aufruf, keine Wiederholung. `cost` in Millionstel Dollar, `null` = nicht gemeldet, die Reservierung bleibt stehen. */
async function callModel(env: AskEnv, messages: unknown, fetchImpl: typeof fetch): Promise<{ text: unknown; cost: number | null; status: number }> {
  let status = 0;
  try {
    const response = await fetchImpl(API_URL, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: env.OPENROUTER_MODEL,
        messages,
        max_tokens: MAX_TOKENS,
        temperature: 0.2,
        // Nur Mistral, ohne Datenspeicherung und Training, nicht teurer als der reservierte Preis.
        provider: { only: ['mistral'], allow_fallbacks: false, data_collection: 'deny', zdr: true, max_price: PRICE },
      }),
    });
    status = response.status;
    const body = await response.json() as { usage?: { cost?: unknown }; choices?: { finish_reason?: unknown; message?: { content?: unknown } }[] } | null;
    const reported = body?.usage?.cost;
    const cost = typeof reported === 'number' && Number.isFinite(reported) && reported >= 0 ? Math.ceil(Number((reported * 1_000_000).toFixed(3))) : null;
    const choice = body?.choices?.[0];
    return { text: response.ok && choice?.finish_reason === 'stop' ? choice.message?.content : null, cost, status };
  } catch {
    return { text: null, cost: null, status };
  }
}

const refuse = (status: number, code: string): PageResult => ({ status, body: { ok: false, code } });

/** Beantwortet eine Frage. `load` liefert die Auswertung zur Frage (page-routes.ts) oder deren Ablehnung. */
export async function askEvaluation(
  body: unknown, env: AskEnv, viewer: string, deps: { now: () => Date; fetchImpl: typeof fetch }, load: (question: string) => Promise<PageResult | null>,
): Promise<PageResult> {
  if (!askConfigured(env)) return refuse(503, 'not_configured');
  const { question, lang } = (body ?? {}) as { question?: unknown; lang?: unknown };
  if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION || !Object.hasOwn(LANGUAGE, String(lang))) return refuse(400, 'bad_request');

  const loaded = await load(question);
  if (loaded?.status === 422) {
    log('log', { viewer, result: (loaded.body as { code: string }).code });
    return loaded;
  }
  const page = loaded?.status === 200 ? loaded.body as EvaluationPage & { selection: AskSelection; campaignName: string | null; source: { ok: boolean } } : null;
  if (!page?.source.ok) return refuse(503, 'source_unavailable');

  const { selection } = page;
  const figures = figuresOf(page, selection.metrics);
  const entry = { viewer, month: selection.month, direction: selection.direction, agent: selection.agent !== null, campaign: selection.campaign !== null, metrics: selection.metrics };
  const answer = { ok: true, selection, campaignName: page.campaignName, previousMonth: page.previousMonth, open: page.current.open, incomplete: page.truncated.some((label) => ['Angebote', 'Zahlungen', EVALUATION_CALLS_LABEL].includes(label)) };
  if (!hasData(page.current)) {
    log('log', { ...entry, result: 'no_data' });
    return { status: 200, body: { ...answer, state: 'no_data', figures: [], text: null } };
  }

  const messages = buildMessages(page, selection, figures, lang as Lang);
  const reserved = maxCost(messages);
  const booking = await budget(env, { op: 'reserve', amount: reserved, now: deps.now().toISOString() });
  if (!booking.ok) {
    log('error', { ...entry, result: booking.code });
    return refuse(booking.code === 'too_many' ? 429 : 503, booking.code);
  }
  const reply = await callModel(env, messages, deps.fetchImpl);
  if (reply.cost !== null) await budget(env, { op: 'settle', month: booking.month, reserved, cost: reply.cost });
  const text = checkText(reply.text, figures, page);
  const state = text ? 'answered' : typeof reply.text === 'string' ? 'rejected' : 'unavailable';
  log(state === 'answered' ? 'log' : 'error', { ...entry, result: state, status: reply.status, reservedMicroUsd: reserved, costMicroUsd: reply.cost });
  return { status: 200, body: { ...answer, state, figures, text } };
}
