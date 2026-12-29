// Neues Design (#826): Navigation nach Bereichen, Stopp-Knopf auf jeder Seite,
// lesbare Beschriftungen ohne Config-Schlüssel, Karten statt Tabellen am Handy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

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
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /:root\[data-theme="dark"\]/);
  // Der dunkle Hover des Stopp-Knopfs gilt nur im dunklen Design, nicht im hellen Systemdesign.
  assert.ok(!/^:root:not\(\[data-theme="light"\]\) \.button-stop:hover\s*\{/m.test(css));
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \.button-stop:hover/);
  assert.match(css, /:root\[data-theme="dark"\] \.button-stop:hover/);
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
