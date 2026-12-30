// Neues Design (#826): Navigation nach Bereichen, Stopp-Knopf auf jeder Seite,
// lesbare Beschriftungen ohne Config-Schlüssel, Karten statt Tabellen am Handy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { handle } from '../src/index.ts';
import { makeEnv, makeKeys } from './helpers.ts';

await import('../public/i18n.js');
const I18N = (globalThis as any).STEPSALES_I18N as Record<string, Record<string, string>>;
const read = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

test('Navigation ist nach Bereichen geordnet; Bereiche ohne fertige Funktion bleiben aus', () => {
  const html = read('index.html');
  const nav = /<nav class="pages"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
  const groups = [...nav.matchAll(/data-i18n="nav\.group\.([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(groups, ['start', 'sales', 'talks', 'reports', 'settings', 'tech']);
  for (const key of ['nav.group.start', 'nav.group.sales', 'nav.group.talks', 'nav.group.reports', 'nav.group.settings', 'nav.group.tech']) {
    for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang][key], `${lang}:${key}`);
  }
  // Am Handy: fünf Bereiche unten, Unterpunkte für Verkauf und Technik darüber.
  for (const area of ['start', 'sales', 'talks', 'reports', 'settings', 'tech']) assert.ok(html.includes(`data-area="${area}"`), area);
  for (const page of ['campaigns', 'leads', 'schedule', 'pricing', 'texts', 'settings', 'scraping', 'alerts', 'jobgroups', 'setup']) assert.ok(html.includes(`data-subpage="${page}"`), page);
  for (const key of ['nav.start', 'nav.sales', 'nav.talks', 'nav.reports', 'nav.pricing', 'nav.texts', 'nav.tech', 'nav.areas', 'nav.skip']) {
    for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang][key], `${lang}:${key}`);
  }
  const pages = read('pages.js');
  assert.ok(pages.includes("const PAGE_AREA = { overview: 'start', campaigns: 'sales', leads: 'sales', schedule: 'sales', pricing: 'sales', calls: 'talks', evaluation: 'reports', texts: 'settings', settings: 'settings', scraping: 'tech', alerts: 'tech', jobgroups: 'tech', setup: 'tech' };"));
  assert.ok(pages.includes('bottom-nav a') && pages.includes('subnav-sales') && pages.includes('subnav-tech'));
});

test('„Anrufe stoppen“ steht in der Kopfzeile auf jeder Seite, die volle Steuerung nur auf der Startseite', () => {
  const html = read('index.html');
  const contentStart = html.indexOf('<main id="content"');
  const campaignsStart = html.indexOf('<main id="page-campaigns"');
  const control = html.indexOf('id="control-card"');
  const stop = html.indexOf('id="stop-calls"');
  assert.ok(stop > 0 && stop < contentStart, 'Stopp-Knopf steht vor allen Seiten');
  assert.ok(contentStart > 0 && control > contentStart && control < campaignsStart, 'Steuerung steht nur in der Startseite');
  const head = html.slice(0, contentStart);
  assert.ok(head.includes('data-i18n="control.stopNow"'));
  assert.ok(!head.includes('id="control-card"'));
  for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang]['control.stopNow'].length > 3);
  const app = read('app.js');
  assert.ok(app.includes("$('stop-calls').addEventListener('click'"));
  assert.ok(app.includes("action: 'dial_enabled', value: false"));
  assert.ok(app.includes('function syncStopButton()'));
});

test('die Startseite zeigt Zustand, Braucht dich und Zahlen von heute', () => {
  const html = read('index.html');
  assert.ok(html.includes('id="start-summary"') && html.includes('data-i18n="start.today"') && html.includes('id="needs-card"'));
  const app = read('app.js');
  for (const key of ['start.summary.ready', 'start.summary.stopped', 'start.summary.config_error', 'start.summary.outside_window', 'start.summary.unknown', 'start.errorsHint', 'needs.title', 'needs.empty', 'needs.sub', 'needs.subNone', 'needs.inreview', 'needs.inreviewNote', 'needs.blocked', 'needs.blockedNote', 'needs.errors', 'needs.errorsNote', 'needs.proposals', 'needs.proposalsNote', 'needs.actionReview', 'needs.actionAlerts', 'needs.actionProposals', 'needs.submissions', 'needs.submissionsNote', 'needs.actionSubmissions', 'start.eyebrow', 'start.more']) {
    for (const lang of ['de', 'en', 'bs']) assert.ok(I18N[lang][key], `${lang}:${key}`);
  }
  assert.ok(app.includes('function renderStartSummary(d)'));
  assert.ok(app.includes('setText(\'start-summary\''));
  assert.ok(app.includes('function renderNeeds(d)') && app.includes('function jumpTo(id)'));
  assert.ok(app.includes('renderNeeds(d);'));
  assert.ok(app.includes('drawNeeds();'));
});

test('keine Config-Schlüssel in Beschriftungen oder Meldungen', () => {
  const keys = ['mode.title', 'control.dial', 'control.hormones', 'control.lines', 'control.stopNow', 'budget.sub', 'budget.level.noBudget', 'cost.noRates', 'testonly.test_mode', 'testonly.no_caller_id'];
  for (const lang of ['de', 'en', 'bs']) {
    for (const key of keys) {
      assert.ok(I18N[lang][key], `${lang}:${key}`);
      assert.ok(!/(Config|_)/.test(I18N[lang][key]), `${lang}:${key}: ${I18N[lang][key]}`);
    }
    for (const [key, text] of Object.entries(I18N[lang])) {
      assert.ok(!/\b(dial_enabled|hormones_enabled|max_parallel_calls|budget_warnstufen_prozent|call_days|sperrtage|anzeigenummer|test_mode|livekit_api_key|livekit_http_url)\b/.test(text), `${lang}:${key}: ${text}`);
    }
  }
  // Die Meldung zum doppelten Schlüssel bleibt wortgleich (Test in client-errors.test.ts).
  assert.equal(I18N.de['control.partial'], 'Nur zum Teil ausgeschaltet: Der Schlüssel steht mehrfach in Config und nicht jede Zeile ist aus. Bitte „Ausschalten“ noch einmal drücken und Config prüfen.');
});

/** Inhalt eines @media-Blocks; so kann keine Regel außerhalb des Blocks den Test bestehen. */
function mediaBlock(css: string, query: string): string {
  const start = css.indexOf(`@media (${query}) {`);
  assert.ok(start >= 0, `@media (${query}) fehlt`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  assert.fail(`@media (${query}) ist nicht geschlossen`);
}

test('am Handy liegt die Navigation unten, Tabellen werden zu Karten, hell und dunkel sind gepflegt', () => {
  const css = read('styles.css');
  const mobile = mediaBlock(css, 'max-width: 900px');
  // Prüft je Regel den Selektor und die Erklärung im selben Block; [\s\S]*? darf nicht in eine spätere Regel springen.
  const hasRule = (selector: string, declaration: RegExp) => [...mobile.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .some(([, selectors, body]) => selectors.split(',').some((part) => part.trim() === selector) && declaration.test(body));
  // Jede Erklärung beginnt an einer Deklarationsgrenze; sonst würde „bottom: 0“ auch auf „margin-bottom: 0“ passen.
  assert.ok(hasRule('.bottom-nav', /(?:^|;)\s*position:\s*fixed;[\s\S]*?(?:^|;)\s*bottom:\s*0;/), '.bottom-nav muss im 900px-Block fest unten stehen');
  assert.ok(hasRule('table[data-cards="true"]', /(?:^|;)\s*display:\s*block;/), 'table[data-cards="true"] muss im 900px-Block display: block setzen');
  assert.ok(hasRule('.table-wrap', /(?:^|;)\s*overflow-x:\s*visible;/), '.table-wrap muss im 900px-Block overflow-x: visible setzen');
  // Ohne eigene Wahl gilt die Standardansicht, auch auf einem dunkel eingestellten Gerät (Vorgabe Denis, 2026-12-29).
  assert.ok(!css.includes('prefers-color-scheme'));
  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /\.skip-link/);
  const html = read('index.html');
  assert.ok(html.includes('class="skip-link" id="skip-link" href="#workspace"'));
  assert.ok(html.includes('class="workspace" id="workspace" tabindex="-1"'));
  assert.ok(html.includes('id="stop-status"'));
  assert.ok(!/\son[a-z]+\s*=/.test(html), 'keine Inline-Ereignisse (CSP und Tastatur)');
  const app = read('app.js');
  const pages = read('pages.js');
  assert.ok(app.includes('function labelTables()') && app.includes('labelTables();'));
  assert.ok(app.includes("table.dataset.cards = 'true'"));
  assert.ok(app.includes('function renderStopStatus()') && app.includes('renderStopStatus();'));
  assert.ok(app.includes('state.control.writable === false'));
  // Der Sprung setzt den Fokus auf den Abschnitt, nicht auf den ersten Knopf darin.
  const jump = /function jumpTo\(id\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? '';
  assert.ok(jump.includes('target.setAttribute(\'tabindex\', \'-1\')') && !jump.includes("querySelector('button"));
  assert.ok(pages.includes("if (typeof labelTables === 'function') labelTables();"));
  // Ein Tipp auf den aktiven Bereich bleibt auf der offenen Unterseite.
  assert.ok(pages.includes('const AREA_HOME =') && pages.includes("link.setAttribute('href', `#${view.page}`)"));
  // Die Fehlertabelle des Imports bekommt am Handy ebenfalls Kartenbeschriftungen.
  assert.ok(read('import.js').includes("if (typeof labelTables === 'function') labelTables();"));
});

test('Wörter brechen in Tabellen nicht mitten im Wort, und die Prüfliste zeigt alle Spalten (#180)', () => {
  const css = read('styles.css');
  // anywhere verkleinert die Mindestbreite der Spalte, break-word nicht. Nur ab 901 px, weil dort .table-wrap scrollt.
  assert.match(mediaBlock(css, 'min-width: 901px'), /\.table-wrap td, \.table-wrap \.badge \{ overflow-wrap: break-word; \}/);
  // Karten am Handy und Tabellen ohne .table-wrap: Lange IDs dürfen weiter überall brechen, sonst wird die Seite breiter.
  assert.match(css, /\ntd \{[^}]*overflow-wrap: anywhere;/);
  // Eine spätere, gleich starke Regel würde break-word am Desktop wieder aufheben.
  assert.doesNotMatch(css, /\ntd\.wide \{[^}]*overflow-wrap/);
  const th = /\nth \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.ok(th && !th.includes('nowrap'), 'Spaltenköpfe dürfen zwischen Wörtern umbrechen');
  assert.match(css, /\n#needs-tables \{ grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 640px\), 1fr\)\); \}/);
  assert.match(mediaBlock(css, 'max-width: 900px'), /\.bottom-nav \{[^}]*grid-template-columns: repeat\(6, auto\);/);
});

/** Farbrollen eines :root-Blocks als RGB; kennt nur Hex, white und color-mix aus zwei solchen Farben. */
function roles(css: string, selector: string): Record<string, number[]> {
  const body = css.slice(css.indexOf(`\n${selector} {`)).split('}')[0];
  const rgb = (value: string): number[] => {
    const hex = value === 'white' ? 'ffffff' : value.slice(1);
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  };
  const out: Record<string, number[]> = {};
  for (const [, name, value] of body.matchAll(/--([a-z0-9-]+): ([^;]+);/g)) {
    const mix = /^color-mix\(in srgb, (#[0-9a-f]{6}|white) (\d+)%, (#[0-9a-f]{6}|white)\)$/.exec(value);
    if (mix) out[name] = rgb(mix[1]).map((c, k) => (c * Number(mix[2]) + rgb(mix[3])[k] * (100 - Number(mix[2]))) / 100);
    else if (/^#[0-9a-f]{6}$/.test(value)) out[name] = rgb(value);
  }
  return out;
}
const luminance = (c: number[]) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, k) => sum + v * [0.2126, 0.7152, 0.0722][k], 0);
const contrast = (a: number[], b: number[]) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('Farben aus CI-Desings: Schrift hat hell und dunkel mindestens 4,5:1', () => {
  const css = read('styles.css');
  const light = roles(css, ':root');
  assert.deepEqual(['plane', 'surface', 'series-wash', 'border'].map((name) => light[name].map(Math.round)), [[194, 220, 228], [239, 246, 248], [215, 232, 237], [166, 204, 216]]);
  const pairs = [['text', 'plane'], ['text', 'surface'], ['text', 'surface-2'], ['text', 'series-wash'], ['text-2', 'plane'], ['text-2', 'surface'], ['text-2', 'surface-2'],
    ['series', 'surface'], ['series', 'series-wash'], ['serious', 'surface'], ['on-series', 'series'], ['on-accent', 'accent'],
    ['on-status', 'good'], ['on-status', 'critical'], ['on-status', 'critical-hover'], ['on-warning', 'warning'], ['on-serious', 'serious']];
  for (const [theme, set] of Object.entries({ hell: light, dunkel: { ...light, ...roles(css, ':root[data-theme="dark"]') } })) {
    for (const [front, back] of pairs) assert.ok(contrast(set[front], set[back]) >= 4.5, `${theme}: ${front} auf ${back} ${contrast(set[front], set[back]).toFixed(2)}`);
  }
});

test('Schriften liegen samt Lizenz im Projekt, und der Server erlaubt sie', async () => {
  const css = read('styles.css');
  const fonts = [...css.matchAll(/url\("(\/fonts\/[a-z-]+)\.woff2"\)/g)].map((m) => m[1]);
  assert.equal(fonts.length, 3);
  for (const font of fonts) {
    assert.equal(readFileSync(new URL(`../public${font}.woff2`, import.meta.url)).subarray(0, 4).toString(), 'wOF2');
    assert.match(read(`${font.slice(1)}-LICENSE.txt`), /SIL OPEN FONT LICENSE/i);
  }
  const keys = await makeKeys();
  const page = await handle(new Request('https://dashboard.example.com/', { headers: { 'Cf-Access-Jwt-Assertion': await keys.sign() } }), makeEnv().env, { keyResolver: keys.resolver });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('Content-Security-Policy') ?? '', /; font-src 'self';/);
  // Diese Schriften haben kein č, ć, đ, š, ž.
  assert.match(css, /:root:lang\(bs\) \{\s*--font: system-ui/);
});

test('Hauptaktion reagiert auf die Maus, Icons erscheinen auch in Browsern ohne „mask“', () => {
  const css = read('styles.css');
  assert.match(css, /\.need:first-child \.button:hover \{ background:/);
  assert.match(css, /-webkit-mask: var\(--icon\)[^;]*;\s*mask: var\(--icon\)/);
});
