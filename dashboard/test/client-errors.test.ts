// Fehleranzeige der Oberfläche (#222, Folge-PR). app.js und pages.js laufen hier in node:vm mit einem kleinen
// Ersatz für den Browser; die Antworten kommen vom echten Worker (handle) mit dem nachgestellten Airtable.
// Alle Daten sind fiktiv.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, beforeEach, test } from 'node:test';
import vm from 'node:vm';

import { EngineerLedger } from '../src/engineer.ts';
import { handle, resetStateForTests } from '../src/index.ts';
import { parseSettingsAction } from '../src/settings.ts';
import { makeEnv, makeKeys, mockAirtable, type Keys } from './helpers.ts';

const START = new Date('2026-12-01T09:00:00.000Z');
const read = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

let keys: Keys;
let token: string;
before(async () => {
  keys = await makeKeys();
  token = await keys.sign();
});
beforeEach(() => resetStateForTests());

/** Ein Element, soweit app.js und pages.js es benutzen. Kinder werden gemerkt, damit ein Test den sichtbaren Text lesen kann. */
function fakeElement(id = ''): any {
  return {
    id, className: '', textContent: '', value: '', hidden: false, disabled: false, children: [] as any[], dataset: {}, style: {}, attributes: {} as Record<string, string>,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(name: string, value: string) { this.attributes[name] = String(value); if (name === 'hidden') this.hidden = true; },
    removeAttribute(name: string) { delete this.attributes[name]; if (name === 'hidden') this.hidden = false; },
    listeners: {} as Record<string, Array<() => void>>,
    addEventListener(type: string, listener: () => void) { (this.listeners[type] ||= []).push(listener); },
    click() { for (const listener of this.listeners.click ?? []) listener(); },
    append(...nodes: any[]) { this.children.push(...nodes); },
    prepend(...nodes: any[]) { this.children.unshift(...nodes); },
    replaceChildren(...nodes: any[]) { this.children = nodes; },
    replaceWith() {},
    // Nur die Auswahl nach Tag-Namen, die app.js benutzt (zum Beispiel 'button, input'), über alle Nachfahren.
    querySelectorAll(selector: string) {
      const tags = String(selector).split(',').map((part) => part.trim().toLowerCase());
      const found: any[] = [];
      const walk = (node: any) => { for (const child of node.children ?? []) { if (tags.includes(child.tagName)) found.push(child); walk(child); } };
      walk(this);
      return found;
    },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0 }; },
    scrollIntoView() {},
    offsetWidth: 0,
    offsetHeight: 0,
  };
}
const textOf = (node: any): string => `${node.textContent ?? ''}${(node.children ?? []).map(textOf).join(' ')}`;

type Respond = (path: string) => Response | Promise<Response> | undefined;

/** Startet die Oberfläche. `respond` kann einzelne Adressen selbst beantworten; alles andere geht an den Worker. */
function boot(options: { hash?: string; withPages?: boolean; respond?: Respond; env?: Record<string, unknown> } = {}) {
  const airtable = mockAirtable(START);
  const { env } = makeEnv(options.env);
  const deps = { now: () => START, fetchImpl: airtable.fetchImpl, sleep: async () => {}, keyResolver: keys.resolver };
  const elements = new Map<string, any>();
  const byId = (id: string) => {
    if (!elements.has(id)) elements.set(id, fakeElement(id));
    return elements.get(id);
  };
  // Wie in index.html: alle Bereiche sind zu Beginn verborgen.
  for (const id of ['content', 'page-campaigns', 'page-leads', 'page-schedule', 'page-pricing', 'page-calls', 'page-evaluation', 'page-texts', 'page-settings', 'page-scraping', 'page-alerts', 'page-jobgroups', 'page-setup', 'lead-detail', 'call-transcript']) byId(id).hidden = true;
  const nav = fakeElement();
  const links = ['overview', 'campaigns', 'leads', 'schedule', 'pricing', 'calls', 'evaluation', 'texts', 'settings', 'scraping', 'alerts', 'jobgroups', 'setup'].map((page) => Object.assign(fakeElement(), { dataset: { page } }));
  const errors: unknown[][] = [];
  const fetched: string[] = [];
  const sent: any[] = [];
  const intervals: number[] = [];
  const state = { respond: options.respond };
  const windowListeners: Record<string, () => void> = {};
  const documentListeners: Record<string, () => void> = {};
  const context = vm.createContext({
    console: { log() {}, warn() {}, error: (...args: unknown[]) => { errors.push(args); } },
    location: { hash: options.hash ?? '' },
    localStorage: { getItem: (key: string) => (key === 'stepsales.lang' ? 'de' : null), setItem() {} },
    window: {
      matchMedia: () => ({ matches: false, addEventListener() {} }), innerWidth: 1400, confirm: () => true,
      addEventListener: (type: string, listener: () => void) => { windowListeners[type] = listener; },
    },
    document: {
      hidden: false, title: '', activeElement: null,
      documentElement: { dataset: {}, lang: 'de', classList: { add() {}, remove() {} } },
      getElementById: byId,
      createElement: (tag: string) => {
        const node = Object.assign(fakeElement(), { tagName: String(tag).toLowerCase() });
        const set = node.setAttribute.bind(node);
        (node as any).focus = () => { context.document.activeElement = node; };
        node.setAttribute = (name: string, value: string) => { set(name, value); if (name === 'id') { node.id = String(value); elements.set(node.id, node); } };
        return node;
      },
      createTextNode: (text: string) => ({ textContent: text, children: [] }),
      querySelector: (selector: string) => (selector === '.pages' ? nav : null),
      querySelectorAll: (selector: string) => (selector === '.pages a' ? links : []),
      addEventListener: (type: string, listener: () => void) => { documentListeners[type] = listener; },
    },
    fetch: async (path: string, init: RequestInit = {}) => {
      fetched.push(path);
      if (init.body) sent.push(JSON.parse(String(init.body)));
      const own = await state.respond?.(path);
      return own ?? handle(new Request(`https://dashboard.example.com${path}`, {
        method: init.method, body: init.body, headers: { ...init.headers, origin: 'https://dashboard.example.com', 'Cf-Access-Jwt-Assertion': token },
      }), env, deps);
    },
    setInterval: (_job: () => void, ms: number) => intervals.push(ms),
    clearInterval() {},
    setTimeout, clearTimeout, URLSearchParams, AbortSignal,
  });
  const run = (code: string) => vm.runInContext(code, context);
  vm.runInContext(read('i18n.js'), context, { filename: 'i18n.js' });
  if (options.withPages !== false) for (const file of ['pages.js', 'lead-edit.js']) vm.runInContext(read(file), context, { filename: file });
  vm.runInContext(read('app.js'), context, { filename: 'app.js' });

  /** Wartet, bis kein Abruf mehr läuft (höchstens zwei Sekunden). */
  const settled = async () => {
    for (let i = 0; i < 400; i += 1) {
      await new Promise<void>((resolve) => { setTimeout(resolve, 5); });
      if (run('state.loaded') === true && byId('refresh').disabled === false) return;
    }
    assert.fail('die Oberfläche ist nicht fertig geworden');
  };
  return {
    run, settled, byId, nav, errors, fetched, sent, intervals,
    banners: () => textOf(byId('banners')),
    respondWith: (respond: Respond | undefined) => { state.respond = respond; },
    /** Löst ein Ereignis am Dokument aus, zum Beispiel visibilitychange (Tab wieder sichtbar). */
    fire: (type: string) => { documentListeners[type]?.(); },
    goto: (hash: string) => { run(`location.hash = ${JSON.stringify(hash)}`); windowListeners.hashchange?.(); },
  };
}

const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const only = (page: string, response: () => Response | Promise<Response>): Respond => (path) => (path.startsWith(`/api/${page}`) ? response() : undefined);

/** Sammelt abgelehnte Zusagen, die niemand fängt: start() darf keine hinterlassen. */
async function withoutUnhandled<T>(job: () => Promise<T>): Promise<T> {
  const seen: unknown[] = [];
  const listener = (reason: unknown) => { seen.push(reason); };
  process.on('unhandledRejection', listener);
  try {
    const result = await job();
    await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
    assert.deepEqual(seen.map(String), []);
    return result;
  } finally {
    process.off('unhandledRejection', listener);
  }
}

// ---- Punkt 6: ohne pages.js ----

test('fehlt pages.js ganz, startet die Übersicht trotzdem; die Seiten-Navigation bleibt aus', async () => {
  await withoutUnhandled(async () => {
    const ui = boot({ withPages: false, hash: '#leads' });
    await ui.settled();
    assert.equal(ui.byId('content').hidden, false); // die Übersicht ist gezeichnet
    assert.equal(ui.byId('calls-today').textContent, '2');
    assert.ok(ui.fetched.includes('/api/summary?scope=all'));
    assert.ok(ui.intervals.includes(60_000), 'die Übersicht aktualisiert sich weiter');
    assert.equal(ui.nav.hidden, true); // keine Navigation, die nichts tut
    // Sprache wechseln und neu laden gehen auch ohne pages.js.
    ui.run("setLang('en', false)");
    ui.run('load()');
    await ui.settled();
    assert.equal(ui.fetched.filter((path) => path.startsWith('/api/summary')).length, 2);
  });
});

test('mit pages.js bleibt die Navigation an, und die Adresse wählt die Seite', async () => {
  await withoutUnhandled(async () => {
    const ui = boot({ hash: '#campaigns' });
    await ui.settled();
    assert.equal(ui.nav.hidden, false);
    assert.deepEqual([ui.byId('content').hidden, ui.byId('page-campaigns').hidden], [true, false]);
    assert.equal(ui.banners().includes('Seite'), false);
    assert.deepEqual(ui.errors, []);
  });
});

// ---- Punkt 1: Fehlerantwort ohne `source` ----

test('eine Fehlerantwort ohne source zeigt eine Meldung mit dem Status', async () => {
  const cases: [string, () => Response, string][] = [
    ['400 mit Code', () => jsonResponse(400, { error: 'bad_request' }), '400, bad_request'],
    ['404 mit Code', () => jsonResponse(404, { error: 'not_found' }), '404, not_found'],
    ['500 mit JSON ohne Code', () => jsonResponse(500, { message: 'TEST' }), '500'],
    ['500 als Text', () => new Response('Interner Fehler.', { status: 500, headers: { 'Content-Type': 'text/plain' } }), '500'],
    ['200 mit fremdem Inhalt', () => jsonResponse(200, { page: 'etwas anderes' }), '200'],
  ];
  for (const [name, response, detail] of cases) {
    resetStateForTests();
    const ui = boot({ hash: '#campaigns', respond: only('campaigns', response) });
    await ui.settled();
    const text = ui.banners();
    assert.ok(text.includes('Seite nicht geladen.'), `${name}: ${text}`);
    assert.ok(text.includes(`Der Server antwortet mit einem Fehler (${detail}).`), `${name}: ${text}`);
    assert.ok(!text.includes('Keine Verbindung'), name); // der Server hat geantwortet
    assert.equal(ui.byId('page-campaigns').hidden, true, name); // ohne Daten bleibt der Bereich zu
  }
});

test('nichts aus der Fehlerantwort geht ungeprüft in die Meldung', async () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const ui = boot({ hash: '#campaigns', respond: only('campaigns', () => jsonResponse(500, { error: hostile, message: hostile })) });
  await ui.settled();
  const text = ui.banners();
  assert.ok(text.includes('Der Server antwortet mit einem Fehler (500).'), text);
  assert.ok(!text.includes('<img') && !text.includes('onerror'), text);
  // pages.js schreibt weiterhin nichts als HTML in die Seite.
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(read('pages.js')));
});

test('eine Fehlerantwort mit source zeigt wie bisher die Airtable-Meldung, nicht zusätzlich die neue', async () => {
  const body = { source: { ok: false, stale: false, code: 'rate_limit', status: 429 }, viewer: 'denis@example.com' };
  const ui = boot({ hash: '#campaigns', respond: only('campaigns', () => jsonResponse(502, body)) });
  await ui.settled();
  const text = ui.banners();
  assert.ok(text.includes('Airtable-Abfrage fehlgeschlagen.') && text.includes('Airtable-Ratenlimit erreicht (429)'), text);
  assert.ok(!text.includes('Seite nicht geladen.'), text);
});

test('die Meldung bleibt beim Sprachwechsel stehen und verschwindet mit dem nächsten gelungenen Abruf', async () => {
  const ui = boot({ hash: '#campaigns', respond: only('campaigns', () => jsonResponse(400, { error: 'bad_request' })) });
  await ui.settled();
  ui.run("setLang('en', false)");
  assert.ok(ui.banners().includes('Page not loaded.') && ui.banners().includes('(400, bad_request)'), ui.banners());
  ui.run("setLang('bs', false)");
  assert.ok(ui.banners().includes('Stranica nije učitana.'), ui.banners());
  ui.run("setLang('de', false)");
  ui.respondWith(undefined);
  ui.run('load()');
  await ui.settled();
  assert.ok(!ui.banners().includes('Seite nicht geladen.'), ui.banners());
  assert.equal(ui.byId('page-campaigns').hidden, false);
});

test('die Meldung einer Seite steht nicht auf einer anderen Seite', async () => {
  const ui = boot({ hash: '#campaigns', respond: only('campaigns', () => jsonResponse(400, { error: 'bad_request' })) });
  await ui.settled();
  assert.ok(ui.banners().includes('Seite nicht geladen.'));
  ui.goto('#scraping');
  await ui.settled();
  assert.ok(!ui.banners().includes('Seite nicht geladen.'), ui.banners());
  assert.equal(ui.byId('page-scraping').hidden, false);
});

// ---- Punkt 2: Fehler beim Zeichnen ist kein Netzfehler ----

test('wirft das Zeichnen einer Seite, steht eine eigene Meldung da und der Fehler in der Konsole', async () => {
  // Vollständig aussehende Antwort, aber ohne die Liste der Kampagnen: renderCampaigns scheitert daran.
  const broken = { page: 'campaigns', scope: 'all', dataAt: START.toISOString(), timezone: 'Europe/Berlin', truncated: [], source: { ok: true, stale: false, code: '', status: 0 } };
  const ui = boot({ hash: '#campaigns', respond: only('campaigns', () => jsonResponse(200, broken)) });
  await ui.settled();
  const text = ui.banners();
  assert.ok(text.includes('Seite nicht vollständig dargestellt.'), text);
  assert.ok(text.includes('Beim Darstellen der Daten ist ein Fehler aufgetreten.'), text);
  assert.ok(!text.includes('Keine Verbindung') && !text.includes('Der Server antwortet nicht'), text);
  assert.ok(!text.includes('Seite nicht geladen.'), text);
  assert.equal(ui.errors.length, 1);
  assert.equal(ui.errors[0][0], 'renderPage');
  assert.equal(ui.errors[0][1], 'campaigns');
  assert.match(String(ui.errors[0][2]), /TypeError/);
});

test('Kampagnenkarte: jede Kostenzahl steht unter „gemessen“ oder „gerechnet“, fehlende Daten nie als 0 (#233)', async () => {
  const ui = boot({ hash: '#campaigns' });
  await ui.settled();
  // Erfundene Zahlen; Text je Zeile, wie ihn die Karte zeigt.
  const rows = (calls: object, leads: object, readable = true): Record<string, string> => Object.fromEntries(JSON.parse(
    ui.run(`JSON.stringify(costRows(${JSON.stringify({ calls, leads })}, ${readable}))`).replace(/\u00a0/g, ' ')));
  const priced = { calls: 5, withDuration: 3, minutes: 12.5, totalUsd: 1.25, perCallUsd: 0.4167, missingRates: ['telephony'] };
  const bought = { leads: 40, apifyUsd: 2, theirstackCredits: 100, perLeadUsd: 0.05, perLeadCredits: 2.5, incomplete: false };
  assert.deepEqual(rows(priced, bought), {
    'Gesprächsminuten (gemessen)': '12,5 min · 3 von 5 Anrufen mit Dauer',
    'Kosten Anrufe (gerechnet)': '1,25 $ · je Anruf mit Dauer 0,4167 $ · nicht alle Preise eingetragen',
    'Kosten Leads (gemessen)': '100 Credits · 2,00 $',
    'Kosten je Lead (gerechnet)': '2,5 Credits · 0,05 $',
  });
  // Preise da, aber kein Anruf mit Dauer; Läufe da, aber kein Lead.
  assert.deepEqual(rows({ ...priced, withDuration: 0, minutes: 0, totalUsd: 0, perCallUsd: null }, { ...bought, leads: 0, perLeadUsd: null, perLeadCredits: null, incomplete: true }), {
    'Gesprächsminuten (gemessen)': 'kein Anruf mit Gesprächsdauer',
    'Kosten Anrufe (gerechnet)': '–',
    'Kosten Leads (gemessen)': '100 Credits · 2,00 $ (unvollständig, Untergrenze)',
    'Kosten je Lead (gerechnet)': '–',
  });
  // Keine Preise, keine Läufe bzw. Läufe nicht lesbar.
  const none = { leads: 40, apifyUsd: null, theirstackCredits: null, perLeadUsd: null, perLeadCredits: null, incomplete: false };
  const unpriced = { ...priced, totalUsd: null, perCallUsd: null };
  assert.deepEqual(Object.values(rows(unpriced, none)), ['12,5 min · 3 von 5 Anrufen mit Dauer', 'keine Preise hinterlegt', 'kein Quell-Lauf mit Kosten', '–']);
  assert.deepEqual(Object.values(rows(unpriced, none, false)).slice(2), Array(2).fill('Quell-Läufe nicht lesbar, Kosten fehlen'));
  // Durch die ganze Seite: Worker, nachgestelltes Airtable, gezeichnete Karte.
  const cards = textOf(ui.byId('camp-cards')).replace(/\u00a0/g, ' ');
  for (const text of ['Gesprächsminuten (gemessen)', '3,1 min · 1 von 1 Anrufen mit Dauer', 'keine Preise hinterlegt', '134 Credits']) assert.ok(cards.includes(text), `${text}: ${cards}`);
});

test('gelingt das Neuzeichnen beim Sprachwechsel, steht die alte Zeichen-Meldung nicht mehr da', async () => {
  const ui = boot({ hash: '#campaigns' });
  await ui.settled();
  // Das Zeichnen scheitert genau einmal; die Daten der Seite bleiben dieselben.
  ui.run('var renderPageReal = renderPage; var renderPageFails = 1; renderPage = function (page, d) { if (renderPageFails-- > 0) throw new TypeError("einmal"); return renderPageReal(page, d); };');
  ui.run("setLang('en', false)");
  assert.ok(ui.banners().includes('Page not shown completely.'), ui.banners());
  ui.run("setLang('de', false)");
  assert.ok(!ui.banners().includes('Seite nicht vollständig dargestellt.'), ui.banners());
  assert.equal(ui.errors.length, 1);
});

test('scheitert das Neuzeichnen weiter, bleibt die Zeichen-Meldung stehen', async () => {
  const ui = boot({ hash: '#campaigns' });
  await ui.settled();
  ui.run('renderPage = function () { throw new TypeError("immer"); };');
  ui.run("setLang('en', false)");
  ui.run("setLang('de', false)");
  assert.ok(ui.banners().includes('Seite nicht vollständig dargestellt.'), ui.banners());
});

test('die Meldung zu einer Fehlerantwort bleibt stehen, auch wenn das Neuzeichnen der alten Daten gelingt', async () => {
  const ui = boot({ hash: '#campaigns' });
  await ui.settled(); // Daten der Seite sind da
  ui.respondWith(only('campaigns', () => jsonResponse(500, { error: 'internal' })));
  ui.run('load()');
  await ui.settled();
  assert.ok(ui.banners().includes('Seite nicht geladen.'), ui.banners());
  ui.run("setLang('en', false)");
  assert.ok(ui.banners().includes('Page not loaded.') && ui.banners().includes('(500, internal)'), ui.banners());
  assert.deepEqual(ui.errors, []);
});

test('ein Netzfehler zeigt wie bisher „Keine Verbindung“ und schreibt nichts in die Konsole', async () => {
  const ui = boot({ hash: '#campaigns', respond: (path) => { if (path.startsWith('/api/campaigns')) throw new TypeError('fetch failed'); return undefined; } });
  await ui.settled();
  const text = ui.banners();
  assert.ok(text.includes('Keine Verbindung zum Dashboard.') && text.includes('Der Server antwortet nicht'), text);
  assert.ok(!text.includes('Seite nicht'), text);
  assert.deepEqual(ui.errors, []);
});

test('eine abgelaufene Anmeldung zeigt wie bisher den Hinweis zur Anmeldung', async () => {
  const ui = boot({ hash: '#campaigns', respond: only('campaigns', () => new Response('Kein Zugriff.', { status: 403 })) });
  await ui.settled();
  assert.ok(ui.banners().includes('Die Anmeldung ist abgelaufen.'), ui.banners());
  assert.ok(!ui.banners().includes('Seite nicht'), ui.banners());
});

// ---- Seite „Gespräche“ (#483): Liste der Anrufe und ein Transkript aus der Ablage ----

const TRANSCRIPT_FILE = JSON.stringify({
  version: 1, call_id: 'call-TESTCALL1-abc1', items: [
    { role: 'agent', text: 'TEST Guten Tag <b>fett</b>', at: '2026-12-01T08:30:02.000Z' }, { role: 'user', text: 'TEST Antwort des Kunden', at: null },
  ],
});
const transcriptStore = { get: async (key: string) => (key === 'transkripte/v1/call-TESTCALL1-abc1.json' ? { size: TRANSCRIPT_FILE.length, text: async () => TRANSCRIPT_FILE } : null) };
/** Antwort des Workers für ein Transkript, wie sie zu einem Anruf mit Call-ID aussieht. */
const transcriptAnswer = (state: string, items: unknown[] = []) => jsonResponse(200, {
  page: 'transcript', scope: 'all', timezone: 'Europe/Berlin', state, items, itemCount: items.length,
  call: { id: 'recTESTCALL000001', start: '2026-12-01T08:30:00.000Z', firma: 'TEST Musterbau GmbH', test: true },
});

test('Gespräche: die Liste steht da; ohne Ablage gibt es keinen Knopf zum Lesen', async () => {
  const ui = boot({ hash: '#calls' });
  await ui.settled();
  assert.deepEqual(ui.errors, []);
  assert.equal(ui.byId('page-calls').hidden, false);
  assert.ok(ui.fetched.some((path) => path.startsWith('/api/calls?scope=')), ui.fetched.join(' '));
  const rows = textOf(ui.byId('calls-rows'));
  assert.ok(rows.includes('TEST Musterbau GmbH') && rows.includes('TEST Kampagne Eins'), rows);
  assert.ok(!rows.includes('Lesen'), rows);
  assert.ok(ui.byId('calls-sub').textContent.includes('Transkript-Ablage ist nicht angeschlossen'));
  assert.equal(ui.byId('call-transcript').hidden, true);
});

test('Gespräche: mit Ablage hat ein Anruf mit Call-ID den Knopf; das Transkript steht als Text da, nie als HTML', async () => {
  const ui = boot({ hash: '#calls', env: { TRANSCRIPTS: transcriptStore }, respond: only('transcript', () => transcriptAnswer('ok', JSON.parse(TRANSCRIPT_FILE).items)) });
  await ui.settled();
  const rows = textOf(ui.byId('calls-rows'));
  assert.equal(rows.split('Lesen').length - 1, 1, rows); // nur der Anruf mit Call-ID
  await ui.run("openTranscript('recTESTCALL000001')");
  assert.deepEqual(ui.errors, []);
  assert.ok(ui.fetched.includes('/api/transcript?id=recTESTCALL000001&scope=all'), ui.fetched.join(' '));
  assert.equal(ui.byId('call-transcript').hidden, false);
  const items = ui.byId('transcript-items').children;
  assert.equal(items.length, 2);
  assert.equal(items[0].className, 'turn turn-agent');
  assert.equal(items[1].className, 'turn turn-user');
  // Der Text bleibt Text: die spitzen Klammern stehen wörtlich in textContent.
  assert.equal(items[0].children[1].textContent, 'TEST Guten Tag <b>fett</b>');
  assert.ok(textOf(items[0]).includes('Agentin') && textOf(items[1]).includes('Gesprächspartner'));
  assert.equal(ui.byId('transcript-sub').textContent, '2 Einträge');
  assert.ok(ui.byId('transcript-name').textContent.includes('TEST Musterbau GmbH'));

  ui.run("setLang('bs', false)");
  ui.run('renderTranscript()');
  assert.ok(textOf(ui.byId('transcript-items')).includes('Agentica'));
  ui.run('closeTranscript()');
  assert.equal(ui.byId('call-transcript').hidden, true);
  assert.deepEqual(ui.errors, []);
});

test('Gespräche: nach einem Filterwechsel lädt ein offenes Transkript mit dem neuen Filter neu', async () => {
  // Graphify, PR #484: Verhalten statt Quelltext prüfen.
  const ui = boot({ hash: '#calls', env: { TRANSCRIPTS: transcriptStore }, respond: only('transcript', () => transcriptAnswer('ok', JSON.parse(TRANSCRIPT_FILE).items)) });
  await ui.settled();
  await ui.run("openTranscript('recTESTCALL000001')");
  const asked = () => ui.fetched.filter((path) => path.startsWith('/api/transcript'));
  assert.deepEqual(asked(), ['/api/transcript?id=recTESTCALL000001&scope=all']);
  // Derselbe Filter noch einmal gezeichnet: kein neuer Abruf.
  ui.run("renderPage('calls', view.data.calls)");
  assert.equal(asked().length, 1);
  ui.run("state.scope = 'test'");
  ui.run("renderPage('calls', view.data.calls)");
  for (let i = 0; i < 100 && asked().length < 2; i += 1) await new Promise<void>((resolve) => { setTimeout(resolve, 5); });
  assert.deepEqual(asked(), ['/api/transcript?id=recTESTCALL000001&scope=all', '/api/transcript?id=recTESTCALL000001&scope=test']);
  // Ohne offenes Transkript löst ein Filterwechsel keinen Abruf aus.
  ui.run('closeTranscript()');
  ui.run("state.scope = 'real'");
  ui.run("renderPage('calls', view.data.calls)");
  await new Promise<void>((resolve) => { setTimeout(resolve, 30); });
  assert.equal(asked().length, 2);
  assert.deepEqual(ui.errors, []);
});

test('Gespräche: der Strich nennt den wirklichen Grund (keine Ablage oder keine Call-ID)', async () => {
  const titles = (ui: ReturnType<typeof boot>) => ui.byId('calls-rows').children.map((row: any) => row.children[7].children[0]?.attributes?.title ?? '');
  const without = boot({ hash: '#calls' });
  await without.settled();
  // Nachbau: Anruf 2 (zuerst gezeigt) ohne Call-ID, Anruf 1 mit Call-ID, aber keine Ablage angeschlossen.
  assert.deepEqual(titles(without), ['Ohne gültige Call-ID: kein Transkript', 'Transkript-Ablage ist nicht angeschlossen']);
});

test('Gespräche: fehlt das Transkript oder scheitert der Abruf, steht der Grund in Worten da', async () => {
  const ui = boot({ hash: '#calls', env: { TRANSCRIPTS: transcriptStore } });
  await ui.settled();
  for (const [state, part] of [['missing', 'kein Transkript'], ['invalid', 'nicht lesbar'], ['not_configured', 'nicht angeschlossen'], ['no_call_id', 'keine Call-ID'], ['error', 'nicht geantwortet']]) {
    ui.respondWith(only('transcript', () => transcriptAnswer(state)));
    await ui.run("openTranscript('recTESTCALL000001')");
    assert.ok(ui.byId('transcript-sub').textContent.includes(part), `${state}: ${ui.byId('transcript-sub').textContent}`);
    assert.equal(ui.byId('transcript-items').children.length, 0);
  }
  ui.respondWith(only('transcript', () => jsonResponse(404, { error: 'not_found' })));
  await ui.run("openTranscript('recTESTCALL000001')");
  assert.ok(ui.byId('transcript-sub').textContent.includes('nicht im aktuellen Datenstand'));
  ui.respondWith(only('transcript', () => jsonResponse(500, { error: 'x' })));
  await ui.run("openTranscript('recTESTCALL000001')");
  assert.ok(ui.byId('transcript-sub').textContent.includes('konnte nicht geladen werden'));
  assert.deepEqual(ui.errors, []);
});

// ---- Seite „Berufsgruppen“ (#284): zeichnet aus der Antwort des Workers, in allen drei Sprachen ----

test('Berufsgruppen: Bericht, offene Vorschläge, Verlauf und Suchbegriffe stehen auf der Seite, ohne Fehler beim Zeichnen', async () => {
  const ui = boot({ hash: '#jobgroups' });
  await ui.settled();
  assert.deepEqual(ui.errors, []);
  assert.ok(!ui.banners().includes('Seite nicht vollständig dargestellt.'), ui.banners());
  assert.equal(ui.byId('page-jobgroups').hidden, false);
  assert.ok(ui.fetched.some((path) => path.startsWith('/api/jobgroups?scope=')), ui.fetched.join(' '));
  const report = textOf(ui.byId('jobs-report'));
  assert.ok(report.includes('TEST Bericht 2026-12') && report.includes('Daten aktuell'), report);
  assert.equal(ui.byId('jobs-report-text').textContent, 'TEST Kurzfassung\nzweite Zeile');
  const open = textOf(ui.byId('jobs-open'));
  for (const part of ['TEST Vorschlag Dachdecker', 'aufnehmen', 'streichen', 'TEST Regel', 'TEST Kampagne Eins', 'TEST Bau', 'TEST +12 %', 'TEST Begründung', 'abgelaufen']) {
    assert.ok(open.includes(part), `${part}: ${open}`);
  }
  const history = textOf(ui.byId('jobs-history'));
  assert.ok(history.includes('TEST Vorschlag Umgesetzt') && history.includes('umgesetzt') && history.includes('abgelehnt'), history);
  assert.ok(textOf(ui.byId('jobs-terms')).includes('TEST Suchbegriff'));
  assert.equal(ui.byId('jobs-open-count').textContent, '(2)');
  // Der Begriff führt zur Zeile in Airtable; die Seite hat keinen Knopf und schickt nichts ab.
  const link = ui.byId('jobs-open').children[0].children[0].children[0];
  assert.equal(link.attributes.href, 'https://airtable.com/appTESTBASE0000000/tblNHhlFqTheKuzhK/recTESTVORSCHL02');
  assert.ok(ui.fetched.every((path) => !path.startsWith('/api/control') || path === '/api/control/options'), ui.fetched.join(' '));

  ui.run("setLang('en', false)");
  assert.ok(textOf(ui.byId('jobs-open')).includes('expired') && textOf(ui.byId('jobs-history')).includes('applied'));
  ui.run("setLang('bs', false)");
  assert.ok(textOf(ui.byId('jobs-history')).includes('provedeno'));
  assert.deepEqual(ui.errors, []);
});

test('Berufsgruppen ohne Bericht und ohne Vorschläge: Leerzustand in Worten', async () => {
  const empty = {
    page: 'jobgroups', scope: 'all', generatedAt: START.toISOString(), dataAt: START.toISOString(), timezone: 'Europe/Berlin', truncated: [], today: '2026-12-01',
    report: null, reportCount: 0, counts: { vorgeschlagen: 0, angenommen: 0, abgelehnt: 0, verfallen: 0, umgesetzt: 0, other: 0 },
    open: [], openCount: 0, history: [], historyCount: 0,
    rules: [{ id: 'recTESTREGEL0001', name: 'TEST Regel', campaignName: '', terms: [], termCount: 0, fromRepo: true }],
    viewer: 'denis@example.com', source: { ok: true, stale: false, code: '', status: 0 },
    airtable: { base: 'https://airtable.com/appTESTBASE0000000', tables: { rules: 'tbl9o4exgU3Wq1DoX', proposals: 'tblNHhlFqTheKuzhK', reports: 'tblaOE1GWoLvJMkhw' } },
  };
  const ui = boot({ hash: '#jobgroups', respond: only('jobgroups', () => jsonResponse(200, empty)) });
  await ui.settled();
  assert.deepEqual(ui.errors, []);
  assert.ok(textOf(ui.byId('jobs-report')).includes('Noch kein Monatsbericht angelegt.'));
  assert.equal(ui.byId('jobs-report-text').textContent, '');
  assert.ok(textOf(ui.byId('jobs-open')).includes('Keine offenen Vorschläge.'));
  assert.ok(textOf(ui.byId('jobs-history')).includes('Noch kein Vorschlag entschieden.'));
  assert.ok(textOf(ui.byId('jobs-terms')).includes('Liste aus dem Quelltext'));
});

// ---- Seite „Auswertung“ (#834): zeichnet aus der Antwort des Workers, ohne Fehler ----

test('Auswertung: Seite zeigt Monat, Kacheln, Agententabelle und Verlauf; Testdaten bleiben draußen', async () => {
  const ui = boot({ hash: '#evaluation' });
  await ui.settled();
  assert.deepEqual(ui.errors, []);
  assert.ok(!ui.banners().includes('Seite nicht vollständig dargestellt.'), ui.banners());
  assert.equal(ui.byId('page-evaluation').hidden, false);
  assert.ok(ui.fetched.some((path) => path.startsWith('/api/evaluation?scope=all')), ui.fetched.join(' '));
  assert.equal(ui.byId('evaluation-month').value, '2026-12');
  const tiles = textOf(ui.byId('evaluation-tiles'));
  for (const part of ['Bezahlte Abschlüsse', 'Ohne Zuordnung', 'Erstattet', 'Falscher Betrag', 'Anrufe im Monat']) assert.ok(tiles.includes(part), `${part}: ${tiles}`);
  assert.ok(textOf(ui.byId('evaluation-agents')).includes('Keine Agenten'), textOf(ui.byId('evaluation-agents')));
  const trend = textOf(ui.byId('evaluation-trend'));
  assert.ok(trend.includes('Dezember 2026') && trend.includes('noch offen') && trend.includes('abgeschlossen'), trend);
  assert.ok(ui.byId('evaluation-note').textContent.includes('30'), ui.byId('evaluation-note').textContent);
  // Klick auf eine Zahl lädt die Anrufliste; Testdaten bleiben draußen. Öffnen eines Testanrufs wird als 404 abgewiesen.
  await ui.run("openEvaluationDrill({ month: '2026-12', metric: 'paid' })");
  assert.equal(ui.byId('evaluation-drill').hidden, false);
  assert.ok(textOf(ui.byId('evaluation-drill-rows')).includes('Keine Anrufe'), textOf(ui.byId('evaluation-drill-rows')));
  assert.ok(ui.fetched.some((path) => path.startsWith('/api/evaluation/drill?')), ui.fetched.join(' '));
  await ui.run("openEvaluationCall('recTESTCALL000001')");
  assert.equal(ui.byId('evaluation-call').hidden, false);
  assert.ok(ui.byId('evaluation-call-state').textContent.includes('Testanruf'), ui.byId('evaluation-call-state').textContent);
  ui.run('closeEvaluationCall(); closeEvaluationDrill();');
  assert.equal(ui.byId('evaluation-call').hidden, true);
  assert.equal(ui.byId('evaluation-drill').hidden, true);
  // Sprache wechseln zeichnet die Seite neu, ohne Fehler.
  ui.run("setLang('en', false)");
  assert.ok(textOf(ui.byId('evaluation-tiles')).includes('Paid deals'));
  assert.ok(textOf(ui.byId('evaluation-trend')).includes('still open'));
  assert.deepEqual(ui.errors, []);
});

test('Preise und Ablauf: die Seite lädt und zeichnet ohne Fehler; leere Tabellen sind klar', async () => {
  const ui = boot({ hash: '#pricing' });
  await ui.settled();
  assert.deepEqual(ui.errors, []);
  assert.equal(ui.byId('page-pricing').hidden, false);
  assert.ok(ui.fetched.some((path) => path.startsWith('/api/pricing?scope=')), ui.fetched.join(' '));
  assert.ok(textOf(ui.byId('pricing-channels')).includes('Keine aktiven Kanäle'), textOf(ui.byId('pricing-channels')));
  assert.ok(textOf(ui.byId('pricing-packages')).includes('Keine Pakete'), textOf(ui.byId('pricing-packages')));
  assert.ok(textOf(ui.byId('pricing-purchases')).includes('Keine Einkaufspreise'), textOf(ui.byId('pricing-purchases')));
  assert.ok(textOf(ui.byId('pricing-questions')).includes('Keine Fragen'), textOf(ui.byId('pricing-questions')));
  assert.ok(textOf(ui.byId('pricing-submissions')).includes('Keine Einreichungen'), textOf(ui.byId('pricing-submissions')));
});

test('Braucht dich: offene Einreichungen erscheinen mit Verweis auf Preise und Ablauf', async () => {
  const ui = boot();
  await ui.settled();
  ui.run('renderNeeds({ inReview: { count: 0 }, review: { count: 0 }, errors: { open: { critical: 0, error: 0, warn: 0, info: 0 } }, submissions: { openCount: 2 } })');
  const text = textOf(ui.byId('needs-list'));
  assert.ok(text.includes('Einreichungen warten auf Veröffentlichung: 2'), text);
  const links: any[] = [];
  const walk = (node: any) => { if (node.attributes && node.attributes.href) links.push(node.attributes.href); for (const child of node.children ?? []) walk(child); };
  walk(ui.byId('needs-list'));
  assert.ok(links.includes('#pricing'), links.join(' '));
});

test('Texte: Seite zeigt Arten und Auswahl, ohne Fehler beim Zeichnen; ohne Einträge ist Speichern gesperrt', async () => {
  const ui = boot({ hash: '#texts' });
  await ui.settled();
  assert.deepEqual(ui.errors, []);
  assert.equal(ui.byId('page-texts').hidden, false);
  assert.ok(ui.fetched.some((path) => path.startsWith('/api/texts?scope=')), ui.fetched.join(' '));
  assert.ok(textOf(ui.byId('texts-kind')).includes('Leitfäden'), textOf(ui.byId('texts-kind')));
  assert.ok(textOf(ui.byId('texts-fields')).includes('Keine Einträge'), textOf(ui.byId('texts-fields')));
  assert.equal(ui.byId('texts-save').disabled, true);
  assert.equal(ui.byId('texts-restore').disabled, true);
});

const TEXTS_RESPONSE = {
  page: 'texts', scope: 'all', generatedAt: '2026-12-15T12:00:00.000Z', dataAt: '2026-12-15T12:00:00.000Z', timezone: 'Europe/Berlin', truncated: [],
  entries: [
    { id: 'recLEITFADEN0001', kind: 'leitfaden', title: 'TEST Leitfaden', meta: 'standard · Aktiv', fields: { ziel: 'TEST Ziel', einstieg: '', fragen: '', positionierung: '', einwaende: '', verboten: '' }, version: '0123456789abcdef' },
    { id: 'recMAILVORLAGE001', kind: 'mail', title: 'TEST Mail', meta: 'offer · aktiv', fields: { betreff: 'TEST {{firma}}', text: 'TEST' }, version: 'fedcba9876543210' },
  ],
  examples: { firma: 'TEST Musterbau GmbH' }, placeholders: ['firma'],
};
const textsRespond = (path: string) => (path.startsWith('/api/texts') ? jsonResponse(200, TEXTS_RESPONSE) : undefined);

test('Texte: beim ersten Öffnen ist eine Art gewählt und der erste Eintrag sichtbar; Speichern ist frei', async () => {
  const ui = boot({ hash: '#texts', respond: textsRespond });
  await ui.settled();
  assert.equal(ui.run('view.textsKind'), 'leitfaden');
  assert.ok(textOf(ui.byId('texts-entry')).includes('TEST Leitfaden'), textOf(ui.byId('texts-entry')));
  assert.ok(ui.byId('texts-meta').textContent.includes('standard'), ui.byId('texts-meta').textContent);
  assert.equal(ui.byId('texts-save').disabled, false);
  assert.equal(ui.byId('texts-restore').disabled, false);
  assert.deepEqual(ui.errors, []);
});

test('Texte: offenes Formular behält Vergleichsstand und Version, auch wenn die Seitendaten neu geladen werden', async () => {
  const ui = boot({ hash: '#texts', respond: textsRespond });
  await ui.settled();
  assert.equal(ui.run('view.textsFormVersion'), '0123456789abcdef');
  assert.equal(ui.run('view.textsFormFields.ziel'), 'TEST Ziel');
  // Ein Neuladen liefert einen geänderten Eintrag, das offene Formular bleibt aber auf seinem Stand.
  ui.run("view.data.texts.entries[0].fields.ziel = 'FREMD'; view.data.texts.entries[0].version = 'ffffffffffffffff'; renderTexts(view.data.texts);");
  assert.equal(ui.run('view.textsFormVersion'), '0123456789abcdef');
  assert.equal(ui.run('view.textsFormFields.ziel'), 'TEST Ziel');
  assert.equal(JSON.stringify(ui.run("changedTextValuesFor('mail', { betreff: 'NEU', text: 'ALT' }, { betreff: 'ALT', text: 'ALT' })")), JSON.stringify({ betreff: 'NEU' }));
  assert.equal(JSON.stringify(ui.run("changedTextValuesFor('mail', { betreff: 'ALT', text: 'ALT' }, { betreff: 'ALT', text: 'ALT' })")), '{}');
  assert.deepEqual(ui.errors, []);
});

test('Texte: Konflikt und abgelaufene Anmeldung zeigen verständliche Hinweise statt roher Codes', async () => {
  const ui = boot({ hash: '#texts', respond: textsRespond });
  await ui.settled();
  const send = () => ui.run("sendTextAction({ action: 'text_save', kind: 'leitfaden', id: 'recLEITFADEN0001', base: '0123456789abcdef', values: { ziel: 'Neu' } }, 'Frage')");
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(409, { ok: false, code: 'conflict' }) : undefined));
  await send();
  assert.equal(ui.run('view.textsMessage.key'), 'texts.conflict');
  assert.ok(textOf(ui.byId('texts-status')).includes('inzwischen geändert'), textOf(ui.byId('texts-status')));
  const redirect = { type: 'opaqueredirect', status: 0, ok: false, json: () => Promise.reject(new Error('kein JSON')) };
  ui.respondWith((path) => (path === '/api/control' ? (redirect as unknown as Response) : undefined));
  await send();
  assert.equal(ui.run('view.textsMessage.key'), 'banner.session');
  assert.ok(textOf(ui.byId('texts-status')).includes('Anmeldung'), textOf(ui.byId('texts-status')));
  assert.deepEqual(ui.errors, []);
});

test('Preise und Ablauf: abgelehnte Eingabe und Fehler beim Speichern lassen andere ungespeicherte Preise stehen', async () => {
  const response = {
    page: 'pricing', scope: 'all', generatedAt: '2026-12-15T12:00:00.000Z', dataAt: '2026-12-15T12:00:00.000Z', timezone: 'Europe/Berlin', truncated: [],
    channels: [
      { id: 'recKANAL000000001', name: 'TEST Kanal 1', durationDays: 30, price: 490, cost: 300, marketPrice: 600, maxDiscount: 5, offerable: true, version: '0123456789abcdef' },
      { id: 'recKANAL000000002', name: 'TEST Kanal 2', durationDays: 30, price: 990, cost: 620, marketPrice: 1200, maxDiscount: null, offerable: true, version: 'fedcba9876543210' },
      { id: 'recKANAL000000003', name: 'TEST Ohne Einkauf', durationDays: 30, price: 1200, cost: null, marketPrice: 1500, maxDiscount: null, offerable: false, version: '1111222233334444' },
    ],
    packages: [{ id: 'recPAKET000000001', packageId: 'TEST_S', name: 'TEST Start', durationDays: 30, price: 490, cost: 300, maxDiscount: 0.1, margin: 141, active: true, placeholder: false, order: 1 }],
    purchasePrices: [{ id: 'recEINKAUF0000001', service: 'TEST Leistung', type: 'Service', price: 120, durationDays: 30, note: '' }],
    questions: [], submissions: [], placeholderBlocked: false,
  };
  const ui = boot({ hash: '#pricing', respond: (path) => (path.startsWith('/api/pricing') ? jsonResponse(200, response) : undefined) });
  await ui.settled();
  const one = ui.byId('pricing-channel-recKANAL000000001');
  const two = ui.byId('pricing-channel-recKANAL000000002');
  assert.equal(one.value, '490');
  assert.equal(two.value, '990');
  assert.ok(ui.byId('pricing-channels').children.length >= 3, 'Preiszeilen gerendert');
  assert.ok(textOf(ui.byId('pricing-channels')).includes('nicht anbietbar'));
  // Pakete und ihre Einkaufspreise sind Altbestand: nur Text, kein Speichern-Knopf (#896).
  for (const id of ['pricing-packages', 'pricing-purchases']) {
    assert.ok(textOf(ui.byId(id)).includes('TEST'), id);
    assert.ok(!textOf(ui.byId(id)).includes('Speichern'), id);
  }
  two.value = '1234';
  one.value = '200'; // unter Einkaufspreis
  ui.byId('pricing-save-channel-recKANAL000000001').click();
  assert.ok(textOf(ui.byId('pricing-status')).includes('unter dem Einkaufspreis'), textOf(ui.byId('pricing-status')));
  assert.equal(ui.byId('pricing-channel-recKANAL000000002').value, '1234');
  // Serverfehler beim Speichern lädt die Seite nicht neu und lässt die andere Eingabe stehen.
  ui.run("postControl = async () => ({ key: 'control.failed', params: { code: 'price_below_cost' } });");
  one.value = '550';
  const before = ui.fetched.filter((path) => path.startsWith('/api/pricing')).length;
  ui.byId('pricing-save-channel-recKANAL000000001').click();
  await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
  assert.equal(ui.fetched.filter((path) => path.startsWith('/api/pricing')).length, before);
  assert.equal(ui.byId('pricing-channel-recKANAL000000002').value, '1234');
  assert.ok(textOf(ui.byId('pricing-status')).includes('unter dem Einkaufspreis'), textOf(ui.byId('pricing-status')));
  // Ohne bekannten Einkaufspreis gibt es eine eigene Meldung statt „unter dem Einkaufspreis“.
  ui.byId('pricing-channel-recKANAL000000003').value = '1000';
  ui.byId('pricing-save-channel-recKANAL000000003').click();
  assert.ok(textOf(ui.byId('pricing-status')).includes('fehlt ein Einkaufspreis'), textOf(ui.byId('pricing-status')));
  assert.deepEqual(ui.errors, []);
});

// ---- Karte „Steuerung“ (#221): Rückmeldung nach einem Klick ----

const sendDialOff = (ui: ReturnType<typeof boot>) => ui.run("sendControl({ action: 'dial_enabled', value: false }, 'Frage')") as Promise<void>;
const controlMessage = (ui: ReturnType<typeof boot>) => String(ui.run('controlMessageText()'));

test('Steuerung: eine Antwort mit Status 200 ohne JSON gilt nicht als Erfolg', async () => {
  const ui = boot();
  await ui.settled();
  // Zum Beispiel eine Anmeldeseite: Status 200, aber kein JSON des Workers.
  ui.respondWith((path) => (path === '/api/control' ? new Response('<html>Anmelden</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }) : undefined));
  await sendDialOff(ui);
  assert.equal(controlMessage(ui), 'Nicht gespeichert (bad_response).');
});

test('Steuerung: JSON ohne ok: true gilt nicht als Erfolg, auch nicht als „Keine Änderung“', async () => {
  const ui = boot();
  await ui.settled();
  for (const body of [{}, { changed: true, logged: true }, [], null, 'ok']) {
    ui.respondWith((path) => (path === '/api/control' ? jsonResponse(200, body) : undefined));
    await sendDialOff(ui);
    assert.equal(controlMessage(ui), 'Nicht gespeichert (bad_response).', JSON.stringify(body));
  }
});

test('Steuerung: die bestätigten Antworten des Workers zeigen wie bisher ihre Meldung', async () => {
  const ui = boot();
  await ui.settled();
  const cases: [number, unknown, string][] = [
    [200, { ok: true, changed: true, logged: true }, 'Gespeichert und protokolliert.'],
    [200, { ok: true, changed: true, logged: false }, 'Gespeichert, aber der Eintrag im Fehler-Log fehlt.'],
    [200, { ok: true, changed: false }, 'Keine Änderung, der Wert war schon so.'],
    [409, { ok: false, code: 'not_unique' }, 'Nicht gespeichert (not_unique).'],
    [503, { ok: false, code: 'not_configured' }, 'Nicht gespeichert (not_configured).'],
    // #524: Kill-Switch bei doppeltem Schlüssel nur zum Teil ausgeführt: eigener Text statt „Nicht gespeichert“.
    [502, { ok: false, code: 'change_partial' }, 'Nur zum Teil ausgeschaltet: Der Schlüssel steht mehrfach in Config und nicht jede Zeile ist aus. Bitte „Ausschalten“ noch einmal drücken und Config prüfen.'],
  ];
  for (const [status, body, expected] of cases) {
    ui.respondWith((path) => (path === '/api/control' ? jsonResponse(status, body) : undefined));
    await sendDialOff(ui);
    assert.equal(controlMessage(ui), expected);
  }
});

test('Steuerung: aus einer Fehlerantwort geht nur ein kurzer Code in die Meldung, sonst der Status', async () => {
  const ui = boot();
  await ui.settled();
  for (const code of ['<img src=x onerror=alert(1)>', 'Mit Leerzeichen', 42, 'x'.repeat(41)]) {
    ui.respondWith((path) => (path === '/api/control' ? jsonResponse(502, { ok: false, code }) : undefined));
    await sendDialOff(ui);
    assert.equal(controlMessage(ui), 'Nicht gespeichert (502).', String(code));
  }
  ui.respondWith((path) => (path === '/api/control' ? new Response('Fehler.', { status: 500 }) : undefined));
  await sendDialOff(ui);
  assert.equal(controlMessage(ui), 'Nicht gespeichert (500).');
});

test('Steuerung: eine abgelaufene Anmeldung zeigt den Hinweis zur Anmeldung, nicht den rohen Status', async () => {
  const ui = boot();
  await ui.settled();
  const session = 'Die Anmeldung ist abgelaufen. Bitte die Seite neu laden und erneut anmelden.';
  // Cloudflare Access: Weiterleitung zur Anmeldung (mit redirect: 'manual' Typ opaqueredirect, Status 0) oder 401/403 ohne JSON.
  const redirect = { type: 'opaqueredirect', status: 0, ok: false, json: () => Promise.reject(new Error('kein JSON')) };
  ui.respondWith((path) => (path === '/api/control' ? (redirect as unknown as Response) : undefined));
  await sendDialOff(ui);
  assert.equal(controlMessage(ui), session);
  for (const status of [401, 403]) {
    ui.respondWith((path) => (path === '/api/control' ? new Response('Kein Zugriff.', { status }) : undefined));
    await sendDialOff(ui);
    assert.equal(controlMessage(ui), session, String(status));
  }
  // Ein 403 des Workers mit eigenem Code bleibt eine Fehlermeldung mit Code.
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(403, { ok: false, code: 'bad_origin' }) : undefined));
  await sendDialOff(ui);
  assert.equal(controlMessage(ui), 'Nicht gespeichert (bad_origin).');
});

test('Steuerung: wirft das Zeichnen der Karte, lädt die Übersicht trotzdem und der Sprachwechsel läuft durch', async () => {
  await withoutUnhandled(async () => {
    const ui = boot();
    await ui.settled();
    // Eine Auswahl, mit der renderControl() wirft (campaigns ist keine Liste).
    ui.respondWith((path) => (path === '/api/control/options' ? jsonResponse(200, { ok: true, writable: false, lines: 1, hardLimit: 3, campaigns: null, rules: [] }) : undefined));
    await ui.run('loadControl()');
    assert.ok(ui.errors.some((args) => args[0] === 'renderControl'), JSON.stringify(ui.errors));
    ui.errors.length = 0;
    ui.run("setLang('en', false)");
    assert.equal(ui.run('document.documentElement.lang'), 'en');
    assert.ok(ui.errors.some((args) => args[0] === 'renderControl'));
    assert.equal(ui.byId('calls-today').textContent, '2'); // die Übersicht steht weiter da
  });
});

test('Auswahl der Steuerung: lehnt Airtable den Lese-Token ab, heißt der Code auth; sonst airtable_error', async () => {
  for (const [status, code] of [[401, 'auth'], [403, 'auth'], [500, 'airtable_error'], [422, 'airtable_error']] as const) {
    resetStateForTests();
    const fetchImpl = (async () => new Response('{}', { status })) as typeof fetch;
    const response = await handle(
      new Request('https://dashboard.example.com/api/control/options', { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      makeEnv().env,
      { now: () => START, fetchImpl, keyResolver: keys.resolver, sleep: async () => {} },
    );
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { ok: false, code });
    // Während der Sperre danach bleibt ein abgelehnter Token als `auth` sichtbar; sonst heißt es `backoff`.
    const again = await handle(
      new Request('https://dashboard.example.com/api/control/options', { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      makeEnv().env,
      { now: () => START, fetchImpl, keyResolver: keys.resolver, sleep: async () => {} },
    );
    assert.equal(again.status, 503);
    assert.deepEqual(await again.json(), { ok: false, code: code === 'auth' ? 'auth' : 'backoff' });
  }
  resetStateForTests();
});

test('Steuerung: die Meldung zu einem Klick bleibt sichtbar, auch wenn das Nachladen der Auswahl scheitert', async () => {
  const ui = boot();
  await ui.settled();
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(200, { ok: true, changed: true, logged: true })
    : path === '/api/control/options' ? jsonResponse(502, { ok: false, code: 'airtable_error' }) : undefined));
  await sendDialOff(ui);
  assert.equal(ui.byId('control-card').hidden, false);
  assert.ok(textOf(ui.byId('control')).includes('Gespeichert und protokolliert.'));
});

test('Steuerung: läuft eine Änderung, bleiben neu gezeichnete Knöpfe gesperrt; jede Meldung bekommt eine eigene Nummer', async () => {
  const ui = boot();
  await ui.settled();
  ui.respondWith((path) => (path === '/api/control/options' ? jsonResponse(200, { ok: true, writable: true, dialEnabled: true, lines: 1, hardLimit: 3, campaigns: [], rules: [] }) : undefined));
  await ui.run('loadControl()');
  assert.equal(ui.run("Array.from($('control').querySelectorAll('button, input')).some((node) => node.disabled)"), false);
  ui.run('state.controlBusy = true; drawControl();');
  assert.ok(Number(ui.run("$('control').querySelectorAll('button, input').length")) > 0);
  assert.equal(ui.run("Array.from($('control').querySelectorAll('button, input')).every((node) => node.disabled)"), true);
  ui.run('state.controlBusy = false; drawControl();');
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(200, { ok: true, changed: false }) : undefined));
  await sendDialOff(ui);
  const first = Number(ui.run('state.controlMessageNo'));
  await sendDialOff(ui);
  assert.equal(Number(ui.run('state.controlMessageNo')), first + 1);
  assert.equal(controlMessage(ui), 'Keine Änderung, der Wert war schon so.');
});

// ---- Karte „Leads in Prüfung“ (#288): Link zur Seite im Airtable-Interface ----

test('Leads in Prüfung: die Karte verlinkt auf die Seite im Airtable-Interface, in neuem Fenster', async () => {
  const html = read('index.html');
  assert.ok(html.includes('<a id="inreview-link" target="_blank" rel="noopener noreferrer" data-i18n="inreview.link" hidden>'));
  const ui = boot();
  await ui.settled();
  const link = ui.byId('inreview-link');
  assert.equal(link.attributes.href, 'https://airtable.com/appTESTBASE0000000/pagVSPieuLlSWZBdF');
  assert.equal(link.hidden, false);
});

const REVIEW_ITEM = { id: 'recTESTLEAD000009', firma: 'TEST Prüfling AG', reasons: ['ad_age_unknown'], checkedAt: '2026-12-01T08:00:00.000Z', test: true };
const reviewButtons = (ui: ReturnType<typeof boot>) => ui.byId('inreview').querySelectorAll('button') as any[];
const drawReview = (ui: ReturnType<typeof boot>, canReview: boolean) =>
  ui.run(`renderInReview({ airtable: { base: 'https://airtable.com/appTESTBASE0000000', tables: { leads: 'tblaT64e3mBSfULhx' }, canReview: ${canReview} }, inReview: { count: 1, items: [${JSON.stringify(REVIEW_ITEM)}] } })`);
const sendReview = (ui: ReturnType<typeof boot>, value: string) => ui.run(`sendReview(${JSON.stringify(REVIEW_ITEM)}, '${value}', 'Frage')`) as Promise<void>;

test('Leads in Prüfung: zwei Knöpfe je Lead; ohne Schreib-Token gesperrt mit Hinweis (#288)', async () => {
  const ui = boot();
  await ui.settled();
  drawReview(ui, true);
  assert.deepEqual(reviewButtons(ui).map((b) => [b.textContent, b.attributes['aria-label'], b.disabled]), [
    ['Freigeben', 'Freigeben: TEST Prüfling AG', false], ['Ablehnen', 'Ablehnen: TEST Prüfling AG', false],
  ]);
  assert.equal(ui.byId('inreview-status').textContent, '');
  drawReview(ui, false);
  assert.ok(reviewButtons(ui).every((b) => b.disabled));
  assert.equal(ui.byId('inreview-status').textContent, 'Nur Anzeige: Schreib-Token ist nicht eingerichtet.');
  // Läuft die Meldung zu einem Klick ab, kommt der Hinweis zurück (die Übersicht hier hat keinen Schreib-Token).
  ui.run('globalThis.timers = []; setTimeout = (job, ms) => { timers.push([job, ms]); }');
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(503, { ok: false, code: 'not_configured' }) : undefined));
  await sendReview(ui, 'freigegeben');
  assert.match(ui.byId('inreview-status').textContent, /not_configured/);
  ui.run('timers.find(([, ms]) => ms === REVIEW_MESSAGE_MS)[0]()');
  assert.equal(ui.byId('inreview-status').textContent, 'Nur Anzeige: Schreib-Token ist nicht eingerichtet.');
});

test('Leads in Prüfung: die Nachfrage nennt den echten Anruf; ohne Bestätigung geht nichts an den Worker', async () => {
  const ui = boot();
  await ui.settled();
  for (const lang of ['de', 'en', 'bs']) assert.match(String(ui.run(`I18N.${lang}['inreview.confirmApprove']`)), /echten Anruf|real call|stvarni poziv/);
  ui.run('window.confirm = () => false');
  await sendReview(ui, 'freigegeben');
  assert.ok(!ui.fetched.includes('/api/control'));
});

test('Leads in Prüfung: der Klick schickt den gesehenen Stand, sperrt bis zum Neuladen und lässt „Steuerung“ frei', async () => {
  const ui = boot();
  await ui.settled();
  ui.run('globalThis.sent = []; const f0 = fetch; fetch = (path, init) => { if (init && init.body) sent.push(init.body); return f0(path, init); }');
  let busy: unknown[] = [];
  ui.respondWith((path) => {
    if (path !== '/api/control') return undefined;
    busy = [ui.run('state.reviewBusy'), ui.run('!!state.controlBusy')];
    return jsonResponse(200, { ok: true, changed: true, logged: true });
  });
  const summaries = ui.fetched.filter((p) => p.startsWith('/api/summary')).length;
  const first = sendReview(ui, 'freigegeben');
  await sendReview(ui, 'abgelehnt'); // zweiter Klick während des ersten
  await first;
  assert.deepEqual(busy, [true, false]);
  assert.deepEqual(JSON.parse(String(ui.run('JSON.stringify(sent.map((s) => JSON.parse(s)))'))), [
    { action: 'review', id: REVIEW_ITEM.id, value: 'freigegeben', seen: { reasons: REVIEW_ITEM.reasons, checkedAt: REVIEW_ITEM.checkedAt }, confirm: true },
  ]);
  assert.equal(ui.fetched.filter((p) => p.startsWith('/api/summary')).length, summaries + 1);
  assert.equal(ui.run('state.reviewBusy'), false);
  assert.equal(ui.run('reviewMessageText()'), 'TEST Prüfling AG: Gespeichert und protokolliert.');
});

test('Leads in Prüfung: Codes des Workers erscheinen als Satz in der gewählten Sprache, unbekannte als Code', async () => {
  const ui = boot();
  await ui.settled();
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(409, { ok: false, code: 'review_dnc' }) : undefined));
  await sendReview(ui, 'freigegeben');
  assert.match(String(ui.run('reviewMessageText()')), /^TEST Prüfling AG: Nicht freigegeben: .*DNC/);
  ui.run("setLang('en', false)");
  assert.match(String(ui.run('reviewMessageText()')), /Not approved/);
  ui.run("setLang('de', false)");
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(502, { ok: false, code: 'rate_limit' }) : undefined));
  await sendReview(ui, 'freigegeben');
  assert.equal(ui.run('reviewMessageText()'), 'TEST Prüfling AG: Nicht gespeichert (rate_limit).');
});

test('Leads in Prüfung: ohne gültige Seiten-ID vom Worker bleibt der Link aus', async () => {
  const ui = boot();
  await ui.settled();
  const summary = ui.run('JSON.stringify(state.data)') as string;
  for (const pages of [undefined, {}, { review: '' }, { review: 'javascript:alert(1)' }, { review: 'pagVSPieuLlSWZBdF/../x' }, { review: 42 }]) {
    const data = JSON.parse(summary);
    data.airtable.pages = pages;
    ui.run(`renderInReview(${JSON.stringify(data)})`);
    assert.deepEqual([ui.byId('inreview-link').hidden, ui.byId('inreview-link').attributes.href], [true, undefined], JSON.stringify(pages));
  }
});

// ---- Übersicht: Kachel „Gesprächsqualität“ (#313) ----

const QUALITY = '/api/quality';
const qualityRows = (ui: ReturnType<typeof boot>) => textOf(ui.byId('quality-rows'));

test('Übersicht: die Kachel „Gesprächsqualität“ steht in der Übersicht, anfangs verborgen', () => {
  const html = read('index.html');
  const card = /<section class="card" id="quality-card" hidden>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? '';
  for (const id of ['quality-rows']) assert.ok(card.includes(`id="${id}"`), id);
  assert.ok(card.includes('data-i18n="quality.title"'));
  assert.ok(!/<button|<input|<form/.test(card), 'die Kachel hat keinen Knopf');
  assert.ok(html.indexOf('id="quality-card"') < html.indexOf('<main id="page-campaigns"'));
});

test('Übersicht: Gesprächsqualität kommt vom Worker, getrennt nach Rolle, in drei Sprachen', async () => {
  await withoutUnhandled(async () => {
    const ui = boot();
    await ui.settled();
    assert.equal(ui.byId('quality-card').hidden, false);
    const rows = qualityRows(ui);
    assert.ok(rows.includes('Ausgehend') && rows.includes('Eingehend'), rows);
    assert.ok(rows.includes('1.200 ms') && rows.includes('1.600 ms'), rows);
    // Keine Session-ID in der Oberfläche.
    assert.ok(!rows.includes('RM_TESTQUALITY01'));
    ui.run("setLang('en', false)");
    assert.ok(qualityRows(ui).includes('Outbound') && qualityRows(ui).includes('Inbound'));
    ui.run("setLang('bs', false)");
    assert.ok(qualityRows(ui).includes('Odlazni') && qualityRows(ui).includes('Dolazni'));
    assert.deepEqual(ui.errors, []);
  });
});

test('Übersicht: fehlt die Qualitätsantwort, bleibt die Kachel aus und die Übersicht steht', async () => {
  await withoutUnhandled(async () => {
    const ui = boot({ respond: (path) => (path === QUALITY || path.startsWith(`${QUALITY}?`) ? jsonResponse(502, { source: { ok: false, stale: false, code: 'error', status: 422 }, viewer: 'denis@example.com' }) : undefined) });
    await ui.settled();
    assert.equal(ui.byId('quality-card').hidden, true);
    // readable=false (Felder fehlen noch) verbirgt die Kachel ebenfalls.
    ui.respondWith((path) => (path.startsWith(QUALITY) ? jsonResponse(200, { page: 'quality', readable: false, rows: [] }) : undefined));
    ui.run('load()');
    await ui.settled();
    assert.equal(ui.byId('quality-card').hidden, true);
    assert.equal(ui.byId('calls-today').textContent, '2');
    assert.equal(ui.banners().includes('Seite nicht'), false);
    // Ein früherer Stand bleibt stehen, wenn ein späterer Abruf scheitert, und wird als veraltet markiert.
    ui.respondWith(undefined);
    ui.run('load()');
    await ui.settled();
    assert.equal(ui.byId('quality-card').hidden, false);
    assert.equal(ui.byId('quality-stale').hidden, true);
    ui.respondWith((path) => (path.startsWith(QUALITY) ? jsonResponse(502, {}) : undefined));
    ui.run('load()');
    await ui.settled();
    assert.equal(ui.byId('quality-card').hidden, false);
    assert.equal(ui.byId('quality-stale').hidden, false);
    assert.match(String(ui.byId('quality-stale').textContent), /Stand: \d{2}:\d{2}:\d{2}/);
    ui.run("setLang('en', false)");
    assert.match(String(ui.byId('quality-stale').textContent), /as of \d{2}:\d{2}:\d{2}/);
    ui.run("setLang('de', false)");
    // Meldet der Worker gehaltene Zahlen als veraltet (source.stale), steht der Hinweis ebenfalls da.
    ui.respondWith((path) => (path.startsWith(QUALITY) ? jsonResponse(200, { page: 'quality', readable: true, rows: [], source: { ok: false, stale: true, code: 'error', status: 500 } }) : undefined));
    ui.run('load()');
    await ui.settled();
    assert.equal(ui.byId('quality-stale').hidden, false);
    // Ein frischer Abruf nimmt den Hinweis wieder weg.
    ui.respondWith(undefined);
    ui.run('load()');
    await ui.settled();
    assert.equal(ui.byId('quality-stale').hidden, true);
    assert.deepEqual(ui.errors, []);
  });
});

test('Übersicht: Gesprächsqualität zeigt nach einem Filterwechsel nie die Zahlen des vorigen Filters', async () => {
  await withoutUnhandled(async () => {
    const ui = boot();
    await ui.settled();
    assert.equal(ui.byId('quality-card').hidden, false);
    // Wechsel während der Abruf läuft: Die späte Antwort zum alten Filter wird verworfen.
    ui.run("state.quality = null; globalThis.late = loadQuality(); state.scope = 'live';");
    await ui.run('late');
    assert.equal(ui.run('state.quality'), null);
    // Zwei Abrufe zum selben Filter: Die ältere Antwort überschreibt die neuere nicht.
    let first = true;
    ui.respondWith(async (path) => {
      if (!path.startsWith(QUALITY)) return undefined;
      const old = first;
      first = false;
      if (old) await new Promise<void>((resolve) => { setTimeout(resolve, 30); });
      return jsonResponse(200, { page: 'quality', readable: false, rows: [], mark: old ? 'alt' : 'neu' });
    });
    await ui.run('Promise.all([loadQuality(), loadQuality()])');
    assert.equal(ui.run('state.quality.mark'), 'neu');
    assert.deepEqual(ui.errors, []);
  });
});

// ---- Übersicht: Zahl der offenen Vorschläge zu den Suchbegriffen (#284) ----

const OPEN = '/api/jobgroups/open';
const openAnswer = (body: unknown, status = 200): Respond => (path) => (path === OPEN ? jsonResponse(status, body) : undefined);
const proposalsCard = (ui: ReturnType<typeof boot>) => ({
  hidden: ui.byId('proposals-card').hidden, count: ui.byId('proposals-count').textContent, text: ui.byId('proposals-text').textContent, age: ui.byId('proposals-age').textContent,
});

test('Übersicht: die Karte ist in index.html zunächst verborgen und verlinkt auf die Seite „Berufsgruppen“', () => {
  const html = read('index.html');
  const card = /<section class="card" id="proposals-card" hidden>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? '';
  assert.ok(card.includes('<a href="#jobgroups" data-i18n="proposals.link">'), card);
  for (const id of ['proposals-count', 'proposals-text', 'proposals-age']) assert.ok(card.includes(`id="${id}"`), id);
  assert.ok(!/<button|<input|<form/.test(card), 'die Karte hat keinen Knopf: angenommen und abgelehnt wird in Airtable');
  // Die Karte steht in der Übersicht (#content), nicht auf einer der Seiten.
  assert.ok(html.indexOf('id="proposals-card"') < html.indexOf('<main id="page-campaigns"'));
});

test('Übersicht: Zahl der offenen Vorschläge aus dem Worker, in drei Sprachen, mit dem Stand', async () => {
  await withoutUnhandled(async () => {
    const ui = boot();
    await ui.settled();
    await ui.run('loadProposals(true)');
    const card = proposalsCard(ui);
    assert.deepEqual([card.hidden, card.count], [false, '(2)']);
    assert.equal(card.text, 'Offene Vorschläge: 2. Angenommen und abgelehnt wird in Airtable.');
    assert.match(card.age, /^Stand 01\.12\., 10:00\. Die Zahl wird höchstens alle 3 Stunden neu gelesen\.$/);
    ui.run("setLang('en', false)");
    assert.equal(proposalsCard(ui).text, 'Open proposals: 2. Accepting and rejecting happens in Airtable.');
    ui.run("setLang('bs', false)");
    assert.equal(proposalsCard(ui).text, 'Otvoreni prijedlozi: 2. Prihvata se i odbija u Airtableu.');
    assert.deepEqual(ui.errors, []);
  });
});

test('Übersicht: ohne offene Vorschläge steht das in Worten da; über 100 mit Pluszeichen', async () => {
  const ui = boot({ respond: openAnswer({ ok: true, open: 0, capped: false, at: START.toISOString(), stale: false }) });
  await ui.settled();
  await ui.run('loadProposals(true)');
  assert.deepEqual([proposalsCard(ui).hidden, proposalsCard(ui).count, proposalsCard(ui).text], [false, '(0)', 'Kein Vorschlag wartet auf eine Entscheidung.']);
  ui.respondWith(openAnswer({ ok: true, open: 100, capped: true, at: START.toISOString(), stale: false }));
  await ui.run('loadProposals(true)');
  assert.deepEqual([proposalsCard(ui).count, proposalsCard(ui).text], ['(100+)', 'Offene Vorschläge: 100+. Angenommen und abgelehnt wird in Airtable.']);
});

test('Übersicht: ohne Antwort bleibt die Karte aus und die Übersicht steht; ein früherer Stand bleibt stehen', async () => {
  await withoutUnhandled(async () => {
    const ui = boot({ respond: openAnswer({ ok: false, code: 'error' }, 502) });
    await ui.settled();
    await ui.run('loadProposals(true)');
    assert.equal(proposalsCard(ui).hidden, true);
    assert.equal(ui.byId('calls-today').textContent, '2');
    assert.equal(ui.banners().includes('Seite'), false);
    // Ungültige Antworten zählen nicht als Zahl.
    for (const body of [{ ok: true }, { ok: true, open: '3' }, { ok: true, open: -1 }, { ok: true, open: 1.5 }, { open: 3 }, null]) {
      ui.respondWith(openAnswer(body));
      await ui.run('loadProposals(true)');
      assert.equal(proposalsCard(ui).hidden, true, JSON.stringify(body));
    }
    ui.respondWith(undefined);
    await ui.run('loadProposals(true)');
    assert.deepEqual([proposalsCard(ui).hidden, proposalsCard(ui).count], [false, '(2)']);
    ui.respondWith((path) => { if (path === OPEN) throw new Error('TEST Netz'); return undefined; });
    await ui.run('loadProposals(true)');
    assert.deepEqual([proposalsCard(ui).hidden, proposalsCard(ui).count], [false, '(2)']);
    assert.deepEqual(ui.errors, []);
  });
});

test('Übersicht: die Seite fragt die Zahl höchstens alle 3 Stunden, außer über „Aktualisieren“', async () => {
  const ui = boot();
  await ui.settled();
  const asked = () => ui.fetched.filter((path) => path === OPEN).length;
  assert.equal(asked(), 1); // beim Start
  for (let i = 0; i < 5; i += 1) await ui.run('loadProposals(false)');
  assert.equal(asked(), 1);
  ui.run('state.proposalsAt = Date.now() - (3 * 60 * 60_000 - 60_000)');
  await ui.run('loadProposals(false)');
  assert.equal(asked(), 1); // eine Minute vor Ablauf der 3 Stunden noch nicht
  ui.run('state.proposalsAt = Date.now() - 3 * 60 * 60_000');
  await ui.run('loadProposals(false)');
  assert.equal(asked(), 2);
  await ui.run('loadProposals(true)');
  assert.equal(asked(), 3);
});

// ---- Steuerung: Randfälle aus der Graphify-Prüfung zu PR #401 (#221) ----

const authed = (path: string) => new Request(`https://dashboard.example.com${path}`, { headers: { 'Cf-Access-Jwt-Assertion': token } });

test('Steuerung: die Meldung nach einem Klick wechselt mit der Sprache', async () => {
  const ui = boot();
  await ui.settled();
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(200, { ok: true, changed: false })
    : path === '/api/control/options' ? jsonResponse(200, { ok: true, writable: true, dialEnabled: true, lines: 1, hardLimit: 3, campaigns: [], rules: [] }) : undefined));
  await sendDialOff(ui);
  const german = controlMessage(ui);
  assert.equal(german, 'Keine Änderung, der Wert war schon so.');
  assert.ok(textOf(ui.byId('control')).includes(german));
  ui.run("setLang('en', false)");
  const english = controlMessage(ui);
  assert.notEqual(english, german);
  assert.ok(english.length > 0);
  assert.ok(textOf(ui.byId('control')).includes(english));
  assert.ok(!textOf(ui.byId('control')).includes(german));
  await ui.settled();
});

test('Steuerung: während die Auswahl nach einer Änderung nachlädt, bleiben die Knöpfe gesperrt', async () => {
  const ui = boot();
  await ui.settled();
  const options = { ok: true, writable: true, dialEnabled: true, lines: 1, hardLimit: 3, campaigns: [], rules: [] };
  ui.respondWith((path) => (path === '/api/control/options' ? jsonResponse(200, options) : undefined));
  await ui.run('loadControl()');
  let release: (response: Response) => void = () => {};
  let reloading = false;
  ui.respondWith((path) => {
    if (path === '/api/control') return jsonResponse(200, { ok: true, changed: true, logged: true });
    if (path === '/api/control/options') {
      reloading = true;
      return new Promise<Response>((resolve) => { release = resolve; }) as unknown as Response;
    }
    return undefined;
  });
  const sent = sendDialOff(ui);
  for (let i = 0; i < 50 && !reloading; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reloading, true);
  // Die Änderung ist gespeichert, die Auswahl lädt noch: Die Knöpfe zeigen den alten Stand und bleiben gesperrt.
  assert.equal(ui.run('state.controlBusy'), true);
  assert.ok(Number(ui.run("$('control').querySelectorAll('button, input').length")) > 0);
  assert.equal(ui.run("Array.from($('control').querySelectorAll('button, input')).every((node) => node.disabled)"), true);
  release(jsonResponse(200, { ...options, dialEnabled: false }));
  await sent;
  assert.equal(ui.run('state.controlBusy'), false);
  assert.equal(ui.run("Array.from($('control').querySelectorAll('button')).some((node) => !node.disabled)"), true);
  await ui.settled(); // sendControl() stößt am Ende load() an; der Abruf soll nicht in den nächsten Test laufen
});

test('Auswahl der Steuerung: lehnt Airtable den Lese-Token in der Übersicht ab, heißt die Sperre auch hier auth', async () => {
  resetStateForTests();
  const deps = { now: () => START, fetchImpl: (async () => new Response('{}', { status: 401 })) as typeof fetch, keyResolver: keys.resolver, sleep: async () => {} };
  const get = (path: string) => handle(authed(path), makeEnv().env, deps);
  await get('/api/summary');
  const options = await get('/api/control/options');
  assert.equal(options.status, 503);
  assert.deepEqual(await options.json(), { ok: false, code: 'auth' });
  resetStateForTests();
});

test('Auswahl der Steuerung: auth bleibt sichtbar, auch wenn ein 429 länger sperrt', async () => {
  resetStateForTests();
  let status = 401;
  const deps = { now: () => START, fetchImpl: (async () => new Response('{}', { status })) as typeof fetch, keyResolver: keys.resolver, sleep: async () => {} };
  const get = (path: string) => handle(authed(path), makeEnv().env, deps);
  assert.deepEqual(await (await get('/api/control/options')).json(), { ok: false, code: 'auth' });
  // Eine Seite der Übersicht scheitert danach mit 429 und sperrt die Base länger.
  status = 429;
  await get('/api/summary');
  assert.deepEqual(await (await get('/api/control/options')).json(), { ok: false, code: 'auth' });
  resetStateForTests();
});

test('Auswahl der Steuerung: die Sperre nach einem 429 zählt ab der Antwort, nicht ab dem Beginn der Anfrage', async () => {
  resetStateForTests();
  let nowMs = START.getTime();
  let status = 429;
  let calls = 0;
  // Die Anfrage an Airtable dauert 20 Sekunden; erst dann kommt das 429.
  const fetchImpl = (async () => { calls += 1; if (status === 429) nowMs += 20_000; return new Response('{"records":[]}', { status }); }) as typeof fetch;
  const deps = { now: () => new Date(nowMs), fetchImpl, keyResolver: keys.resolver, sleep: async () => {} };
  const get = () => handle(authed('/api/control/options'), makeEnv().env, deps);
  assert.equal((await get()).status, 502);
  status = 200;
  // 30 Sekunden nach der Antwort (50 nach dem Beginn) sperrt Airtable noch: keine neue Anfrage.
  nowMs = START.getTime() + 20_000 + 30_000;
  const before = calls;
  assert.equal((await get()).status, 503);
  assert.equal(calls, before);
  // 36 Sekunden nach der Antwort ist die Sperre vorbei.
  nowMs = START.getTime() + 20_000 + 36_000;
  assert.equal((await get()).status, 200);
  resetStateForTests();
});

test('Steuerung: läuft die Meldung ab, bleibt eine gerade getippte Leitungszahl stehen', async () => {
  const ui = boot();
  await ui.settled();
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(200, { ok: true, changed: false })
    : path === '/api/control/options' ? jsonResponse(200, { ok: true, writable: true, dialEnabled: true, lines: 1, hardLimit: 3, campaigns: [], rules: [] }) : undefined));
  await sendDialOff(ui);
  await ui.settled();
  assert.ok(textOf(ui.byId('control')).includes('Keine Änderung, der Wert war schon so.'));
  ui.run("$('control').querySelectorAll('input')[0].value = '2'");
  // Eine ältere Nummer räumt nichts ab.
  ui.run('clearControlMessage(state.controlMessageNo - 1)');
  assert.equal(controlMessage(ui), 'Keine Änderung, der Wert war schon so.');
  ui.run('clearControlMessage(state.controlMessageNo)');
  assert.equal(controlMessage(ui), '');
  assert.ok(!textOf(ui.byId('control')).includes('Keine Änderung'));
  assert.equal(ui.run("$('control').querySelectorAll('input')[0].value"), '2');
});

// ---- #524 (M20): Kill-Switch immer sichtbar, Karte lädt nach ----

const buttons = (ui: ReturnType<typeof boot>): string[] => JSON.parse(String(ui.run("JSON.stringify(Array.from($('control').querySelectorAll('button')).map((b) => b.textContent))")));
const optionFetches = (ui: ReturnType<typeof boot>) => ui.fetched.filter((path) => path === '/api/control/options').length;
const options = (over: Record<string, unknown> = {}) => jsonResponse(200, { ok: true, writable: true, dialEnabled: true, lines: 1, hardLimit: 3, hormonesKnown: false, campaigns: [], rules: [], ...over });
/** Wartet, bis die Karte „Steuerung“ so oft geladen wurde (höchstens zwei Sekunden) und der Abruf verarbeitet ist. */
async function controlLoads(ui: ReturnType<typeof boot>, count: number): Promise<void> {
  for (let i = 0; i < 400 && optionFetches(ui) < count; i += 1) await new Promise<void>((resolve) => { setTimeout(resolve, 5); });
  await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
  assert.equal(optionFetches(ui), count);
}

test('Steuerung: läuft die Meldung ohne Auswahl ab, bleibt die Karte mit dem Kill-Switch stehen', async () => {
  const ui = boot();
  await ui.settled();
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(200, { ok: true, changed: true, logged: true })
    : path === '/api/control/options' ? jsonResponse(502, { ok: false, code: 'airtable_error' }) : undefined));
  await sendDialOff(ui);
  await ui.settled();
  assert.equal(ui.byId('control-card').hidden, false);
  ui.run('clearControlMessage(state.controlMessageNo)');
  assert.equal(ui.byId('control-card').hidden, false);
  assert.ok(!textOf(ui.byId('control')).includes('Gespeichert'));
  assert.deepEqual(buttons(ui), ['Ausschalten']);
});

test('#524 (M20): scheitert die Auswahl von Anfang an, steht „Ausschalten“ trotzdem da und ist frei', async () => {
  const ui = boot({ respond: (path) => (path === '/api/control/options' ? jsonResponse(502, { ok: false, code: 'airtable_error' }) : undefined) });
  await ui.settled();
  await controlLoads(ui, 1);
  assert.equal(ui.byId('control-card').hidden, false);
  assert.deepEqual(buttons(ui), ['Ausschalten']);
  assert.equal(ui.run("$('control').querySelectorAll('button')[0].disabled"), false);
  const text = textOf(ui.byId('control'));
  assert.ok(text.includes('unbekannt') && text.includes('Ausschalten geht trotzdem'), text);
  // Der Knopf schickt das Ausschalten wirklich los.
  let posted = 0;
  ui.respondWith((path) => {
    if (path === '/api/control') { posted += 1; return jsonResponse(200, { ok: true, changed: true, logged: true }); }
    return path === '/api/control/options' ? jsonResponse(502, { ok: false, code: 'airtable_error' }) : undefined;
  });
  await sendDialOff(ui);
  assert.equal(posted, 1);
  assert.equal(controlMessage(ui), 'Gespeichert und protokolliert.');
});

test('#524 (M20): „Ausschalten“ steht bei „an“ und bei „aus“ da; „Einschalten“ nur bei „aus“', async () => {
  const ui = boot({ respond: (path) => (path === '/api/control/options' ? options({ dialEnabled: false }) : undefined) });
  await ui.settled();
  await controlLoads(ui, 1);
  assert.deepEqual(buttons(ui).slice(0, 2), ['Einschalten', 'Ausschalten']);
  ui.respondWith((path) => (path === '/api/control/options' ? options({ dialEnabled: true }) : undefined));
  await ui.run('loadControl()');
  assert.deepEqual(buttons(ui).slice(0, 1), ['Ausschalten']);
  assert.ok(!buttons(ui).includes('Einschalten'));
  // Ohne Schreib-Token bleiben beide gesperrt (nur Anzeige).
  ui.respondWith((path) => (path === '/api/control/options' ? options({ dialEnabled: false, writable: false }) : undefined));
  await ui.run('loadControl()');
  assert.deepEqual(buttons(ui), ['Einschalten', 'Ausschalten', 'Setzen']);
  assert.deepEqual(JSON.parse(String(ui.run("JSON.stringify(Array.from($('control').querySelectorAll('button')).map((b) => b.disabled))"))), [true, true, true]);
});

test('#524 (M20) Zustandswechsel: schaltet jemand anders um, lädt die Karte mit dem nächsten Takt nach', async () => {
  // Die Übersicht meldet zuerst „aus“ (Testdaten), die Karte zeigt „aus“.
  const ui = boot({ respond: (path) => (path === '/api/control/options' ? options({ dialEnabled: false }) : undefined) });
  await ui.settled();
  await controlLoads(ui, 1);
  assert.deepEqual(buttons(ui).slice(0, 2), ['Einschalten', 'Ausschalten']);
  // Nächster Takt ohne Änderung: keine weitere Abfrage der Auswahl (sie kostet drei Airtable-Anfragen).
  await ui.run('load()');
  await ui.settled();
  await controlLoads(ui, 1);
  // Jemand anders schaltet ein: Die Übersicht des nächsten Takts meldet „an“, die Karte lädt nach und zeigt „an“.
  const summary = JSON.parse(String(ui.run('JSON.stringify(state.data)')));
  summary.mode.dialEnabled = true;
  ui.respondWith((path) => (path.startsWith('/api/summary') ? jsonResponse(200, summary)
    : path === '/api/control/options' ? options({ dialEnabled: true }) : undefined));
  await ui.run('load()');
  await ui.settled();
  await controlLoads(ui, 2);
  assert.deepEqual(buttons(ui).slice(0, 1), ['Ausschalten']);
  assert.ok(!buttons(ui).includes('Einschalten'));
  // Genau das Feld „aktueller Wert“ der Zeile „Wählbetrieb“, nicht irgendein „an“ im Text der Karte.
  const dialState = "$('control').children.find((row) => row.children[0] && row.children[0].textContent === t('control.dial')).children[1].textContent";
  assert.equal(ui.run(dialState), 'an');
  // Und zurück: jemand drückt den Kill-Switch.
  summary.mode.dialEnabled = false;
  ui.respondWith((path) => (path.startsWith('/api/summary') ? jsonResponse(200, summary)
    : path === '/api/control/options' ? options({ dialEnabled: false }) : undefined));
  await ui.run('load()');
  await ui.settled();
  await controlLoads(ui, 3);
  assert.deepEqual(buttons(ui).slice(0, 2), ['Einschalten', 'Ausschalten']);
});

test('#524 (M20): nach einem gescheiterten Abruf versucht die Karte es mit dem nächsten Takt erneut', async () => {
  const ui = boot({ respond: (path) => (path === '/api/control/options' ? jsonResponse(502, { ok: false, code: 'airtable_error' }) : undefined) });
  await ui.settled();
  await controlLoads(ui, 1);
  ui.respondWith((path) => (path === '/api/control/options' ? options({ dialEnabled: false }) : undefined));
  await ui.run('load()');
  await ui.settled();
  await controlLoads(ui, 2);
  assert.deepEqual(buttons(ui).slice(0, 2), ['Einschalten', 'Ausschalten']);
});

test('#524 (M20): kommt der Tab zurück, lädt die Karte neu; eine getippte Leitungszahl bleibt stehen', async () => {
  const ui = boot({ respond: (path) => (path === '/api/control/options' ? options({ dialEnabled: false, lines: 1, campaigns: [] }) : undefined) });
  await ui.settled();
  await controlLoads(ui, 1);
  ui.run("$('control').querySelectorAll('input')[0].value = '2'");
  ui.respondWith((path) => (path === '/api/control/options'
    ? options({ dialEnabled: false, lines: 1, campaigns: [{ id: 'recTESTKAMPAGNE1', name: 'TEST Kampagne Eins', status: 'Pausiert' }] }) : undefined));
  ui.fire('visibilitychange');
  await ui.settled();
  await controlLoads(ui, 2);
  assert.ok(buttons(ui).includes('Fortsetzen')); // die Karte zeigt den neuen Stand
  assert.deepEqual(buttons(ui).slice(0, 2), ['Einschalten', 'Ausschalten']);
  assert.equal(ui.run("$('control').querySelectorAll('input')[0].value"), '2');
  // Während eines Klicks lädt der Tab-Wechsel nicht dazwischen.
  ui.run('state.controlBusy = true');
  ui.fire('visibilitychange');
  await ui.settled();
  await controlLoads(ui, 2);
  ui.run('state.controlBusy = false');
});

// ---- Befunde der Graphify-Prüfung zu PR #452 (#221) ----


test('Steuerung: auch ohne Auswahl wechselt die Meldung nach einem Klick mit der Sprache', async () => {
  const ui = boot();
  await ui.settled();
  ui.respondWith((path) => (path === '/api/control' ? jsonResponse(200, { ok: true, changed: true, logged: true })
    : path === '/api/control/options' ? jsonResponse(502, { ok: false, code: 'airtable_error' }) : undefined));
  await sendDialOff(ui);
  await ui.settled();
  assert.ok(textOf(ui.byId('control')).includes('Gespeichert und protokolliert.'));
  ui.run("setLang('en', false)");
  assert.ok(!textOf(ui.byId('control')).includes('Gespeichert und protokolliert.'));
  assert.ok(textOf(ui.byId('control')).includes(controlMessage(ui)));
  assert.ok(controlMessage(ui).length > 0);
});

test('Auswahl der Steuerung: ein 429 nach einem älteren 401 der Übersicht heißt backoff, die Übersicht nennt das Limit', async () => {
  resetStateForTests();
  let nowMs = START.getTime();
  let status = 401;
  const deps = { now: () => new Date(nowMs), fetchImpl: (async () => new Response('{}', { status })) as typeof fetch, keyResolver: keys.resolver, sleep: async () => {} };
  const get = (path: string) => handle(authed(path), makeEnv().env, deps);
  await get('/api/summary'); // 401: Pause der Übersicht 15 Sekunden
  nowMs += 16_000;
  status = 429;
  assert.deepEqual(await (await get('/api/control/options')).json(), { ok: false, code: 'rate_limit' });
  nowMs += 4_000;
  assert.deepEqual(await (await get('/api/control/options')).json(), { ok: false, code: 'backoff' });
  const overview = await (await get('/api/summary')).json() as { source: { ok: boolean; code: string } };
  assert.deepEqual([overview.source.ok, overview.source.code], [false, 'rate_limit']);
  resetStateForTests();
});

test('Übersicht: ein 429 der Auswahl macht den älteren Stand als veraltet kenntlich, nicht als frisch', async () => {
  resetStateForTests();
  const airtable = mockAirtable(START);
  let nowMs = START.getTime();
  const fetchImpl = airtable.fetchImpl;
  const deps = { now: () => new Date(nowMs), fetchImpl, keyResolver: keys.resolver, sleep: async () => {} };
  const env = () => makeEnv({ CACHE_TTL_SECONDS: '15' }).env;
  const first = await (await handle(authed('/api/summary'), env(), deps)).json() as { source: { ok: boolean } };
  assert.equal(first.source.ok, true);
  nowMs += 10_000;
  airtable.failWith = 429;
  assert.equal((await handle(authed('/api/control/options'), env(), deps)).status, 502);
  nowMs += 10_000; // Zwischenspeicher abgelaufen, die Pause nach dem 429 läuft noch
  const later = await (await handle(authed('/api/summary'), env(), deps)).json() as { source: { ok: boolean; stale: boolean; code: string } };
  assert.deepEqual(later.source, { ok: false, stale: true, code: 'rate_limit', status: 429 });
  resetStateForTests();
});

test('Übersicht: scheitert ein langsamer Abruf nach einem 429 der Auswahl, bleibt die längere Pause mit ihrem Grund', async () => {
  resetStateForTests();
  let nowMs = START.getTime();
  let release: (response: Response) => void = () => {};
  let started = false;
  let calls = 0;
  // Nur der erste Aufruf hängt; ein weiterer (den es nicht geben darf) antwortet sofort, damit der Test scheitert statt zu hängen.
  const slow = (async () => {
    calls += 1;
    if (started) return new Response('{}', { status: 500 });
    started = true;
    return new Promise<Response>((resolve) => { release = resolve; });
  }) as typeof fetch;
  const base = { now: () => new Date(nowMs), keyResolver: keys.resolver, sleep: async () => {} };
  const overview = handle(authed('/api/summary'), makeEnv().env, { ...base, fetchImpl: slow });
  // Nach Zeit warten, nicht nach Durchläufen: Die Prüfung der Anmeldung (Krypto) braucht auf einem langsamen Rechner länger.
  for (let i = 0; i < 400 && !started; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(started, true);
  // Während die Übersicht noch liest, bekommt die Auswahl ein 429: Pause 35 Sekunden.
  const limited = (async () => new Response('{}', { status: 429 })) as typeof fetch;
  assert.equal((await handle(authed('/api/control/options'), makeEnv().env, { ...base, fetchImpl: limited })).status, 502);
  release(new Response('{}', { status: 500 })); // die Übersicht scheitert milder: 15 Sekunden
  // Schon diese Antwort nennt das Limit der laufenden Pause, nicht den eigenen, milderen Fehler.
  assert.equal(((await (await overview).json()) as { source: { code: string } }).source.code, 'rate_limit');
  nowMs += 20_000;
  const before = calls;
  const again = await handle(authed('/api/summary'), makeEnv().env, { ...base, fetchImpl: slow });
  assert.equal(calls, before); // keine neue Anfrage: die Pause nach dem 429 läuft noch
  assert.equal(((await again.json()) as { source: { code: string } }).source.code, 'rate_limit');
  resetStateForTests();
});

// ---- Übersicht: Fehlerantwort und Zeichenfehler wie auf den Seiten (#222) ----

test('Übersicht: eine Fehlerantwort ohne source zeigt „Seite nicht geladen“ mit dem Status, nicht „Keine Verbindung“', async () => {
  for (const [response, detail] of [
    [() => jsonResponse(500, { error: 'internal' }), '500, internal'],
    [() => new Response('Fehler.', { status: 500 }), '500'],
    [() => jsonResponse(400, { error: '<b>nicht als Code</b>' }), '400'],
  ] as const) {
    const ui = boot({ respond: (path) => (path.startsWith('/api/summary') ? response() : undefined) });
    await ui.settled();
    const text = ui.banners();
    assert.ok(text.includes('Seite nicht geladen.') && text.includes(`(${detail})`), text);
    assert.ok(!text.includes('Keine Verbindung') && !text.includes('<b>'), text);
  }
});

test('Übersicht: wirft das Zeichnen, steht der Fehler in der Konsole und es erscheint nicht „Keine Verbindung“', async () => {
  await withoutUnhandled(async () => {
    const ui = boot();
    await ui.settled();
    const summary = JSON.parse(ui.run('JSON.stringify(state.data)') as string);
    summary.lines = { configured: 1 }; // unvollständig: render() wirft
    summary.queue = null;
    ui.respondWith((path) => (path.startsWith('/api/summary') ? jsonResponse(200, summary) : undefined));
    await ui.run('load(LOAD_NOW)');
    const text = ui.banners();
    assert.ok(text.includes('Seite nicht vollständig dargestellt.'), text);
    assert.ok(!text.includes('Keine Verbindung'), text);
    assert.ok(ui.errors.some((args) => args[0] === 'render'), JSON.stringify(ui.errors));
    // Ein Sprachwechsel läuft trotzdem durch.
    ui.run("setLang('en', false)");
    assert.equal(ui.run('document.documentElement.lang'), 'en');
    // Nach einem gelungenen Abruf verschwindet die Meldung.
    ui.respondWith(undefined);
    await ui.run('load(LOAD_NOW)');
    assert.ok(!ui.banners().includes('not fully') && ui.run('state.overviewProblem') === null, ui.banners());
  });
});

test('Übersicht: ein Netzfehler zeigt wie bisher „Keine Verbindung“', async () => {
  const ui = boot({ respond: (path) => { if (path.startsWith('/api/summary')) throw new TypeError('fetch failed'); return undefined; } });
  await ui.settled();
  const text = ui.banners();
  assert.ok(text.includes('Keine Verbindung zum Dashboard.') && text.includes('Der Server antwortet nicht'), text);
  assert.ok(!text.includes('Seite nicht'), text);
});

test('Leads: Leerzeichen am Rand der Suche bleiben nach dem Laden im Feld stehen', async () => {
  const ui = boot({ hash: '#leads' });
  await ui.settled();
  ui.byId('leads-q').value = 'TEST ';
  ui.run('searchLeads(true)');
  await ui.settled();
  assert.equal(ui.run('view.query.q'), 'TEST');
  assert.equal(ui.byId('leads-q').value, 'TEST ');
  // Weicht der Inhalt wirklich ab, wird er ersetzt.
  ui.byId('leads-q').value = 'etwas anderes';
  ui.run("renderLeads(view.data.leads)");
  assert.equal(ui.byId('leads-q').value, 'TEST');
});

test('Leads: Suche ohne Begriff in der Adresse; Herkunft, Bearbeiten und Anlegen mit Verweis auf den vorhandenen Lead (#832)', async () => {
  const lead = {
    page: 'leadedit', id: 'recTESTLEAD000001', version: 'a'.repeat(16), firma: 'TEST Musterbau GmbH', role: '', dnc: false, has: { phone: true, mail: false, contact: false },
    eligibility: 'blocked', reasons: ['review_rejected'], decision: 'abgelehnt', unlockable: true, originOf: 'lead', originTotal: 1,
    origin: [{ id: 'recA', source: 'indeed', title: 'TEST Anzeige', url: 'https://jobs.example.com/1', place: 'Teststadt', published: '2026-12-01', lastSeen: null, online: true }],
  };
  let answer: () => Response = () => jsonResponse(200, { ok: true, changed: true, id: lead.id, eligibility: 'needs_review' });
  const ui = boot({ hash: '#leads', respond: (path) => (path.startsWith('/api/lead/edit') ? jsonResponse(200, lead) : path === '/api/control' ? answer() : undefined) });
  await ui.settled();
  ui.byId('leads-q').value = '030 0000001';
  ui.run('searchLeads(true)');
  await ui.settled();
  await ui.settled();
  assert.deepEqual(ui.sent, [{ q: '030 0000001' }]);
  assert.ok(!ui.fetched.some((path) => path.includes('0000001') && path.startsWith('/api/leads')));

  await ui.run("openLead('recTESTLEAD000001')");
  await ui.run('fetchChain');
  assert.match(textOf(ui.byId('lead-origin')), /indeed.*TEST Anzeige.*Teststadt/);
  assert.match(ui.byId('lead-edit-sub').textContent, /In der Prüfung abgelehnt/);
  assert.equal(ui.byId('lead-edit-phone').attributes.placeholder, 'vorhanden');
  assert.equal(ui.byId('lead-unlock').hidden, false);
  // Nichts ausgefüllt: keine Anfrage.
  await ui.run("changeLead('lead_update')");
  assert.equal(ui.sent.length, 1);
  ui.byId('lead-edit-phone').value = '030 0000002';
  await ui.run("changeLead('lead_update')");
  assert.deepEqual(ui.sent[1], { action: 'lead_update', id: lead.id, seen: lead.version, values: { Telefon: '030 0000002' }, confirm: true });
  assert.equal(ui.byId('lead-edit-phone').value, '');
  assert.match(textOf(ui.byId('lead-edit-status')), /Gespeichert/);

  // Beim Speichern sind die Felder gesperrt; wechselt der Lead inzwischen, steht das Ergebnis nicht beim neuen.
  ui.byId('lead-edit-phone').value = '030 0000004';
  const saving = ui.run("changeLead('lead_update')");
  assert.deepEqual(['lead-edit-phone', 'lead-new-phone'].map((id) => ui.byId(id).disabled), [true, true]);
  ui.run("Object.assign(leadEdit, { id: 'recTESTLEAD000009', message: null })");
  await saving;
  assert.equal(textOf(ui.byId('lead-edit-status')), '');
  assert.deepEqual(['lead-edit-phone', 'lead-new-phone'].map((id) => ui.byId(id).disabled), [false, false]);
  ui.run("leadEdit.id = 'recTESTLEAD000001'");

  // Zwei Klicks auf „Anlegen“: Während der erste läuft, geht kein zweiter ab.
  answer = () => jsonResponse(409, { ok: false, status: 409, code: 'lead_duplicate', leads: ['recTESTLEAD000002'] });
  ui.byId('lead-new-company').value = 'TEST Beispiel AG';
  ui.byId('lead-new-phone').value = '030 0000003';
  await ui.run('Promise.all([createLead(), createLead()])');
  assert.equal(ui.sent.filter((body) => body.action === 'lead_create').length, 1);
  assert.match(textOf(ui.byId('lead-new-status')), /Es gibt schon einen Lead.*Vorhandenen Lead öffnen/);
  // Automatisches Neuzeichnen: derselbe Knopf bleibt stehen (Fokus) und die Meldung wird nicht neu vorgelesen.
  const openExisting = ui.byId('lead-new-status').children[2];
  ui.run('drawLeadEdit()');
  assert.ok(openExisting && ui.byId('lead-new-status').children[2] === openExisting);
  assert.equal(ui.byId('lead-new-company').value, 'TEST Beispiel AG'); // Eingabe bleibt zum Korrigieren stehen
  assert.deepEqual(ui.errors, []);
});

test('Übersicht: nach einem gelungenen Neuzeichnen (Sprachwechsel) verschwindet die Meldung zum Zeichenfehler', async () => {
  await withoutUnhandled(async () => {
    const ui = boot();
    await ui.settled();
    const good = ui.run('JSON.stringify(state.data)') as string;
    const broken = JSON.parse(good);
    broken.lines = { configured: 1 };
    broken.queue = null;
    ui.respondWith((path) => (path.startsWith('/api/summary') ? jsonResponse(200, broken) : undefined));
    await ui.run('load(LOAD_NOW)');
    assert.ok(ui.banners().includes('Seite nicht vollständig dargestellt.'), ui.banners());
    // Dieselbe Ansicht mit zeichenbaren Daten, ohne neuen Abruf: Der Sprachwechsel zeichnet neu.
    ui.run(`state.data = ${good}`);
    ui.run("setLang('en', false)");
    assert.equal(ui.run('state.overviewProblem'), null);
    ui.run("setLang('de', false)");
    assert.ok(!ui.banners().includes('Seite nicht vollständig dargestellt.'), ui.banners());
  });
});

test('Termine: Seite lädt Termine und Follow-ups und zeigt das Formular', async () => {
  const ui = boot({ hash: '#schedule' });
  await ui.settled();
  assert.deepEqual(ui.errors, []);
  assert.equal(ui.byId('page-schedule').hidden, false);
  assert.ok(ui.fetched.some((path) => path.startsWith('/api/schedule?scope=')), ui.fetched.join(' '));
  assert.ok(textOf(ui.byId('schedule-appointments')).includes('Keine Termine.'), textOf(ui.byId('schedule-appointments')));
  assert.ok(textOf(ui.byId('schedule-followups')).includes('Keine Follow-ups.'), textOf(ui.byId('schedule-followups')));
});

// ---- Seite „Anrufzeiten und Leitungen“ (#846) ----

test('Anrufzeiten und Leitungen: getippte Werte überstehen den Takt, das Fenster geht als Paar, conflict zeigt den neuen Stand', async () => {
  const entry = (key: string, value: string, state = 'ok') => ({ key, state, value });
  let response = {
    page: 'settings', scope: 'all', dataAt: START.toISOString(), truncated: [], writable: true, viewer: 'denis@example.com', source: { ok: true, stale: false, code: '', status: 0 },
    settings: [entry('call_days', '1,2,3,4,5'), entry('call_window_start', '9:00'), entry('call_window_end', '17:00'), entry('sperrtage', ''), entry('max_parallel_calls', '1'), entry('max_attempts', '', 'missing')],
  };
  const ui = boot({ hash: '#settings', respond: (path) => (path.startsWith('/api/settings') ? jsonResponse(200, response) : undefined) });
  await ui.settled();
  const text = () => textOf(ui.byId('settings-rows'));
  assert.equal(ui.byId('page-settings').hidden, false);
  assert.ok(text().includes('Zeile „max_attempts“') && !ui.run("$('settings-save-max_attempts').textContent"), text());
  assert.equal(ui.byId('settings-call_window_start').value, '09:00');
  ui.run('var sent = []; var answer = { key: "control.done" }; postControl = async (body) => { sent.push(JSON.stringify(body)); return answer; };');
  const type = (id: string, value: string) => { const input = ui.byId(id); input.value = value; for (const listener of input.listeners.input) listener(); };

  type('settings-call_window_end', '16:00');
  const input = ui.byId('settings-call_window_end');
  ui.run('load()');
  await ui.settled();
  assert.equal(ui.byId('settings-call_window_end'), input, 'gleicher Stand: das Feld bleibt samt Fokus stehen');
  ui.run('answer = { key: "control.failed", params: { code: "window_order_invalid" } }');
  const button = ui.byId('settings-save-call_window_start');
  button.focus();
  button.click();
  button.click();
  assert.deepEqual([ui.byId('settings-status').textContent, button.disabled], ['Wird gespeichert …', false]);
  await ui.settled();
  assert.equal(ui.run('sent.length'), 1, 'ein zweiter Klick während des Speicherns zählt nicht');
  assert.equal(ui.byId('settings-save-call_window_start'), button, 'nach einer Ablehnung bleibt der Knopf samt Fokus stehen');
  // Airtable: 9:00. Gesendet wird die Schreibweise, die der echte Worker annimmt; `seen` bleibt der Rohwert.
  assert.equal(typeof parseSettingsAction({ ...JSON.parse(ui.run('sent[0]')), confirm: true }), 'object');
  assert.deepEqual(JSON.parse(ui.run('sent[0]')), { action: 'settings_save', values: { call_window_start: '09:00', call_window_end: '16:00' }, seen: { call_window_start: '9:00', call_window_end: '17:00' } });
  assert.ok(ui.byId('settings-status').textContent.includes('mindestens 17 Minuten'));
  assert.equal(ui.byId('settings-call_window_end').value, '16:00', 'nach einer Ablehnung bleibt das Getippte stehen');

  response = { ...response, settings: response.settings.map((s) => (s.key === 'call_window_end' ? { ...s, value: '15:00' } : s)) };
  ui.run('answer = { key: "control.failed", params: { code: "conflict" } }');
  ui.byId('settings-save-call_window_start').click();
  await ui.settled();
  assert.ok(ui.byId('settings-status').textContent.includes('inzwischen geändert'));
  assert.equal(ui.byId('settings-call_window_end').value, '15:00');
  assert.notEqual(ui.byId('settings-save-call_window_start'), button);
  assert.equal(ui.run("document.activeElement === $('settings-save-call_window_start')"), true, 'der neu gezeichnete Knopf hat den Fokus');

  ui.run('answer = { key: "control.done" }');
  type('settings-max_parallel_calls', '2');
  ui.byId('settings-save-max_parallel_calls').click();
  await ui.settled();
  assert.deepEqual(JSON.parse(ui.run('sent.at(-1)')), { action: 'max_parallel_calls', value: 2, seen: '1' });
  // Die Meldung gilt nur bis zur nächsten Eingabe oder bis zum Seitenwechsel.
  assert.equal(ui.byId('settings-status').textContent, 'Gespeichert und protokolliert.');
  type('settings-sperrtage', '2027-01-04');
  ui.run('window.confirm = () => false');
  ui.byId('settings-save-sperrtage').click();
  assert.equal(ui.byId('settings-status').textContent, 'Neue Werte gelten ab dem nächsten Lauf des Dispatchers.');
  assert.equal(ui.byId('settings-sperrtage').value, '2027-01-04');
  ui.run('view.settingsMessage = { key: "control.done" }');
  ui.goto('#overview');
  assert.equal(ui.run('view.settingsMessage'), null);
  await ui.settled();
  assert.deepEqual(ui.errors, []);
});

// --- Diagnose von OpenCode am Eintrag (#844) ---

test('Fehler und Alerts zeigt die Diagnose an der Zeile, als Text und mit Link auf den Vorschlag', async () => {
  const at = START.toISOString();
  const orders = { 'wh-a-1-f': { key: 'error:recTESTERR1', level: 'error', system: 'TEST', link: '', times: [at], openedAt: at, claimedAt: at, diagnosis: { at, text: 'TEST Ursache <b>im Code</b>', run: '4711' } } };
  const ledger = new EngineerLedger({ storage: { get: async () => JSON.stringify(orders), put: async () => {} } });
  const ui = boot({ hash: '#alerts', env: {
    ENGINEER_DIAGNOSIS_SECRET: 'TEST-DIAGNOSIS-SECRET', ENGINEER_LEDGER: { idFromName: (n: string) => n, get: () => ({ fetch: (i: string, init?: RequestInit) => ledger.fetch(new Request(i, init)) }) },
  } });
  await ui.settled();
  assert.match(textOf(ui.byId('alerts-open')), /TEST Dispatch-Fehler.*Diagnose von OpenCode.*TEST Ursache <b>im Code<\/b>.*Vorschlag auf GitHub suchen/);
  const link = ui.byId('alerts-open').querySelectorAll('a').find((a: any) => a.attributes.href?.includes('4711'));
  assert.equal(link.attributes.href, 'https://github.com/dsactivi-2/StepSales_v2/pulls?q=is%3Apr%20head%3Adiagnose%2F4711');

  const off = boot({ hash: '#alerts' });
  await off.settled();
  assert.doesNotMatch(textOf(off.byId('alerts-open')), /OpenCode/);
  assert.deepEqual([...ui.errors, ...off.errors], []);
});

// ---- Hinweis auf offene wichtige Fehler, auf jeder Seite (#895) ----

test('Hinweis auf offene Fehler: steht außerhalb der Seiten, bleibt bei Seitenwechsel und Ausfall, geht erst bei null', async () => {
  const html = read('index.html');
  assert.ok(html.indexOf('id="open-alarms" href="#alerts"') < html.indexOf('<main id="content"'));
  const ui = boot();
  await ui.settled();
  const link = ui.byId('open-alarms');
  assert.equal(link.hidden, false);
  assert.match(link.textContent, /^Wichtige Fehler nicht erledigt: \d+/);
  const before = link.textContent;
  ui.respondWith((path) => (path.startsWith('/api/leads') ? jsonResponse(502, { source: { ok: false, stale: false, code: 'unreachable', status: 0 } }) : undefined));
  ui.goto('#leads');
  await ui.settled();
  assert.deepEqual([link.hidden, link.textContent], [false, before]);
  ui.run('takeAlarms({ alarms: { critical: 1, error: 0, watch: 2, partial: true } })');
  assert.match(link.textContent, /mindestens 3|3\+|≥/);
  ui.run('takeAlarms({ alarms: { critical: 0, error: 0, watch: null, partial: false } })');
  assert.equal(link.hidden, false); // Speicher nicht lesbar: letzte Zahl des Wächters gilt weiter
  ui.run("setLang('en', false)");
  assert.match(link.textContent, /^Important errors not resolved: 2/);
  ui.run('takeAlarms({ alarms: { critical: 0, error: 0, watch: 0, partial: false } })');
  assert.deepEqual([link.hidden, link.textContent], [true, '']);
  assert.deepEqual(ui.errors, []);
});

test('Hinweis auf offene Fehler: „Anrufzeiten“ direkt geöffnet fragt einmal nach, nicht in jedem Takt', async () => {
  const ui = boot({ hash: '#settings' });
  await ui.settled();
  await ui.run('fetchChain');
  assert.equal(ui.byId('open-alarms').hidden, false);
  ui.run('load()');
  await ui.run('fetchChain');
  assert.equal(ui.fetched.filter((path) => path.startsWith('/api/summary')).length, 1);
});
