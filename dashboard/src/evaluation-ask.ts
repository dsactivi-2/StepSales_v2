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
export type AskRefusal = 'not_understood' | 'only_months' | 'many_months' | 'unknown_campaign' | 'many_campaigns' | 'unknown_agent' | 'many_agents' | 'unassigned_total';

const MONTHS: readonly (readonly string[])[] = [
  ['januar', 'jänner', 'january', 'januara', 'januaru', 'jan'], ['februar', 'february', 'februara', 'februaru', 'feb'], ['märz', 'maerz', 'march', 'mart', 'martu', 'marta', 'mär', 'mar'],
  ['april', 'aprila', 'aprilu', 'apr'], ['mai', 'may', 'maj', 'maju', 'maja'], ['juni', 'june', 'juna', 'junu', 'jun'], ['juli', 'july', 'jula', 'julu', 'jul'],
  ['august', 'avgust', 'augusta', 'augustu', 'avgusta', 'avgustu', 'aug', 'avg'], ['september', 'septembar', 'septembra', 'septembru', 'sept', 'sep'],
  ['oktober', 'october', 'oktobar', 'oktobra', 'oktobru', 'okt', 'oct'], ['november', 'novembar', 'novembra', 'novembru', 'nov'],
  ['dezember', 'december', 'decembar', 'decembra', 'decembru', 'dez', 'dec'],
];
/** Auch gewöhnliche Wörter oder Vornamen: nur mit Präposition davor oder Jahr dahinter ein Monat, sonst Rückfrage. */
const AMBIGUOUS_MONTH = / (?:may|marta|maja) /u;
const CLEAR_MONTH = / (?:in|of|for|during|and|vs|than|to|with|u|mjeseca) (?:may|marta|maja) | (?:may|marta|maja) 20\d\d /u;
const NUMERIC_MONTH = /(?<= )(?:(20\d\d) (0?[1-9]|1[0-2])|(0?[1-9]|1[0-2]) (20\d\d))(?= )/gu;
const THIS_MONTH = /(?<= )(?:(?:diese|aktuelle|laufende)[nmrs]? monat(?:e?s)?|(?:this|current) month|(?:ov|tekuć)(?:aj|i|og|oga|eg|om|ome|em) mjesec(?:a|u|om)?)(?= )/gu;
const LAST_MONTH = /(?<= )(?:(?:letzte|vergangene|vorige)[nmrs]? monat(?:e?s)?|last month|(?:pro[šs]l|zadnj|posljednj)(?:i|im|og|oga|eg|ega|om|ome|em|emu) mjesec(?:a|u|om)?)(?= )/gu;
/** Der Monat vor dem genannten; ohne genannten Monat der vor dem laufenden. */
const MONTH_BEFORE = /(?<= )(?:vormonats?|previous month|prethodn(?:i|im|og|oga|om|ome) mjesec(?:a|u|om)?)(?= )/gu;
/** Steht das direkt davor, ist der Monat nur der Vergleich, nicht der gefragte: „im Vergleich zum Vormonat“. */
const COMPARED = / (?:zum?|mit|gegen|gegenüber|als|vs|versus|to|with|than|against|na|s|sa|nego|prema)(?: (?:dem|den|der|im|in|the|u))* $/u;
/** Zeiträume, die es in der Auswertung nicht gibt: lieber ablehnen als still einen ganzen Monat zeigen. `§` steht für den schon erkannten Monat. */
const OTHER_PERIOD = new RegExp([
  'woch|wöchent|gestern|heute|täglich|quartal|jahr|week|yesterday|today|daily|quarter|sedmi[cč]|ju[čc]er?|danas|kvartal|godin',
  'letzt|vergangen|nächst|naechst|zadnj|pro[šs]l|posljednj|prethodn|sljede[ćc]|sommer|herbst|frühling|summer|autumn|proljeć|stunde|ponedjelj|utor[ak]|srijed|četvrt|subot|nedjelj',
  ' (?:\\p{L}*tag(?:e[ns]?|s)?|\\p{L}*days?|years?|dan|dana|danu|mittwoch|petak|petka|petkom|(?:vorvor)?monat(?:e[ns]?|s)?|months?|mjesec\\p{L}*) ',
  ' (?:seit|bis|since|until|till|last|past|next|previous|vorige[nmrs]?|ago|prije|poslije|nakon|hours?|uhr|sati|winters?|spring|zim[aiue]|ljet[aou]|jesen\\p{L}*) ',
  ' (?:anfang|mitte|ende|hälfte|early|mid|late|beginning|end|half|po[čc]et\\p{L}*|sredin\\p{L}*|kraj\\p{L}*) ',
  ' (?:ab|vor|nach|after|before|through|od|do) (?:dem )?§| § onwards? ',
  ' (?:\\d|(?:q|kw|cw|h)\\d)',
].join('|'), 'u');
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

/** Internationale Rufnummer: Ihre Ziffern sind kein Zeitraum. */
const PHONE = /(?:\+|\b00)\d[\d ()/-]{5,}\d/g;
const DIRECTION_WORD = /^(?:in|out)bound$/;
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

/** Nimmt den gefragten Monat aus dem Text; ohne Angabe der laufende. Bleibt danach ein Zeitraum übrig, wird abgelehnt. */
function takeMonth(text: string, currentMonth: string): { month: string; given: boolean; rest: string } | { code: AskRefusal } {
  const [currentYear, currentIndex] = currentMonth.split('-').map(Number) as [number, number];
  const lastMonth = currentIndex === 1 ? `${currentYear - 1}-12` : `${currentYear}-${twoDigits(currentIndex - 1)}`;
  const found = new Set<string>();
  // Das englische „do last month“ ist nicht das bosnische „do“ (bis).
  let rest = text.replace(/ +/g, ' ').replace(/ do (?=(?:last|this|current|previous) )/g, ' ');
  if (AMBIGUOUS_MONTH.test(rest) && !CLEAR_MONTH.test(rest)) return { code: 'only_months' };

  rest = rest.replace(NUMERIC_MONTH, (_, y1, m1, m2, y2) => { found.add(`${y1 ?? y2}-${twoDigits(Number(m1 ?? m2))}`); return '§'; });
  const words = rest.split(' ');
  const indexOf = (word: string): number => MONTHS.findIndex((names) => names.includes(word)) + 1;
  if (words.some(indexOf)) {
    const years = [...new Set(words.filter((word) => /^20\d\d$/.test(word)).map(Number))];
    if (years.length > 1) return { code: 'many_months' };
    // Ohne Jahr ist der letzte solche Monat gemeint, nie ein künftiger.
    for (const index of words.map(indexOf).filter(Boolean)) found.add(`${years[0] ?? (index > currentIndex ? currentYear - 1 : currentYear)}-${twoDigits(index)}`);
    rest = words.filter((word) => !/^20\d\d$/.test(word)).map((word) => (indexOf(word) ? '§' : word)).join(' ');
  }
  const take = (pattern: RegExp): { asked: boolean; compared: boolean } => {
    const hit = { asked: false, compared: false };
    rest = rest.replace(pattern, (_, offset: number, whole: string) => { hit[COMPARED.test(whole.slice(0, offset)) ? 'compared' : 'asked'] = true; return '§'; });
    return hit;
  };
  const current = take(THIS_MONTH);
  const last = take(LAST_MONTH);
  const before = take(MONTH_BEFORE);
  const thisMonth = current.asked || current.compared;
  if (thisMonth || last.compared) found.add(currentMonth);
  // „Diesen und letzten Monat“: Der Vormonat steht in jeder Antwort daneben.
  else if (last.asked) found.add(lastMonth);
  if (!found.size && (before.asked || before.compared)) found.add(before.compared ? currentMonth : lastMonth);
  if (found.size > 1) return { code: 'many_months' };
  rest = rest.replace(/(?<= )(?:monats?|month(?: of)?|mjesec\p{L}*) §/gu, '§');
  if (OTHER_PERIOD.test(rest)) return { code: 'only_months' };
  return { month: [...found][0] ?? currentMonth, given: found.size > 0, rest };
}

/** Nennt die Frage einen Agenten, der in den Anrufen nicht vorkommt? Sonst stünden da die Zahlen aller Agenten. */
function namesUnknownAgent(question: string, text: string, direction: boolean): boolean {
  if (/stepsales-[\p{L}\p{N}]/iu.test(question)) return true;
  const generic = / (?:alle[nr]?|die|unsere[nr]?|beide[nr]?) agenten | agents | agent(?:i|ata|ima) /u;
  if (!direction && / \p{L}*agent(?:en|s|a|u|om)? /u.test(text.replace(generic, ' '))) return true;
  // „Der ausgehende Agent Sari“: großgeschrieben und weder Monat noch Kennzahl.
  const name = /[Aa]gent(?:en|a|u|om)?\s+["„“]?(\p{Lu}[\p{L}\p{N}-]*)/u.exec(question)?.[1];
  return name !== undefined && !MONTHS.some((names) => names.includes(name.toLowerCase())) && !METRIC_WORDS.some(([, words]) => words.test(plain(name)));
}

/** Bildet eine Frage auf Monat, Richtung, Agent, Kampagne und Kennzahlen ab. Was nicht erkannt ist, zeigt die Karte als „alle“. */
export function parseEvaluationQuestion(
  question: string, known: { campaigns: readonly { id: string; name: string; key: string }[]; agents: readonly string[] }, currentMonth: string,
): AskSelection | { code: AskRefusal } {
  const campaigns = takeNames(plain(question.replace(PHONE, ' ')), known.campaigns.flatMap((c) => [[c.id, c.name], [c.id, c.key]] as const));
  if (campaigns.ids.length > 1) return { code: 'many_campaigns' };
  if (!campaigns.ids.length && /kampagne|campaign|kampanj/u.test(campaigns.rest)) return { code: 'unknown_campaign' };
  const agents = takeNames(campaigns.rest, known.agents.flatMap((a) => [[a, a], [a, a.replace(/^stepsales-/i, '')]] as const)
    // Das bloße Wort „inbound“ meint die Richtung, nicht den Agenten stepsales-inbound.
    .filter(([, name]) => !DIRECTION_WORD.test(name.toLowerCase())));
  if (agents.ids.length > 1) return { code: 'many_agents' };
  const period = takeMonth(agents.rest, currentMonth);
  if ('code' in period) return period;
  const { month, given, rest: text } = period;

  const outbound = /ausgehend|outbound|odlazn/u.test(text);
  const inbound = /eingehend|inbound|dolazn/u.test(text);
  const direction: EvaluationDirection | null = outbound === inbound ? null : outbound ? 'outbound' : 'inbound';
  if (!agents.ids.length && namesUnknownAgent(question, text, outbound || inbound)) return { code: 'unknown_agent' };
  const asked = METRIC_WORDS.filter(([, words]) => words.test(text)).map(([metric]) => metric);
  const campaign = campaigns.ids[0] ?? null;
  const agent = agents.ids[0] ?? null;
  if (!given && !outbound && !inbound && !campaign && !agent && !asked.length) return { code: 'not_understood' };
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

/**
 * Zahlwörter der drei Sprachen: Teile von Wörtern und ganze Wörter, verglichen ohne Akzente und Umlautpunkte.
 * Zu streng ist erlaubt, dann fehlt nur die Erklärung.
 */
const NUMBER_STEMS = new RegExp([
  'zwei|zwo|drei|vier|fuenf|funf|sech[sz]|sieb(?:en|z)|achtz|undacht|neun|zehn|zwanzig|hundert|tausend|milli|haelfte|halfte|anderthalb|einhalb|doppe?l|drittel|prozent|dutzend|einstell|promill',
  'teen|twent|thirt|fort(?:y|ie)|fift|sixt|sevent|eight|ninet|hundred|thousand|billi|trilli|percent|doubl|tripl|quadrupl|quintupl|dozen|quarter|\\p{L}fold ',
  'deset|devet|naest|stotin|hiljad|tisuc|milij|milion|polovin|prepolov|ostru[kc]|dupl|cetvrt|trecin|postot|procen|promil|(?:dvo|tro|jedno)[cz]|(?:dvo|tro)jic|stotk|(?:dvi|dve|dvje|tri|ceti?ri|pet|sest|sedam|osam)st[oa] ',
].join('|'), 'u');
const NUMBER_WORDS = new RegExp(` (?:${[
  'null\\p{L}*|eins|einmal\\p{L}*|einzig\\p{L}*|acht\\p{L}*|elf\\p{L}*|halb\\p{L}*|kein\\p{L}*|paar|zig|euro|erste[mnrs]?|dritte[mnrs]?|mio|mrd|tsd|duo|trio',
  'zero|nil|none|first|second|one|ones|once|single|two|twos|twice|three|threefold|thrice|four|fourths?|fours|five|fives|six|sixes|seven|sevens|nine|nines|ninths?|ten|tens|tenths?|eleven|elevenths?|twelve|twelfths?|hal(?:f|ves|ved|ving)|thirds?|couple|pair|euros',
  'nul[aeiuo]\\p{L}*|jedan|jedanput|jedn(?:a|o|og|oga|om|ome|u|im|e|i|ih|oj)|dva|dvaju|dvije|dvjema|dvoje|dvaput|tri|triju|trima|troje|triput|cet(?:i?ri|ver|vor)\\p{L}*|pet|pet(?:i|a|o|oro|ero|orica|in[aeu]|put)|sest\\p{L}*|sedam\\p{L}*|osam\\p{L}*|prv(?:i|a|o|e|u|og|oga|om|ome|im|ih)|drug(?:i|a|o|e|u|og|oga|om|ome|im|ih)|trec(?:i|a|e|u|eg|ega|em|oj|im|ih)|pola|nijed\\p{L}*|par|tuce|eura',
  'i{2,3}|iv|vi{2,3}|ix|x[ivx]+',
].join('|')}) `, 'u');
/** „što“ und „pošto“ sind keine Zahlen, deshalb mit Akzenten verglichen. */
const ACCENTED_NUMBER_WORDS = / (?:sto|posto) /u;
/** Römische Zahlen in Großbuchstaben; ein einzelnes „I“ ist das englische Pronomen. */
const ROMAN = /(?<!\p{L})(?!I(?!\p{L}))[IVXLCDM]+(?!\p{L})/u;
const FOREIGN_LETTER = /(?!\p{Script=Latin})\p{L}/u;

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
  const clean = own.normalize('NFKC').replace(/\p{Cf}/gu, '');
  if (ROMAN.test(clean) || FOREIGN_LETTER.test(clean)) return null;
  const words = plain(clean);
  const folded = words.normalize('NFD').replace(/\p{M}/gu, '');
  if (NUMBER_STEMS.test(folded) || NUMBER_WORDS.test(folded) || ACCENTED_NUMBER_WORDS.test(words)) return null;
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
