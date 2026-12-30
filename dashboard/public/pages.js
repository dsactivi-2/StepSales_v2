// Seiten Kampagnen, Leads, Scraping, Fehler und Alerts (#222), Berufsgruppen (#284) und Gespräche (#483). Wird vor app.js geladen und benutzt
// dessen Helfer (t, el, fill, badge, int …) erst beim Aufruf. Liest /api/campaigns, /api/leads, /api/lead,
// /api/scraping, /api/alerts, /api/jobgroups, /api/calls und /api/transcript. Alle Werte aus den Antworten gehen über textContent in die Seite, nie als HTML.
'use strict';

const PAGES = ['overview', 'campaigns', 'leads', 'schedule', 'pricing', 'calls', 'evaluation', 'texts', 'settings', 'scraping', 'alerts', 'jobgroups', 'setup'];
// Bereiche der neuen Navigation (#826): Seiten werden logisch geordnet, ohne ihre Adressen zu ändern.
const PAGE_AREA = { overview: 'start', campaigns: 'sales', leads: 'sales', schedule: 'sales', pricing: 'sales', calls: 'talks', evaluation: 'reports', texts: 'settings', settings: 'settings', scraping: 'tech', alerts: 'tech', jobgroups: 'tech', setup: 'tech' };
const AREA_PAGES = { sales: ['campaigns', 'leads', 'schedule', 'pricing'], settings: ['texts', 'settings'], tech: ['scraping', 'alerts', 'jobgroups', 'setup'] };
const AREA_HOME = { start: 'overview', sales: 'campaigns', talks: 'calls', reports: 'evaluation', settings: 'texts', tech: 'alerts' };
const PHASE_BADGE = {
  running: ['good', '✓'], test_running: ['warning', '!'], draft: ['neutral', '○'], paused: ['neutral', '⏸'], finished: ['neutral', '■'],
  no_legal_basis: ['critical', '✕'], no_start: ['serious', '?'], not_started: ['neutral', '…'], ended: ['neutral', '■'], unknown: ['serious', '?'],
};
const RUN_BADGE = { succeeded: ['good', '✓'], partial: ['warning', '!'], failed: ['critical', '✕'], running: ['neutral', '…'] };
const PROPOSAL_BADGE = { vorgeschlagen: ['warning', '!'], angenommen: ['good', '✓'], abgelehnt: ['neutral', '✕'], verfallen: ['neutral', '…'], umgesetzt: ['good', '●'] };
const SETUP_BADGE = { ok: ['good', '✓'], not_configured: ['warning', '!'], no_chat: ['warning', '!'], rate_limit: ['warning', '!'], unverifiable: ['neutral', '?'] };
const SETUP_NAME = { airtable: 'Airtable', n8n: 'n8n', livekit: 'LiveKit', stripe: 'Stripe', apify: 'Apify', telegram: 'Telegram', r2: 'Cloudflare R2', langfuse: 'Langfuse' };
const SEARCH_DELAY_MS = 350;

// Zustand der Seiten: Antworten je Seite, Suche der Seite „Leads“, geöffnete Historie.
const view = {
  page: 'overview', data: {}, query: { q: '', status: '', campaign: '' }, detailId: '', detail: null, detailError: '', detailScope: '', searchTimer: null, pending: null, problem: null,
  // Seite „Gespräche“: geöffnetes Transkript (Record-ID des Anrufs), seine Antwort, Fehlertext, Filter beim Öffnen.
  transcriptId: '', transcript: null, transcriptError: '', transcriptScope: '',
  // Alarmzentrale: Eintrag aus #alerts?entry=…, zu dem schon einmal gescrollt wurde (#829).
  focusedEntry: '',
  // Auswertung (#834): gewählter Monat JJJJ-MM; leer = laufender Monat in der Zeitzone der Daten.
  evaluationMonth: '',
  // Auswertung (#837): Anrufliste hinter einer Zahl und geöffneter Anruf (Details).
  evaluationDrill: null, evaluationDrillKey: '', evaluationCallId: '', evaluationCall: null, evaluationCallError: '',
  // Seite Preise und Ablauf (#840): Meldung und Sperre während einer Preisänderung.
  pricingMessage: null, pricingBusy: false,
  // Texte (#839): gewählte Art und Zeile, gemerktes Formular, Meldung und Sperre während einer Änderung.
  textsKind: 'leitfaden', textsId: '', textsFormKey: '', textsFormFields: null, textsFormVersion: '', textsMessage: null, textsBusy: false,
  // Anrufzeiten und Leitungen (#846): getippte, noch nicht gespeicherte Werte je Schlüssel, Meldung, Sperre, gezeichneter Stand.
  settingsDraft: {}, settingsMessage: null, settingsBusy: false, settingsDrawn: '',
};
/** Kennzeichen, mit dem die Warteschlange load() in app.js wirklich laufen lässt. */
const LOAD_NOW = Symbol('load-now');

const pageFromHash = () => {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  return PAGES.includes(name) ? name : 'overview';
};
/** Eintrag der Alarmzentrale aus einer Adresse wie #alerts?entry=w-… (#829). */
const entryFromHash = () => {
  const hash = location.hash.replace(/^#\/?/, '');
  const query = hash.indexOf('?') >= 0 ? hash.slice(hash.indexOf('?') + 1) : '';
  const match = /(?:^|&)entry=([^&]+)/.exec(query);
  if (!match) return '';
  try { return decodeURIComponent(match[1]); } catch { return ''; }
};
const pageView = (page) => $(page === 'overview' ? 'content' : `page-${page}`);
const pageData = (page) => (page === 'overview' ? state.data : view.data[page]);

function pageUrl(page) {
  const params = new URLSearchParams({ scope: state.scope });
  if (page === 'leads') for (const [key, value] of Object.entries(view.query)) if (value && key !== 'q') params.set(key, value); // q: postLeadSearch (#832)
  if (page === 'evaluation' && view.evaluationMonth) params.set('month', view.evaluationMonth);
  return `/api/${page}?${params}`;
}

// Nie zwei Abrufe gleichzeitig: jeder kann eine Kette von Airtable-Anfragen auslösen.
let fetchChain = Promise.resolve();
const queued = (job) => {
  fetchChain = fetchChain.then(job, job);
  return fetchChain;
};

/** Einstieg für load() aus app.js: reiht den Abruf der offenen Seite ein; weitere Wünsche fallen mit dem wartenden zusammen. */
function queueLoad() {
  if (!view.pending) {
    view.pending = queued(async () => {
      view.pending = null;
      if (view.page !== 'overview') return loadPage(view.page);
      try {
        await load(LOAD_NOW);
      } finally {
        // Wurde während des Abrufs die Seite gewechselt, hat load() die Übersicht trotzdem eingeblendet.
        if (view.page !== 'overview') syncViews();
      }
    });
  }
  return view.pending;
}

/**
 * Zeichnet die Hinweise neu: die allgemeinen aus app.js und davor die Meldung der offenen Seite (view.problem),
 * falls es eine gibt. Wie überall gehen die Texte über textContent in die Seite, nie als HTML.
 */
function pageBanners(data, fetchErrorKey) {
  renderBanners(data, fetchErrorKey);
  const problem = view.problem;
  if (problem) $('banners').prepend(banner('critical', t(problem.title), t(problem.text, problem.params)));
}

/**
 * Meldung für eine Antwort, die weder die Seite noch eine Airtable-Meldung (source) enthält: zum Beispiel
 * 400, 404 oder eine unerwartete 500. Aus dem Körper geht nur ein Fehlercode in die Meldung, und nur, wenn er
 * wie ein Code aussieht (Kleinbuchstaben und Unterstrich); alles andere bleibt draußen.
 */
function responseProblem(status, body) {
  const code = typeof body.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? body.error : '';
  return { title: 'page.errorTitle', text: 'page.errorText', params: { detail: code ? `${status}, ${code}` : String(status) } };
}

/**
 * Zeichnet eine Seite und fängt einen Fehler dabei ab: Er ist kein Netzfehler. Die Seite bekommt eine eigene
 * Meldung, der Fehler selbst steht in der Konsole. Liefert, ob das Zeichnen gelungen ist.
 */
function drawPage(page, data) {
  try {
    renderPage(page, data);
    // Eine Meldung aus einem früheren, gescheiterten Zeichnen gilt nicht mehr; die zu einer Fehlerantwort bleibt.
    if (view.problem && view.problem.title === 'page.renderTitle') view.problem = null;
    return true;
  } catch (error) {
    console.error('renderPage', page, error);
    view.problem = { title: 'page.renderTitle', text: 'page.renderText', params: {} };
    return false;
  }
}

/** Lädt eine der Seiten; gleicher Ablauf wie load() in app.js für die Übersicht. */
async function loadPage(page) {
  const box = pageView(page);
  box.classList.add('loading');
  $('refresh').disabled = true;
  state.fetchError = '';
  view.problem = null;
  let response = null;
  let alarmsMissing = false;
  try {
    if (page === 'leads' && view.query.q && typeof postLeadSearch === 'function') response = await postLeadSearch(pageUrl(page), view.query.q);
    else response = await fetch(pageUrl(page), { redirect: 'manual', cache: 'no-store' });
  } catch {
    state.fetchError = 'banner.server'; // nur hier: der Server hat nicht geantwortet
  }
  // Ist die Access-Sitzung abgelaufen, antwortet Cloudflare mit einer Weiterleitung zur Anmeldung.
  if (response && (response.type === 'opaqueredirect' || response.status === 401 || response.status === 403)) {
    state.fetchError = 'banner.session';
  } else if (response) {
    let data = null;
    try {
      data = await response.json();
    } catch { /* Antwort ohne JSON, zum Beispiel eine 500 als Text: unten als Fehlerantwort gemeldet */ }
    if (!data || typeof data !== 'object') data = {};
    if (data.viewer) state.viewer = data.viewer;
    const complete = data.page === page;
    alarmsMissing = !takeAlarms(data) && complete;
    if (complete) view.data[page] = data;
    // Wurde inzwischen die Seite gewechselt, bleibt die Antwort gespeichert; die neue Seite lädt selbst.
    if (view.page === page) {
      if (complete) {
        state.dataAt = data.dataAt;
        drawPage(page, data);
      } else {
        if (!view.data[page]) box.hidden = true;
        // Die Fehlerantworten des Workers zu Airtable tragen source und zeigen ihre Meldung über renderBanners.
        if (!data.source) view.problem = responseProblem(response.status, data);
      }
      pageBanners(data, '');
    }
  }
  if (state.fetchError && view.page === page) pageBanners(view.data[page], state.fetchError);
  state.loaded = true;
  renderAge();
  setText('viewer', state.viewer ? t('app.viewer', { email: state.viewer }) : '');
  box.classList.remove('loading');
  $('refresh').disabled = false;
  if (alarmsMissing) await refreshAlarms();
}

// --- Helfer ----------------------------------------------------------------

/** Eintrag einer Tabelle wie PHASE_BADGE; nur eigene Schlüssel zählen ("toString" ist sonst auch einer). */
const ownOr = (map, key, fallback) => (Object.hasOwn(map, key) ? map[key] : fallback);
const phaseOf = (c) => (Object.hasOwn(PHASE_BADGE, c.phase) ? c.phase : 'unknown');

const count = (value) => (value === null || value === undefined ? '–' : int.format(value));
const usd = (value) => (value === null || value === undefined ? '–' : money(value, 'USD'));
/** Betrag in Euro; fehlt er in Airtable (null), ein Strich und nie „0 €“. */
const euro = (value) => (value === null || value === undefined ? '–' : eur.format(value));
/** Kleine Beträge je Anruf oder Lead: bis zu vier Nachkommastellen (#233). */
const usdFine = (value) => (value === null || value === undefined ? '–' : new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(value));
const dayOnly = (iso) => (iso ? utcDay(iso.slice(0, 10), { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
// Zahl hinter einer Überschrift. Bei 0 steht bewusst nichts, wie bei „Prüfliste“ und „Fehler-Log“ der Übersicht:
// die leere Liste sagt es schon in ihrer eigenen Zeile.
const inBrackets = (n) => (n ? `(${int.format(n)})` : '');
const testTag = (isTest) => (isTest ? el('span', { class: 'tag', text: t('tag.test') }) : null);
const emptyRow = (columns, text) => el('tr', {}, el('td', { colspan: String(columns), class: 'empty', text }));
const kvRows = (rows) => rows.map(([key, value]) => el('tr', {}, [el('td', { text: key }), el('td', { text: value })]));
const tile = (title, value, note) => el('article', { class: 'tile' }, [el('h2', { text: title }), el('p', { class: 'value', text: value }), el('p', { class: 'note', text: note })]);
const recordLink = (d, table, id, text) => el('a', {
  href: `${d.airtable.base}/${d.airtable.tables[table]}/${encodeURIComponent(id)}`, target: '_blank', rel: 'noopener noreferrer', text,
});

function period(start, end) {
  if (!start && !end) return t('camp.noPeriod');
  if (!start) return t('camp.until', { b: dayOnly(end) });
  return end ? t('camp.fromTo', { a: dayOnly(start), b: dayOnly(end) }) : t('camp.from', { a: dayOnly(start) });
}

function duration(seconds) {
  if (seconds === null || seconds === undefined) return '–';
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function fillSelect(id, options, selected) {
  const select = $(id);
  select.replaceChildren(...options.map(([value, text]) => el('option', { value, text })));
  select.value = options.some(([value]) => value === selected) ? selected : '';
}

// --- Kampagnen -------------------------------------------------------------

function campaignCells(c) {
  const answered = c.calls.answerRate === null ? int.format(c.calls.answered) : `${int.format(c.calls.answered)} (${pct.format(c.calls.answerRate)})`;
  return [
    el('td', { class: 'num', text: int.format(c.leads) }),
    el('td', { class: 'num', text: int.format(c.calls.total) }),
    el('td', { class: 'num', text: answered }),
    el('td', { class: 'num', text: int.format(c.offers.total) }),
    el('td', { class: 'num', text: int.format(c.payments.total) }),
  ];
}

function campaignCard(d, c) {
  const [kind, icon] = PHASE_BADGE[phaseOf(c)];
  const noOutcome = c.calls.running + c.calls.stuck;
  const rows = [
    [t('camp.row.status'), label('cstatus', c.status)],
    [t('camp.row.period'), period(c.start, c.end)],
    [t('camp.row.today'), int.format(c.callsToday)],
    [t('camp.row.dailyLimit'), c.dailyLimit === null ? t('camp.noOwnLimit') : t('camp.limitUsed', { a: int.format(c.callsTodayAll), b: int.format(c.dailyLimit) })],
    [t('camp.row.lineShare'), c.lineShare === null ? t('camp.noOwnLimit') : pct.format(c.lineShare / 100)],
    [t('camp.row.notReached'), int.format(c.calls.notReached)],
    [t('camp.row.failed'), int.format(c.calls.failed)],
    noOutcome ? [t('camp.row.noOutcome'), int.format(noOutcome)] : null,
    // Die Summen sind immer Zahlen (auch 0 bei 0 Datensätzen). Fehlt bei einem Datensatz der Betrag, sagt es die Zeile darunter.
    [t('camp.row.offersOpen'), t('camp.countSum', { n: int.format(c.offers.open), sum: euro(c.offers.openValue) })],
    [t('camp.row.paid'), t('camp.countSum', { n: int.format(c.payments.paid), sum: euro(c.payments.paidAmount) })],
    [t('camp.row.pending'), t('camp.countSum', { n: int.format(c.payments.pending), sum: euro(c.payments.pendingAmount) })],
    c.missingAmounts ? [t('camp.row.missing'), t('camp.missing', { n: int.format(c.missingAmounts) })] : null,
    ...costRows(c.costs, d.costRunsReadable !== false),
  ].filter(Boolean);
  const actions = c.actions.map((a) => el('li', { class: a.validToday ? '' : 'inactive' }, [
    a.validToday ? badge('good', '●', t('action.valid')) : badge('neutral', '○', a.active ? t('action.outside') : t('action.off')),
    document.createTextNode(` ${a.name}`),
    el('span', { class: 'muted meta', text: [a.percent === null ? '' : pct.format(a.percent / 100), a.kind ? label('akind', a.kind) : '', period(a.from, a.to)].filter(Boolean).join(' · ') }),
  ]));
  return el('article', { class: 'card' }, [
    el('h2', {}, [recordLink(d, 'campaigns', c.id, c.name || c.key || c.id), testTag(c.test)]),
    el('p', { class: 'card-sub', text: [c.key, c.priority === null ? '' : t('camp.priority', { n: int.format(c.priority) })].filter(Boolean).join(' · ') }),
    el('p', { class: 'phase' }, [badge(kind, icon, t(`phase.${phaseOf(c)}`)), el('span', { class: 'note', text: ` ${t(`phaseNote.${phaseOf(c)}`)}` })]),
    ...(typeof campaignButtons === 'function' ? [campaignButtons(d, c)].filter(Boolean) : []), // #831
    el('table', { class: 'kv' }, el('tbody', {}, kvRows(rows))),
    el('h3', { text: t('action.title') }),
    actions.length ? el('ul', { class: 'live-list' }, actions) : el('p', { class: 'note', text: t('action.none') }),
  ]);
}

// --- Kosten und Budget (#233) -------------------------------------------------

const PROVIDER_NAME = {
  livekit: () => t('budget.p.livekit'), telephony: () => t('budget.p.telephony'), openai: () => t('budget.p.openai'),
  apify: () => t('budget.p.apify'), theirstack: () => t('budget.p.theirstack'), stripe: () => t('budget.p.stripe'),
};
const BUDGET_BADGE = {
  ok: ['good', '●', () => t('budget.level.ok')],
  warn: ['warn', '▲', () => t('budget.level.warn')],
  high: ['bad', '▲', () => t('budget.level.high')],
  over: ['bad', '■', () => t('budget.level.over')],
  no_value: ['neutral', '○', () => t('budget.level.noValue')],
  no_budget: ['neutral', '○', () => t('budget.level.noBudget')],
};

function amount(value, unit) {
  if (value === null || value === undefined) return '–';
  if (unit === 'credits') return credits(value);
  return unit === 'EUR' ? euro(value) : usd(value);
}

/** „1 Credit“, „1 kredit“, sonst Mehrzahl; Regeln der Sprache aus Intl.PluralRules (bosnisch auch 21, 31 …). */
function credits(n) {
  let one = n === 1;
  try { one = new Intl.PluralRules(locale).select(n) === 'one'; } catch { /* Rückfall: nur 1 ist Einzahl */ }
  return one ? t('budget.credit', { n: int.format(n) }) : t('budget.credits', { n: int.format(n) });
}

/** Zeilen „Kosten“ einer Kampagnenkarte: je Zeile nur gemessene oder nur gerechnete Zahlen, wie im Runbook kosten-und-budget.md. */
function costRows(costs, runsReadable = true) {
  if (!costs) return [];
  const { calls, leads } = costs;
  // Ohne einen Anruf mit Dauer gibt es keine Kosten, nicht „0,00 $“.
  const callText = calls.totalUsd === null ? t('cost.noRates')
    : !calls.withDuration ? '–'
      : t('cost.calls', { sum: usdFine(calls.totalUsd), per: usdFine(calls.perCallUsd) }) + (calls.missingRates.length ? ` · ${t('cost.partial')}` : '');
  const sums = [];
  const perLead = [];
  if (leads.theirstackCredits !== null) { sums.push(credits(leads.theirstackCredits)); perLead.push(amount(leads.perLeadCredits, 'credits')); }
  if (leads.apifyUsd !== null) { sums.push(usdFine(leads.apifyUsd)); perLead.push(usdFine(leads.perLeadUsd)); }
  const leadText = (parts, none) => (!runsReadable ? t('cost.runsUnreadable')
    : !parts.length ? none : parts.join(' · ') + (leads.incomplete ? ` ${t('budget.incomplete')}` : ''));
  return [
    [t('cost.row.minutes'), calls.withDuration
      ? t('cost.minutes', { min: int.format(calls.minutes), n: int.format(calls.withDuration), total: int.format(calls.calls) }) : t('cost.noDuration')],
    [t('cost.row.calls'), callText],
    [t('cost.row.leads'), leadText(sums, t('cost.noRuns'))],
    [t('cost.row.perLead'), leadText(leads.leads ? perLead : [], '–')],
  ];
}

function renderBudget(b) {
  // Ohne Budget in der Antwort nichts Altes stehen lassen.
  if (!b) { setText('budget-sub', ''); fill('budget-rows', []); return; }
  setText('budget-sub', t('budget.sub', {
    month: utcDay(`${b.month}-01`, { month: 'long', year: 'numeric' }), a: int.format(b.thresholds[0]), b: int.format(b.thresholds[1]),
  }) + (b.partial ? ` ${t('budget.partial')}` : ''));
  fill('budget-rows', b.items.map((i) => {
    const [kind, icon, text] = ownOr(BUDGET_BADGE, i.level, BUDGET_BADGE.no_value);
    return el('tr', {}, [
      el('td', { text: ownOr(PROVIDER_NAME, i.provider, () => i.provider)() }),
      el('td', { class: 'num', text: amount(i.used, i.unit) + (i.incomplete ? ` ${t('budget.incomplete')}` : '') }),
      el('td', { class: 'num', text: amount(i.budget, i.unit) }),
      el('td', { class: 'num', text: i.percent === null ? '–' : pct.format(i.percent / 100) }),
      el('td', {}, badge(kind, icon, text())),
      el('td', { class: 'muted', text: i.source === 'measured' ? t('budget.measured') : t('budget.computed') }),
    ]);
  }));
}

function renderCampaigns(d) {
  if (typeof syncCampaignForm === 'function') syncCampaignForm(d); // #831
  renderBudget(d.budget);
  setText('camp-count', inBrackets(d.campaigns.length));
  setText('camp-sub', t('camp.sub', { date: dayOnly(d.today), tz: d.timezone }));
  const rows = d.campaigns.map((c) => {
    const [kind, icon] = PHASE_BADGE[phaseOf(c)];
    return el('tr', {}, [
      el('td', {}, [document.createTextNode(c.name || c.key || c.id), testTag(c.test)]),
      el('td', {}, badge(kind, icon, t(`phase.${phaseOf(c)}`))),
      el('td', { class: 'nowrap', text: period(c.start, c.end) }),
      ...campaignCells(c),
    ]);
  });
  if (!rows.length) rows.push(emptyRow(8, t('camp.empty')));
  rows.push(el('tr', {}, [el('td', { class: 'muted', text: t('camp.unassigned') }), el('td', { text: '' }), el('td', { text: '' }), ...campaignCells(d.unassigned)]));
  fill('camp-rows', rows);
  // Wie in renderSettings(): Der neu gezeichnete Knopf mit derselben ID bekommt den Fokus des ersetzten (#831).
  const focused = document.activeElement;
  fill('camp-cards', d.campaigns.map((c) => campaignCard(d, c)));
  const renewed = focused && focused.id ? $(focused.id) : null;
  if (renewed && renewed !== focused) renewed.focus();
}

// --- Leads -----------------------------------------------------------------

function dialText(lead) {
  const parts = [lead.dnc ? t('leads.dnc') : lead.dialable ? t('leads.dialable') : t('leads.notDialable')];
  if (!lead.hasPhone) parts.push(t('leads.noPhone'));
  // Der Dispatcher verlangt die Regelprüfung nur bei Echtdaten; ein Test-Lead ohne Prüfung ist kein Hinweis wert.
  if (lead.eligibility && lead.eligibility !== 'eligible') parts.push(label('elig', lead.eligibility));
  else if (!lead.eligibility && !lead.test) parts.push(t('elig.none'));
  return parts.join(' · ');
}

function renderLeads(d) {
  setText('leads-count', inBrackets(d.matches));
  setText('leads-sub', d.matches > d.items.length
    ? t('leads.subLimited', { shown: int.format(d.items.length), n: int.format(d.matches), total: int.format(d.total) })
    : t('leads.sub', { n: int.format(d.matches), total: int.format(d.total) }));
  if (d.incomplete) $('leads-sub').textContent += ` ${t('leads.searchIncomplete')}`; // #832
  // Während jemand tippt, bleibt das Feld, wie es ist. Auch sonst nur ersetzen, wenn der Inhalt abweicht:
  // Leerzeichen am Rand der Eingabe (gesucht wird ohne sie) bleiben stehen (#222).
  if (document.activeElement !== $('leads-q') && $('leads-q').value.trim() !== view.query.q) $('leads-q').value = view.query.q;
  fillSelect('leads-status', [['', t('leads.allStatuses')], ...d.statuses.filter((s) => s.status !== '(leer)')
    .map((s) => [s.status, `${label('lead', s.status)} (${int.format(s.count)})`])], view.query.status);
  fillSelect('leads-campaign', [['', t('leads.allCampaigns')], ['none', t('leads.noCampaign')], ...d.campaigns.map((c) => [c.id, c.name])], view.query.campaign);

  const names = new Map(d.campaigns.map((c) => [c.id, c.name]));
  if (!d.items.length) {
    fill('leads-rows', [emptyRow(7, d.total ? t('leads.noMatch') : t('leads.empty'))]);
    return;
  }
  fill('leads-rows', d.items.map((lead) => {
    const open = el('button', { type: 'button', class: 'linklike', text: lead.firma || lead.id, 'aria-expanded': String(lead.id === view.detailId) });
    open.addEventListener('click', () => openLead(lead.id));
    const link = recordLink(d, 'leads', lead.id, '↗');
    link.setAttribute('aria-label', t('leads.openAirtable'));
    link.setAttribute('title', t('leads.openAirtable'));
    link.className = 'ext';
    return el('tr', { class: lead.id === view.detailId ? 'selected' : '' }, [
      el('td', {}, [open, testTag(lead.test), link]),
      el('td', {}, [document.createTextNode(label('lead', lead.status)), lead.nextStep ? el('div', { class: 'muted', text: label('outcome', lead.nextStep) }) : null]),
      el('td', { text: lead.campaign ? names.get(lead.campaign) || '–' : '–' }),
      el('td', {}, [document.createTextNode(dialText(lead)), lead.note ? el('div', { class: 'muted', text: lead.note }) : null]),
      el('td', { class: 'num', text: int.format(lead.attempts) }),
      el('td', { class: 'nowrap', text: dateTime(lead.lastAttempt) }),
      el('td', { class: 'nowrap', text: dateTime(lead.callbackAt || lead.nextAttempt) }),
    ]);
  }));
}

function renderLeadDetail() {
  const box = $('lead-detail');
  box.hidden = !view.detailId;
  if (typeof renderLeadEdit === 'function') renderLeadEdit();
  if (!view.detailId) return;
  const d = view.detail;
  setText('history-name', d ? d.lead.firma : '');
  if (!d) {
    setText('history-sub', t(view.detailError || 'app.loading'));
    fill('history-calls', []);
    fill('history-offers', []);
    fill('history-payments', []);
    return;
  }
  const sub = [
    label('lead', d.lead.status),
    d.campaignName || t('leads.noCampaign'),
    t('history.calls', { n: int.format(d.calls.length) }),
    t('history.attempts', { n: int.format(d.lead.attempts) }),
  ];
  if (d.callsTruncated) sub.push(t('history.truncated'));
  setText('history-sub', sub.join(' · '));
  fill('history-calls', d.calls.length
    ? d.calls.map((c) => el('tr', {}, [
      el('td', { class: 'nowrap' }, [document.createTextNode(dateTime(c.start)), testTag(c.test)]),
      el('td', { text: c.type ? label('ctype', c.type) : '–' }),
      el('td', { text: c.outcome ? label('outcome', c.outcome) : t('history.noOutcome') }),
      el('td', { class: 'num', text: duration(c.durationSec) }),
      el('td', { text: c.agent || '–' }),
      el('td', { text: c.campaignName || '–' }),
    ]))
    : [emptyRow(6, t('history.noCalls'))]);
  fill('history-offers', d.offers.length
    ? kvRows(d.offers.map((o) => [
      [label('offer', o.status), o.validUntil ? t('history.validUntil', { date: dayOnly(o.validUntil) }) : ''].filter(Boolean).join(' · '),
      euro(o.finalPrice),
    ]))
    : [emptyRow(2, t('history.noOffers'))]);
  fill('history-payments', d.payments.length
    ? kvRows(d.payments.map((p) => [label('payment', p.status), euro(p.status === 'paid' ? p.received : p.expected)]))
    : [emptyRow(2, t('history.noPayments'))]);
  if (typeof labelTables === 'function') labelTables();
}

function openLead(id) {
  // Die Historie folgt dem Filter Alle, Echtdaten, Testdaten; nach einem Filterwechsel wird sie neu geladen (renderPage).
  const scope = state.scope;
  view.detailId = id;
  view.detailScope = scope;
  view.detail = null;
  view.detailError = '';
  if (view.data.leads) renderLeads(view.data.leads);
  renderLeadDetail();
  return queued(async () => {
    let detail = null;
    let error = 'history.error';
    try {
      const response = await fetch(`/api/lead?id=${encodeURIComponent(id)}&scope=${encodeURIComponent(scope)}`, { redirect: 'manual', cache: 'no-store' });
      if (response.status === 404) error = 'history.gone';
      else if (response.ok) detail = await response.json();
    } catch { /* bleibt bei history.error */ }
    if (view.detailId !== id || view.detailScope !== scope) return; // inzwischen anderer Lead oder anderer Filter
    view.detail = detail && detail.page === 'lead' ? detail : null;
    view.detailError = view.detail ? '' : error;
    if (view.detail) state.timezone = view.detail.timezone;
    renderLeadDetail();
    if (view.detail) $('lead-detail').scrollIntoView({ block: 'nearest' });
  });
}

function closeLead() {
  view.detailId = '';
  view.detail = null;
  view.detailError = '';
  renderLeadDetail();
  if (view.data.leads) renderLeads(view.data.leads);
}

function searchLeads(immediately) {
  view.query = { q: $('leads-q').value.trim(), status: $('leads-status').value, campaign: $('leads-campaign').value };
  clearTimeout(view.searchTimer);
  view.searchTimer = setTimeout(load, immediately ? 0 : SEARCH_DELAY_MS);
}

// --- Gespräche (#483) ------------------------------------------------------

/** Wer spricht; unbekannte Rollen kommen nicht vom Worker, würden aber als Werkzeug gezeigt. */
function roleText(role) {
  if (role === 'agent') return t('transcript.role.agent');
  if (role === 'user') return t('transcript.role.user');
  return t('transcript.role.tool');
}

/** Warum kein Transkript zu sehen ist. */
function transcriptStateText(code) {
  if (code === 'forbidden') return t('transcript.state.forbidden');
  if (code === 'missing') return t('transcript.state.missing');
  if (code === 'invalid') return t('transcript.state.invalid');
  if (code === 'not_configured') return t('transcript.state.not_configured');
  if (code === 'no_call_id') return t('transcript.state.no_call_id');
  return t('transcript.state.error');
}

const callTitle = (c) => [c.firma, dateTime(c.start)].filter(Boolean).join(' · ');

function renderCalls(d) {
  setText('calls-count', inBrackets(d.total));
  const sub = [d.total > d.calls.length ? t('calls.subLimited', { shown: int.format(d.calls.length), n: int.format(d.total) }) : t('calls.sub')];
  if (d.callsTruncated) sub.push(t('history.truncated'));
  if (!d.storeConfigured) sub.push(t('calls.noStore'));
  setText('calls-sub', sub.join(' · '));
  fill('calls-rows', d.calls.length
    ? d.calls.map((c) => {
      // Der Hinweis nennt den wirklichen Grund: keine Call-ID oder keine Ablage (Graphify, PR #484).
      let cell = el('span', { class: 'muted', text: '–', title: t(c.hasCallId ? 'calls.noStore' : 'calls.noCallId') });
      if (c.hasCallId && d.storeConfigured) {
        cell = el('button', { type: 'button', class: 'linklike', text: t('calls.open'), 'aria-expanded': String(c.id === view.transcriptId) });
        cell.addEventListener('click', () => openTranscript(c.id));
      }
      return el('tr', { class: c.id === view.transcriptId ? 'selected' : '' }, [
        el('td', { class: 'nowrap' }, [document.createTextNode(dateTime(c.start)), testTag(c.test)]),
        el('td', { text: c.firma || '–' }),
        el('td', { text: c.type ? label('ctype', c.type) : '–' }),
        el('td', { text: c.outcome ? label('outcome', c.outcome) : t('history.noOutcome') }),
        el('td', { class: 'num', text: duration(c.durationSec) }),
        el('td', { text: c.agent || '–' }),
        el('td', { text: c.campaignName || '–' }),
        el('td', {}, cell),
      ]);
    })
    : [emptyRow(8, t('calls.empty'))]);
}

function renderTranscript() {
  const box = $('call-transcript');
  box.hidden = !view.transcriptId;
  if (!view.transcriptId) return;
  const d = view.transcript;
  setText('transcript-name', d ? callTitle(d.call) : '');
  if (!d) {
    setText('transcript-sub', t(view.transcriptError || 'app.loading'));
    fill('transcript-items', []);
    return;
  }
  if (d.state !== 'ok') {
    setText('transcript-sub', transcriptStateText(d.state));
    fill('transcript-items', []);
    return;
  }
  setText('transcript-sub', d.itemCount > d.items.length
    ? t('transcript.itemsLimited', { shown: int.format(d.items.length), n: int.format(d.itemCount) })
    : t('transcript.items', { n: int.format(d.items.length) }));
  // Der Text eines Gesprächs geht wie alles andere über textContent in die Seite, nie als HTML.
  fill('transcript-items', d.items.map((item) => el('li', { class: `turn turn-${item.role === 'agent' || item.role === 'user' ? item.role : 'tool'}` }, [
    el('div', { class: 'turn-head' }, [el('span', { class: 'turn-who', text: roleText(item.role) }), item.at ? el('span', { text: clock(item.at) }) : null]),
    el('p', { class: 'turn-text', text: item.text }),
  ])));
}

function openTranscript(id) {
  // Wie die Historie eines Leads: folgt dem Filter Alle, Echtdaten, Testdaten und lädt nach einem Wechsel neu.
  const scope = state.scope;
  view.transcriptId = id;
  view.transcriptScope = scope;
  view.transcript = null;
  view.transcriptError = '';
  if (view.data.calls) renderCalls(view.data.calls);
  renderTranscript();
  return queued(async () => {
    let transcript = null;
    let error = 'transcript.error';
    try {
      const response = await fetch(`/api/transcript?id=${encodeURIComponent(id)}&scope=${encodeURIComponent(scope)}`, { redirect: 'manual', cache: 'no-store' });
      if (response.status === 404) error = 'transcript.gone';
      // 403 kommt auch bei abgelaufener Anmeldung, dann ohne diesen Code.
      else if (response.status === 403) { if ((await response.json()).error === 'transcript_forbidden') error = 'transcript.state.forbidden'; }
      else if (response.ok) transcript = await response.json();
    } catch { /* bleibt bei transcript.error */ }
    if (view.transcriptId !== id || view.transcriptScope !== scope) return; // inzwischen anderes Gespräch oder anderer Filter
    view.transcript = transcript && transcript.page === 'transcript' ? transcript : null;
    view.transcriptError = view.transcript ? '' : error;
    if (view.transcript) state.timezone = view.transcript.timezone;
    renderTranscript();
    if (view.transcript) $('call-transcript').scrollIntoView({ block: 'nearest' });
  });
}

function closeTranscript() {
  view.transcriptId = '';
  view.transcript = null;
  view.transcriptError = '';
  renderTranscript();
  if (view.data.calls) renderCalls(view.data.calls);
}

// --- Scraping --------------------------------------------------------------

function renderScraping(d) {
  const m = d.totals.month;
  setText('scrape-sub', t('scrape.sub', { month: utcDay(`${d.month}-01`, { month: 'long', year: 'numeric' }), tz: d.timezone }));
  fill('scrape-tiles', [
    tile(t('scrape.runs'), int.format(m.runs), m.failed ? t('scrape.failed', { n: int.format(m.failed) }) : t('scrape.noneFailed')),
    tile(t('scrape.read'), count(m.read), t('scrape.readNote')),
    tile(t('scrape.valid'), count(m.valid), t('scrape.validNote')),
    tile(t('scrape.cost'), usd(m.costUsd), m.costUsd === null ? t('scrape.noValue') : t('scrape.costNote')),
    tile(t('scrape.credits'), count(m.creditsUsed), m.creditsUsed === null ? t('scrape.noValue') : t('scrape.creditsNote')),
  ]);

  setText('scrape-sources-sub', t('scrape.sourcesSub', { n: int.format(d.runCount) }));
  fill('scrape-sources', d.bySource.length
    ? d.bySource.map((s) => el('tr', {}, [
      el('td', { text: s.source || t('empty') }),
      el('td', { class: 'num', text: int.format(s.runs) }),
      el('td', { class: 'num', text: int.format(s.failed) }),
      el('td', { class: 'num', text: count(s.read) }),
      el('td', { class: 'num', text: count(s.valid) }),
      el('td', { class: 'num', text: usd(s.costUsd) }),
      el('td', { class: 'num', text: count(s.creditsUsed) }),
    ]))
    : [emptyRow(7, t('runs.empty'))]);

  setText('rules-count', inBrackets(d.rules.length));
  fill('rules-rows', d.rules.length
    ? d.rules.map((r) => {
      const age = r.ageFrom === null && r.ageTo === null ? '–' : t('rules.age', { a: count(r.ageFrom ?? 0), b: count(r.ageTo) });
      const on = r.active && r.scraping;
      return el('tr', {}, [
        el('td', {}, recordLink(d, 'rules', r.id, r.name || r.id)),
        el('td', { text: r.campaignName || '–' }),
        el('td', {}, on ? badge('good', '●', t('rules.on')) : badge('neutral', '○', r.active ? t('rules.off') : t('rules.inactive'))),
        el('td', { text: r.supplier }),
        el('td', { text: r.sources.join(', ') || '–' }),
        el('td', { class: 'nowrap', text: age }),
        el('td', { class: 'num', text: count(r.limitPerRun) }),
        el('td', { class: 'num', text: usd(r.capRunUsd) }),
        el('td', { class: 'num', text: usd(r.capMonthUsd) }),
        el('td', { text: r.schedule ? label('schedule', r.schedule) : '–' }),
      ]);
    })
    : [emptyRow(10, t('rules.empty'))]);

  setText('runs-count', inBrackets(d.runCount));
  setText('runs-sub', d.runCount > d.runs.length ? t('runs.subLimited', { shown: int.format(d.runs.length), n: int.format(d.runCount) }) : t('runs.sub'));
  fill('runs-rows', d.runs.length
    ? d.runs.map((r) => {
      const [kind, icon] = ownOr(RUN_BADGE, r.status, ['neutral', '?']);
      const credits = r.creditsUsed === null && r.creditsPlanned === null
        ? '–'
        : t('runs.credits', { used: count(r.creditsUsed), planned: count(r.creditsPlanned) });
      return el('tr', {}, [
        el('td', { class: 'nowrap' }, [recordLink(d, 'runs', r.id, dateTime(r.started)), testTag(r.test)]),
        el('td', {}, [document.createTextNode(r.source || '–'), r.provider ? el('div', { class: 'muted', text: r.provider }) : null]),
        el('td', {}, badge(kind, icon, r.status ? label('run', r.status) : t('empty'))),
        el('td', { class: 'num', text: count(r.available) }),
        el('td', { class: 'num', text: count(r.read) }),
        el('td', { class: 'num', text: count(r.valid) }),
        el('td', { class: 'num', text: usd(r.costUsd) }),
        el('td', { class: 'num', text: usd(r.capUsd) }),
        el('td', { class: 'num nowrap', text: credits }),
        el('td', { text: [r.campaignName, r.pot].filter(Boolean).join(' · ') || '–' }),
        el('td', { class: 'wide', text: r.error }),
      ]);
    })
    : [emptyRow(11, t('runs.empty'))]);
}

// --- Fehler und Alerts -----------------------------------------------------

// #844: Diagnosen von OpenCode je Eintrag; leer, solange der Ingenieur-Agent aus ist.
let diagnoses = new Map();

/** Stand oder Diagnose zu einem Eintrag. Der Text kommt von einem Modell und wird nur als Text angezeigt. */
function diagnosisNote(id) {
  const d = diagnoses.get(id);
  if (!d) return null;
  return el('div', {}, [
    el('div', { class: 'muted', text: t(`diag.${d.state}`, { time: dateTime(d.at) }) }),
    d.text ? el('div', { class: 'summary-text', text: d.text }) : null,
    d.run ? el('a', { href: `https://github.com/dsactivi-2/StepSales_v2/pulls?q=${encodeURIComponent(`is:pr head:diagnose/${d.run}`)}`, target: '_blank', rel: 'noopener noreferrer', text: t('diag.pr') }) : null,
  ]);
}

/** Eine Zeile des Fehler-Logs, gleich aufgebaut wie in der Übersicht (renderErrors in app.js). */
function logRow(e) {
  // Eine unbekannte Stufe erscheint mit ihrem Wert aus Airtable und neutralem Zeichen.
  const [kind, icon] = ownOr(LEVEL_BADGE, e.level, LEVEL_BADGE.info);
  const detail = [e.short, e.message].filter(Boolean).join(' – ');
  const ids = [e.leadId && t('log.lead', { id: e.leadId }), e.callId && t('log.call', { id: e.callId })].filter(Boolean).join(' · ');
  return el('tr', {}, [
    el('td', { class: 'nowrap', text: dateTime(e.time) }),
    el('td', {}, badge(kind, icon, label('level', e.level))),
    el('td', { text: e.source }),
    el('td', { text: e.workflow }),
    el('td', { class: 'wide' }, [document.createTextNode(detail), ids ? el('div', { class: 'muted', text: ids }) : null, diagnosisNote(e.id)]),
    el('td', { text: e.alertSent ? t('log.sent') : t('log.notSent') }),
  ]);
}

const WATCH_HISTORY_KEYS = { created: 'watch.action.created', notified: 'watch.action.notified', ended: 'watch.action.ended', resolved: 'watch.action.resolved', reopened: 'watch.action.reopened', assigned: 'watch.action.assigned', note: 'watch.action.note' };

/** Dauer eines Wächter-Eintrags; andauernde zählen bis jetzt. */
function watchDuration(incident) {
  const ms = Math.max(0, Date.parse(incident.end || new Date().toISOString()) - Date.parse(incident.start));
  if (!Number.isFinite(ms)) return '–';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return t('watch.lessMin');
  if (minutes < 60) return t('watch.min', { n: int.format(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('watch.hoursMin', { h: int.format(hours), m: int.format(minutes % 60) });
  return t('watch.daysHours', { d: int.format(Math.floor(hours / 24)), h: int.format(hours % 24) });
}

function watchHistoryLine(entry) {
  const key = ownOr(WATCH_HISTORY_KEYS, entry.action, '');
  const action = key ? t(key) : String(entry.action || '');
  const detail = entry.detail ? `: ${entry.detail}` : '';
  return `${dateTime(entry.at)} · ${entry.by} · ${action}${detail}`;
}

function watchIncidentRow(incident) {
  const done = !!incident.resolvedAt;
  const [kind, icon, labelKey] = done ? ['good', '✓', 'watch.resolved'] : incident.end === null ? ['critical', '!', 'watch.ongoing'] : ['neutral', '■', 'watch.ended'];
  const buttons = [
    controlButton(t(done ? 'watch.reopen' : 'watch.resolve'), () => sendWatchAction(incident, done ? 'reopen' : 'resolve', undefined, t(done ? 'watch.confirmReopen' : 'watch.confirmResolve')), state.watchBusy),
    controlButton(t('watch.assign'), () => {
      const value = window.prompt(t('watch.assignPrompt'), incident.assignee || '');
      if (value !== null) sendWatchAction(incident, 'assign', value.trim(), t('watch.confirmAssign'));
    }, state.watchBusy),
    controlButton(t('watch.note'), () => {
      const value = window.prompt(t('watch.notePrompt'), incident.note || '');
      if (value !== null) sendWatchAction(incident, 'note', value, t('watch.confirmNote'));
    }, state.watchBusy),
  ];
  const history = (incident.history || []).slice(-6);
  return el('tr', { id: `watch-${incident.id}` }, [
    el('td', { class: 'nowrap', text: dateTime(incident.start) }),
    el('td', { class: 'nowrap', text: watchDuration(incident) }),
    el('td', { class: 'nowrap', text: incident.end ? dateTime(incident.end) : t('watch.noEnd') }),
    el('td', { class: 'wide' }, [el('strong', { text: incident.name }), el('div', { text: incident.problem }), diagnosisNote(incident.id)]),
    el('td', {}, badge(kind, icon, t(labelKey))),
    el('td', { class: 'wide' }, [
      el('div', { text: incident.assignee ? t('watch.assignedTo', { who: incident.assignee }) : t('watch.unassigned') }),
      incident.note ? el('div', { text: t('watch.noteLine', { text: incident.note }) }) : null,
      el('div', { class: 'muted', text: t('watch.protocol') }),
      ...history.map((entry) => el('div', { class: 'muted', text: watchHistoryLine(entry) })),
    ]),
    el('td', {}, el('span', { class: 'control-actions' }, buttons)),
  ]);
}

function renderWatch(d) {
  const watch = d.watch || { incidents: [], reports: [] };
  const incidents = watch.incidents || [];
  const reports = watch.reports || [];
  const open = incidents.filter((incident) => !incident.resolvedAt).length;
  const ongoing = incidents.filter((incident) => incident.end === null && !incident.resolvedAt).length;
  const ended = incidents.filter((incident) => incident.end !== null).length;
  const errorText = d.watchError ? t('watch.storeFailed') : '';
  fill('watch-tiles', [
    tile(t('watch.openIncidents'), errorText ? '–' : int.format(open), errorText || t('watch.openIncidentsNote')),
    tile(t('watch.ongoing'), errorText ? '–' : int.format(ongoing), errorText || t('watch.ongoingNote')),
    tile(t('watch.ended'), errorText ? '–' : int.format(ended), errorText || t('watch.endedNote')),
  ]);
  fill('watch-incidents', incidents.length ? incidents.map(watchIncidentRow) : [emptyRow(7, errorText || t('watch.none'))]);
  const message = state.watchMessage;
  setText('watch-status', message ? t(message.key, message.params) : errorText);
  fill('watch-reports', reports.length
    ? reports.map((report) => el('article', { class: 'watch-report tile' }, [
      el('h3', { text: report.date }),
      el('pre', { class: 'note', text: report.text }),
    ]))
    : [el('p', { class: 'note', text: errorText || t('watch.reportsEmpty') })]);
}

function renderAlerts(d) {
  diagnoses = new Map((d.engineer || []).map((x) => [x.entry, x]));
  renderWatch(d);
  fill('alerts-tiles', [
    tile(t('level.critical'), int.format(d.open.critical), t('alerts.openNote')),
    tile(t('level.error'), int.format(d.open.error), t('alerts.openNote')),
    tile(t('level.warn'), int.format(d.open.warn), t('alerts.noAlertNote')),
    // Info und Einträge mit leerer oder unbekannter Stufe lösen keinen Alert aus; die Kachel erscheint nur, wenn es welche gibt.
    d.open.info + d.open.other ? tile(t('alerts.other'), int.format(d.open.info + d.open.other), t('alerts.otherNote')) : null,
    tile(t('alerts.pending'), int.format(d.alertPending), d.alertPending ? t('alerts.pendingNote') : t('alerts.pendingNone')),
    tile(t('alerts.sent'), int.format(d.alertSent), t('alerts.sentNote')),
    tile(t('alerts.resolved'), int.format(d.resolvedCount), t('alerts.resolvedNote')),
  ].filter(Boolean));
  const bars = (rows) => rows.map((r) => ({ label: r.status === '(leer)' ? t('empty') : r.status, count: r.count }));
  hbars('alerts-sources', bars(d.bySource), t('log.empty'));
  hbars('alerts-workflows', bars(d.byWorkflow), t('log.empty'));
  setText('alerts-workflows-sub', d.workflowCount > d.byWorkflow.length
    ? t('alerts.workflowsLimited', { shown: int.format(d.byWorkflow.length), n: int.format(d.workflowCount) })
    : '');
  setText('alerts-open-count', inBrackets(d.openCount));
  setText('alerts-open-sub', d.openCount > d.items.length ? t('alerts.openLimited', { shown: int.format(d.items.length), n: int.format(d.openCount) }) : t('log.sub'));
  fill('alerts-open', d.items.length ? d.items.map(logRow) : [emptyRow(6, t('log.empty'))]);
  setText('alerts-resolved-count', inBrackets(d.resolvedCount));
  setText('alerts-resolved-sub', d.resolvedCount > d.resolved.length
    ? `${t('alerts.resolvedSub')} · ${t('alerts.resolvedLimited', { shown: int.format(d.resolved.length), n: int.format(d.resolvedCount) })}`
    : t('alerts.resolvedSub'));
  fill('alerts-resolved', d.resolved.length ? d.resolved.map(logRow) : [emptyRow(6, t('alerts.resolvedEmpty'))]);
}

// --- Berufsgruppen (#284): nur Anzeige ---------------------------------------

/** Regel und Kampagne eines Vorschlags in einer Zelle; ohne Regel ein Strich. */
const ruleCell = (p) => el('td', {}, [el('span', { text: p.ruleName || '–' }), p.campaignName ? el('span', { class: 'tag', text: p.campaignName }) : null]);
const kindText = (p) => (p.kind ? label('pkind', p.kind) : '–');

function renderJobGroups(d) {
  const c = d.counts;
  setText('jobs-sub', t('jobs.sub', { date: dayOnly(d.today), tz: d.timezone }));
  fill('jobs-tiles', [
    tile(t('jobs.open'), int.format(c.vorgeschlagen), t('jobs.openNote')),
    tile(t('jobs.accepted'), int.format(c.angenommen), t('jobs.acceptedNote')),
    tile(t('jobs.implemented'), int.format(c.umgesetzt), t('jobs.implementedNote')),
    tile(t('jobs.closed'), int.format(c.abgelehnt + c.verfallen), t('jobs.closedNote', { rejected: int.format(c.abgelehnt), expired: int.format(c.verfallen) })),
  ]);

  const r = d.report;
  setText('jobs-report-sub', r ? t('jobs.reportCount', { n: int.format(d.reportCount) }) : '');
  fill('jobs-report', r
    ? [
      el('tr', {}, [el('td', { text: t('jobs.reportName') }), el('td', {}, recordLink(d, 'reports', r.id, r.name || r.id))]),
      el('tr', {}, [el('td', { text: t('jobs.reportCreated') }), el('td', { text: r.createdAt ? dateTime(r.createdAt) : '–' })]),
      el('tr', {}, [el('td', { text: t('jobs.reportData') }), el('td', {}, [
        el('span', { text: `${dayOnly(r.dataDate) || '–'} ` }),
        r.stale ? badge('warning', '!', t('jobs.reportStale')) : badge('good', '✓', t('jobs.reportFresh')),
      ])]),
      el('tr', {}, [el('td', { text: t('jobs.reportCredits') }), el('td', { text: count(r.credits) })]),
    ]
    : [emptyRow(2, t('jobs.reportEmpty'))]);
  setText('jobs-report-text', r ? r.summary || t('jobs.noSummary') : '');

  setText('jobs-open-count', inBrackets(d.openCount));
  setText('jobs-open-sub', d.openCount > d.open.length
    ? `${t('jobs.openSub')} · ${t('jobs.openLimited', { shown: int.format(d.open.length), n: int.format(d.openCount) })}`
    : t('jobs.openSub'));
  fill('jobs-open', d.open.length
    ? d.open.map((p) => el('tr', {}, [
      el('td', {}, recordLink(d, 'proposals', p.id, p.term || p.id)),
      el('td', { text: kindText(p) }),
      ruleCell(p),
      el('td', { text: p.group || '–' }),
      el('td', { text: p.metrics || '–' }),
      el('td', { text: p.reason || '–' }),
      el('td', { class: 'nowrap' }, [el('span', { text: `${dayOnly(p.expires) || '–'} ` }), p.expired ? badge('serious', '!', t('jobs.expired')) : null]),
    ]))
    : [emptyRow(7, t('jobs.openEmpty'))]);

  setText('jobs-history-count', inBrackets(d.historyCount));
  setText('jobs-history-sub', d.historyCount > d.history.length
    ? `${t('jobs.historySub')} · ${t('jobs.historyLimited', { shown: int.format(d.history.length), n: int.format(d.historyCount) })}`
    : t('jobs.historySub'));
  fill('jobs-history', d.history.length
    ? d.history.map((p) => {
      const [kind, icon] = ownOr(PROPOSAL_BADGE, p.status, ['serious', '?']);
      return el('tr', {}, [
        el('td', {}, recordLink(d, 'proposals', p.id, p.term || p.id)),
        el('td', { text: kindText(p) }),
        ruleCell(p),
        el('td', {}, badge(kind, icon, p.status ? label('pstatus', p.status) : t('empty'))),
        el('td', { class: 'nowrap', text: p.decidedAt ? dateTime(p.decidedAt) : '–' }),
        el('td', { class: 'nowrap', text: p.implementedAt ? dateTime(p.implementedAt) : '–' }),
        el('td', { class: 'nowrap', text: dayOnly(p.expires) || '–' }),
      ]);
    })
    : [emptyRow(7, t('jobs.historyEmpty'))]);

  fill('jobs-terms', d.rules.length
    ? d.rules.map((rule) => el('tr', {}, [
      el('td', {}, recordLink(d, 'rules', rule.id, rule.name || rule.id)),
      el('td', { text: rule.campaignName || '–' }),
      el('td', { class: 'num', text: rule.fromRepo ? '–' : int.format(rule.termCount) }),
      el('td', { class: 'terms', text: rule.fromRepo ? t('jobs.fromRepo') : rule.terms.join(' · ') }),
    ]))
    : [emptyRow(4, t('jobs.termsEmpty'))]);
}

// --- Termine und Follow-ups (#833) ------------------------------------------

const SCHEDULE_STATUS_KEYS = {
  scheduled: 'schedule.status.scheduled', done: 'schedule.status.done', no_show: 'schedule.status.no_show',
  rescheduled: 'schedule.status.rescheduled', cancelled: 'schedule.status.cancelled',
  planned: 'schedule.status.planned', sent: 'schedule.status.sent', failed: 'schedule.status.failed',
};
const scheduleStatus = (status) => t(ownOr(SCHEDULE_STATUS_KEYS, status, 'schedule.status.unknown'));
const scheduleDate = (iso) => (iso ? dateTime(iso) : '–');

function scheduleErrorText(code) {
  const own = code ? `schedule.error.${code}` : '';
  return own && own in I18N.de ? t(own) : t('schedule.failed', { code: code || 'error' });
}

/** Wandelt eine wanduhrzeit aus datetime-local in einen ISO-Zeitpunkt in der Zeitzone der Seite um. */
function zonedWallToIso(value, timezone) {
  const base = Date.parse(`${value}Z`);
  if (!Number.isFinite(base)) return null;
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    let guess = base;
    for (let i = 0; i < 2; i += 1) {
      const parts = fmt.formatToParts(new Date(guess));
      const get = (type) => Number(parts.find((part) => part.type === type)?.value ?? 0);
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
      guess -= asUtc - base;
    }
    return new Date(guess).toISOString();
  } catch {
    return new Date(base).toISOString();
  }
}

function toIsoInput(raw) {
  const value = String(raw || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return zonedWallToIso(value, state.timezone || 'Europe/Berlin');
}

function scheduleButtons(row, kind) {
  const busy = !!state.scheduleBusy;
  const move = controlButton(t('schedule.move'), () => {
    const input = window.prompt(t('schedule.movePrompt'), row.start || row.scheduledAt || '');
    if (input === null) return;
    const iso = toIsoInput(input);
    if (!iso) { state.scheduleMessage = { error: 'bad_start' }; renderSchedule(view.data.schedule || {}); return; }
    if (kind === 'appointment') sendScheduleAction({ action: 'appointment_update', id: row.id, start: iso }, t('schedule.confirmMove'));
    else sendScheduleAction({ action: 'followup_update', id: row.id, scheduledAt: iso }, t('schedule.confirmMove'));
  }, busy);
  if (kind === 'appointment') {
    return [
      move,
      controlButton(t('schedule.done'), () => sendScheduleAction({ action: 'appointment_update', id: row.id, status: 'done' }, t('schedule.confirmDone')), busy || row.status === 'done' || row.status === 'cancelled'),
      controlButton(t('schedule.cancel'), () => sendScheduleAction({ action: 'appointment_update', id: row.id, status: 'cancelled' }, t('schedule.confirmCancel')), busy || row.status === 'cancelled' || row.status === 'done'),
    ];
  }
  return [
    move,
    controlButton(t('schedule.markSent'), () => sendScheduleAction({ action: 'followup_update', id: row.id, status: 'sent' }, t('schedule.confirmDone')), busy || row.status === 'sent'),
    controlButton(t('schedule.cancel'), () => sendScheduleAction({ action: 'followup_update', id: row.id, status: 'cancelled' }, t('schedule.confirmCancel')), busy || row.status === 'cancelled'),
  ];
}

function renderSchedule(d) {
  const leadSelect = $('schedule-lead');
  if (leadSelect) {
    const current = leadSelect.value;
    fill('schedule-lead', (d.leads || []).map((lead) => el('option', { value: lead.id, text: lead.dnc ? `${lead.firma} (DNC)` : lead.firma })));
    if (current) leadSelect.value = current;
  }
  const message = state.scheduleMessage;
  setText('schedule-status', message ? (message.error ? scheduleErrorText(message.error) : t(message.key, message.params)) : t('schedule.protectedHint'));
  fill('schedule-appointments', (d.appointments || []).length ? d.appointments.map((row) => el('tr', {}, [
    el('td', { class: 'nowrap', text: scheduleDate(row.start) }),
    el('td', { class: 'num', text: row.durationMin === null ? '–' : t('schedule.min', { n: int.format(row.durationMin) }) }),
    el('td', { text: t(row.execution === 'mensch' ? 'schedule.exec.human' : 'schedule.exec.agent') }),
    el('td', {}, badge(row.status === 'cancelled' ? 'critical' : row.status === 'done' ? 'good' : 'neutral', '●', scheduleStatus(row.status))),
    el('td', { text: `${row.leadName || '–'}${row.leadDnc ? ` · ${t('schedule.dnc')}` : ''}` }),
    el('td', {}, el('span', { class: 'control-actions' }, scheduleButtons(row, 'appointment'))),
  ])) : [emptyRow(6, t('schedule.emptyAppointments'))]);
  fill('schedule-followups', (d.followups || []).length ? d.followups.map((row) => el('tr', {}, [
    el('td', { class: 'nowrap', text: scheduleDate(row.scheduledAt) }),
    el('td', { text: row.stage || '–' }),
    el('td', {}, badge(row.status === 'cancelled' || row.status === 'failed' ? 'critical' : row.status === 'sent' ? 'good' : 'neutral', '●', scheduleStatus(row.status))),
    el('td', { text: `${row.leadName || '–'}${row.leadDnc ? ` · ${t('schedule.dnc')}` : ''}` }),
    el('td', {}, el('span', { class: 'control-actions' }, scheduleButtons(row, 'followup'))),
  ])) : [emptyRow(5, t('schedule.emptyFollowups'))]);
}

// --- Auswertung (#834) -----------------------------------------------------

const monthLabel = (month) => utcDay(`${month}-01`, { month: 'long', year: 'numeric' });
const signedInt = (value) => `${value > 0 ? '+' : ''}${int.format(value)}`;
const signedEuro = (value) => (value > 0 ? `+${euro(value)}` : euro(value));
const quotaText = (quota) => (quota === null || quota === undefined ? '–' : pct.format(quota));

const missingValue = () => t('eval.missingValue');
const optNumber = (value) => (value === null || value === undefined ? missingValue() : int.format(value));
const optText = (value) => (value ? value : missingValue());
const optDuration = (value) => (value === null || value === undefined ? missingValue() : duration(value));
const optMs = (value) => (value === null || value === undefined ? missingValue() : `${int.format(value)} ms`);
const evalDirectionText = (direction) => (direction === 'inbound' ? t('quality.role.inbound') : t('quality.role.outbound'));
const evalMetricText = (metric) => {
  if (metric === 'calls') return t('eval.metric.calls');
  if (metric === 'paid') return t('eval.metric.paid');
  if (metric === 'closed') return t('eval.metric.closed');
  if (metric === 'unassigned') return t('eval.metric.unassigned');
  if (metric === 'refunded') return t('eval.metric.refunded');
  if (metric === 'mismatch') return t('eval.metric.mismatch');
  return t('eval.metric.calls');
};

function drillButton(label, params) {
  const button = el('button', { type: 'button', class: 'linklike drill-value', text: label });
  button.addEventListener('click', () => openEvaluationDrill(params));
  return button;
}

function drillTile(title, valueText, note, params) {
  return el('article', { class: 'tile' }, [
    el('h2', { text: title }),
    el('p', { class: 'value' }, drillButton(valueText, params)),
    el('p', { class: 'note', text: note }),
  ]);
}

function renderEvaluation(d) {
  const monthInput = $('evaluation-month');
  if (monthInput && document.activeElement !== monthInput && monthInput.value !== d.month) monthInput.value = d.month;
  setText('evaluation-sub', t('eval.sub', {
    month: monthLabel(d.month), prev: monthLabel(d.previousMonth), tz: d.timezone,
  }));

  const cur = d.current;
  const prev = d.previous;
  const missing = (money) => (money.missing ? ` ${t('eval.missing', { n: int.format(money.missing) })}` : '');
  const tiles = [
    drillTile(t('eval.paid'), int.format(cur.paid.count), t('eval.tile.paidNote', {
      revenue: euro(cur.paid.amount), prevCount: int.format(prev.paid.count), prevRevenue: euro(prev.paid.amount),
      deltaCount: signedInt(cur.paid.count - prev.paid.count), deltaRevenue: signedEuro(cur.paid.amount - prev.paid.amount),
    }) + missing(cur.paid), { month: d.month, metric: 'paid' }),
    drillTile(t('eval.unassigned'), int.format(cur.unassigned.count), t('eval.tile.unassignedNote', {
      revenue: euro(cur.unassigned.amount), prevCount: int.format(prev.unassigned.count), prevRevenue: euro(prev.unassigned.amount),
    }) + missing(cur.unassigned), { month: d.month, metric: 'unassigned' }),
    drillTile(t('eval.refunded'), int.format(cur.refunded.count), t('eval.tile.refundedNote', {
      amount: euro(cur.refunded.amount), prevCount: int.format(prev.refunded.count),
    }) + missing(cur.refunded), { month: d.month, metric: 'refunded' }),
    drillTile(t('eval.mismatch'), int.format(cur.mismatch.count), t('eval.tile.mismatchNote', {
      amount: euro(cur.mismatch.amount), prevCount: int.format(prev.mismatch.count),
    }) + missing(cur.mismatch), { month: d.month, metric: 'mismatch' }),
    drillTile(t('eval.calls'), int.format(cur.calls), t('eval.tile.callsNote', {
      quota: quotaText(cur.quota), prevCalls: int.format(prev.calls), prevQuota: quotaText(prev.quota),
      open: cur.open ? t('eval.open') : t('eval.closed'),
    }), { month: d.month, metric: 'calls' }),
  ];
  fill('evaluation-tiles', tiles);

  setText('evaluation-agents-count', inBrackets(d.agents.length));
  fill('evaluation-agents', d.agents.length ? d.agents.map((r) => {
    const direction = evalDirectionText(r.direction);
    const base = { direction: r.direction, agent: r.agent };
    const quotaCell = el('td', { class: 'num' }, [
      drillButton(quotaText(r.quota), { month: d.month, metric: 'closed', ...base }),
      cur.open ? el('div', {}, badge('warning', '…', t('eval.open'))) : null,
      el('div', { class: 'muted' }, [
        document.createTextNode(`${t('eval.prevQuotaLabel')} `),
        drillButton(quotaText(r.previous.quota), { month: d.previousMonth, metric: 'closed', ...base }),
      ]),
    ]);
    return el('tr', {}, [
      el('td', { class: 'num', text: r.rank === null ? '–' : int.format(r.rank) }),
      el('td', { text: direction }),
      el('td', { text: r.agent }),
      el('td', { class: 'num' }, drillButton(int.format(r.calls), { month: d.month, metric: 'calls', ...base })),
      quotaCell,
      el('td', { class: 'num' }, drillButton(int.format(r.paid.count), { month: d.month, metric: 'paid', ...base })),
      el('td', { class: 'num' }, drillButton(euro(r.paid.amount), { month: d.month, metric: 'paid', ...base })),
      el('td', { class: 'num' }, drillButton(int.format(r.previous.paid.count), { month: d.previousMonth, metric: 'paid', ...base })),
      el('td', { class: 'num' }, drillButton(euro(r.previous.paid.amount), { month: d.previousMonth, metric: 'paid', ...base })),
    ]);
  }) : [emptyRow(9, t('eval.emptyAgents'))]);

  const withCalls = d.agents.some((r) => r.calls > 0);
  const ranked = d.canRank && (d.canRank.outbound || d.canRank.inbound);
  setText('evaluation-rank-note', !withCalls ? '' : ranked
    ? t('eval.rankNote', { min: int.format(d.minCalls) })
    : cur.open
      ? t('eval.rankOpen', { days: int.format(d.openDays) })
      : t('eval.rankFew', { min: int.format(d.minCalls) }));

  const anyUndated = d.undated.paid || d.undated.refunded || d.undated.mismatch;
  setText('evaluation-undated', anyUndated ? t('eval.undated', {
    paid: int.format(d.undated.paid), refunded: int.format(d.undated.refunded), mismatch: int.format(d.undated.mismatch),
  }) : '');

  fill('evaluation-trend', (d.trend || []).map((m) => {
    const dir = (direction) => ({ month: m.month, direction });
    return el('tr', {}, [
      el('td', { class: 'nowrap', text: monthLabel(m.month) }),
      el('td', {}, badge(m.open ? 'warning' : 'good', m.open ? '…' : '✓', t(m.open ? 'eval.open' : 'eval.closed'))),
      el('td', { class: 'num' }, drillButton(int.format(m.outbound.calls), { ...dir('outbound'), metric: 'calls' })),
      el('td', { class: 'num' }, drillButton(int.format(m.outbound.closed), { ...dir('outbound'), metric: 'closed' })),
      el('td', { class: 'num' }, drillButton(quotaText(m.outbound.quota), { ...dir('outbound'), metric: 'closed' })),
      el('td', { class: 'num' }, drillButton(int.format(m.inbound.calls), { ...dir('inbound'), metric: 'calls' })),
      el('td', { class: 'num' }, drillButton(int.format(m.inbound.closed), { ...dir('inbound'), metric: 'closed' })),
      el('td', { class: 'num' }, drillButton(quotaText(m.inbound.quota), { ...dir('inbound'), metric: 'closed' })),
    ]);
  }));

  setText('evaluation-note', t('eval.note', { min: int.format(d.minCalls), days: int.format(d.openDays) }));
  if (typeof renderEvaluationAsk === 'function') renderEvaluationAsk(d);
}

function openEvaluationDrill(params) {
  const key = JSON.stringify(params);
  view.evaluationDrillKey = key;
  view.evaluationDrill = null;
  view.evaluationCallId = '';
  view.evaluationCall = null;
  view.evaluationCallError = '';
  renderEvaluationDrill();
  renderEvaluationCall();
  const query = new URLSearchParams({ scope: 'real', month: params.month, metric: params.metric });
  if (params.direction) query.set('direction', params.direction);
  if (params.agent) query.set('agent', params.agent);
  if (params.campaign) query.set('campaign', params.campaign);
  return queued(async () => {
    let data = null;
    let error = '';
    try {
      const response = await fetch(`/api/evaluation/drill?${query}`, { redirect: 'manual', cache: 'no-store' });
      if (response.ok) data = await response.json();
      else error = String(response.status);
    } catch { error = 'network'; }
    if (view.evaluationDrillKey !== key) return;
    view.evaluationDrill = data && data.page === 'evaluationdrill' ? data : { error };
    renderEvaluationDrill();
  });
}

function renderEvaluationDrill() {
  const box = $('evaluation-drill');
  if (!box) return;
  if (!view.evaluationDrillKey) { box.hidden = true; return; }
  box.hidden = false;
  const d = view.evaluationDrill;
  if (!d) {
    setText('evaluation-drill-count', '');
    setText('evaluation-drill-sub', t('app.loading'));
    fill('evaluation-drill-rows', []);
    setText('evaluation-drill-note', '');
    return;
  }
  if (d.error) {
    setText('evaluation-drill-count', '');
    setText('evaluation-drill-sub', t('eval.drillError', { detail: d.error }));
    fill('evaluation-drill-rows', []);
    setText('evaluation-drill-note', '');
    return;
  }
  const parts = [evalMetricText(d.metric), monthLabel(d.month)];
  if (d.direction) parts.push(evalDirectionText(d.direction));
  if (d.agent) parts.push(d.agent);
  if (d.campaign) parts.push(d.campaign);
  setText('evaluation-drill-sub', parts.join(' · '));
  setText('evaluation-drill-count', inBrackets(d.rows.length));
  fill('evaluation-drill-rows', d.rows.length ? d.rows.map((r) => {
    const open = el('button', { type: 'button', class: 'linklike', text: t('eval.openCall'), 'aria-expanded': String(r.id === view.evaluationCallId) });
    open.addEventListener('click', () => openEvaluationCall(r.id));
    const tool = r.toolErrors === null && r.toolFailures === null
      ? missingValue()
      : t('eval.toolPair', { errors: optNumber(r.toolErrors), failures: optNumber(r.toolFailures) });
    return el('tr', { class: r.id === view.evaluationCallId ? 'selected' : '' }, [
      el('td', { class: 'nowrap', text: r.start ? dateTime(r.start) : missingValue() }),
      el('td', { text: evalDirectionText(r.direction) }),
      el('td', { text: optText(r.agent) }),
      el('td', { text: r.outcome ? label('outcome', r.outcome) : missingValue() }),
      el('td', { class: 'num', text: optDuration(r.durationSec) }),
      el('td', { text: r.objection ? label('objection', r.objection) : missingValue() }),
      el('td', { class: 'num', text: optMs(r.responseMedianMs) }),
      el('td', { class: 'num', text: tool }),
      el('td', { text: optText(r.promptVersion) }),
      el('td', { class: 'num', text: r.offers === null || r.offers === undefined ? missingValue() : int.format(r.offers) }),
      el('td', {}, open),
    ]);
  }) : [emptyRow(11, t('eval.drillEmpty'))]);
  const notes = [];
  if (d.archived) notes.push(t('eval.drill.archived'));
  if (d.metric === 'unassigned' || d.withoutCall > 0) notes.push(t('eval.drill.withoutCall', { n: int.format(d.withoutCall ?? 0) }));
  if (d.transactions !== d.rows.length && d.rows.length > 0) notes.push(t('eval.drill.transactions', { n: int.format(d.transactions), rows: int.format(d.rows.length) }));
  setText('evaluation-drill-note', notes.join(' · '));
}

function closeEvaluationDrill() {
  view.evaluationDrillKey = '';
  view.evaluationDrill = null;
  view.evaluationCallId = '';
  view.evaluationCall = null;
  view.evaluationCallError = '';
  renderEvaluationDrill();
  renderEvaluationCall();
}

function openEvaluationCall(id) {
  view.evaluationCallId = id;
  view.evaluationCall = null;
  view.evaluationCallError = '';
  renderEvaluationCall();
  renderEvaluationDrill();
  if (view.data.evaluation) renderEvaluation(view.data.evaluation);
  return queued(async () => {
    let data = null;
    let error = '';
    try {
      const response = await fetch(`/api/evaluation/call?id=${encodeURIComponent(id)}&scope=real`, { redirect: 'manual', cache: 'no-store' });
      if (response.ok) data = await response.json();
      else error = response.status === 404 ? 'gone' : String(response.status);
    } catch { error = 'network'; }
    if (view.evaluationCallId !== id) return;
    view.evaluationCall = data && data.page === 'evaluationcall' ? data : null;
    view.evaluationCallError = view.evaluationCall ? '' : error;
    renderEvaluationCall();
    const box = $('evaluation-call');
    if (box && box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
  });
}

function closeEvaluationCall() {
  view.evaluationCallId = '';
  view.evaluationCall = null;
  view.evaluationCallError = '';
  renderEvaluationCall();
  renderEvaluationDrill();
  if (view.data.evaluation) renderEvaluation(view.data.evaluation);
}

function renderEvaluationCall() {
  const box = $('evaluation-call');
  if (!box) return;
  if (!view.evaluationCallId) { box.hidden = true; return; }
  box.hidden = false;
  const d = view.evaluationCall;
  setText('evaluation-call-name', '');
  if (!d) {
    setText('evaluation-call-sub', '');
    setText('evaluation-call-state', view.evaluationCallError === 'gone' ? t('eval.callGone') : view.evaluationCallError ? t('eval.callError', { detail: view.evaluationCallError }) : t('app.loading'));
    fill('evaluation-call-meta', []);
    setText('evaluation-call-summary', '');
    fill('evaluation-call-langfuse', []);
    fill('evaluation-call-offers', []);
    fill('evaluation-call-appointments', []);
    setText('evaluation-call-transcript-state', '');
    fill('evaluation-call-transcript', []);
    return;
  }
  const c = d.call;
  setText('evaluation-call-name', c.id);
  setText('evaluation-call-sub', [c.agent || missingValue(), evalDirectionText(c.direction), c.start ? dateTime(c.start) : missingValue()].join(' · '));
  setText('evaluation-call-state', '');
  const meta = [
    [t('eval.col.callTime'), c.start ? dateTime(c.start) : missingValue()],
    [t('eval.col.agent'), optText(c.agent)],
    [t('eval.col.direction'), evalDirectionText(c.direction)],
    [t('eval.col.type'), c.type ? label('ctype', c.type) : missingValue()],
    [t('eval.col.outcome'), c.outcome ? label('outcome', c.outcome) : missingValue()],
    [t('eval.col.duration'), optDuration(c.durationSec)],
    [t('eval.col.objection'), c.objection ? label('objection', c.objection) : missingValue()],
    [t('eval.col.prompt'), optText(c.promptVersion)],
    [t('eval.col.responseMedian'), optMs(c.responseMedianMs)],
    [t('eval.col.responseMax'), optMs(c.responseMaxMs)],
    [t('eval.col.measurements'), optNumber(c.responseMeasurements)],
    [t('eval.col.answers'), optNumber(c.assistantMessages)],
    [t('eval.col.overlaps'), optNumber(c.overlaps)],
    [t('eval.col.toolErrors'), optNumber(c.toolErrors)],
    [t('eval.col.toolFailures'), optNumber(c.toolFailures)],
  ];
  fill('evaluation-call-meta', kvRows(meta));
  setText('evaluation-call-summary', c.summary || t('eval.summaryMissing'));
  fill('evaluation-call-langfuse', c.langfuseUrl
    ? [el('a', { href: c.langfuseUrl, target: '_blank', rel: 'noopener noreferrer', text: c.langfuseUrl })]
    : [document.createTextNode(t('eval.langfuseMissing'))]);
  setText('evaluation-call-offers-count', inBrackets(d.call.offers.length));
  fill('evaluation-call-offers', d.call.offers.length
    ? d.call.offers.map((o) => el('p', { class: 'note', text: `${label('offer', o.status)} · ${o.finalPrice === null ? missingValue() : euro(o.finalPrice)}${o.validUntil ? ` · ${dayOnly(o.validUntil)}` : ''}` }))
    : [el('p', { class: 'note', text: t('eval.offersNone') })]);
  setText('evaluation-call-appointments-count', inBrackets(d.call.appointments.length));
  fill('evaluation-call-appointments', d.call.appointments.length
    ? d.call.appointments.map((a) => el('p', { class: 'note', text: [a.start ? dateTime(a.start) : missingValue(), scheduleStatus(a.status), a.execution === 'mensch' ? t('schedule.exec.human') : t('schedule.exec.agent')].join(' · ') }))
    : [el('p', { class: 'note', text: t('eval.appointmentsNone') })]);
  const tdata = d.call.transcript;
  if (tdata.state !== 'ok') {
    setText('evaluation-call-transcript-state', transcriptStateText(tdata.state));
    fill('evaluation-call-transcript', []);
  } else {
    setText('evaluation-call-transcript-state', tdata.itemCount > tdata.items.length
      ? t('transcript.itemsLimited', { shown: int.format(tdata.items.length), n: int.format(tdata.itemCount) })
      : t('transcript.items', { n: int.format(tdata.items.length) }));
    fill('evaluation-call-transcript', tdata.items.map((item) => el('li', { class: `turn turn-${item.role === 'agent' || item.role === 'user' ? item.role : 'tool'}` }, [
      el('div', { class: 'turn-head' }, [el('span', { class: 'turn-who', text: roleText(item.role) }), item.at ? el('span', { text: clock(item.at) }) : null]),
      el('p', { class: 'turn-text', text: item.text }),
    ])));
  }
  if (typeof labelTables === 'function') labelTables();
}


// --- Preise und Ablauf (#840) ----------------------------------------------

function showPricingMessage(message) {
  view.pricingMessage = message;
  setText('pricing-status', t(message.key, message.params || {}));
}

function pricingInput(id, value) {
  const input = el('input', { class: 'price-input', type: 'number', step: '0.01', min: '0', id });
  input.value = value === null || value === undefined ? '' : String(value);
  return input;
}

function pricingButton(labelKey, input, action, id = '') {
  const button = el('button', { type: 'button', class: 'button button-small', text: t(labelKey), ...(id ? { id } : {}) });
  button.disabled = view.pricingBusy;
  button.addEventListener('click', () => {
    const raw = String(input.value ?? '').trim().replace(',', '.');
    const value = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      showPricingMessage({ key: 'pricing.failedValue' });
      return;
    }
    action(value);
  });
  return button;
}

function renderPricing(d) {
  const message = view.pricingMessage;
  setText('pricing-status', message ? t(message.key, message.params || {}) : t('pricing.protectedHint'));
  fill('pricing-channels', (d.channels || []).length ? d.channels.map((c) => {
    const input = pricingInput(`pricing-channel-${c.id}`, c.price);
    const button = pricingButton('pricing.save', input, (value) => {
      const name = c.name || c.id;
      if (c.cost === null || c.cost <= 0) {
        showPricingMessage({ key: 'pricing.costMissing', params: { name } });
        return;
      }
      if (value < c.cost) {
        showPricingMessage({ key: 'pricing.belowCost' });
        return;
      }
      sendPricingAction('channel', c.id, value, c.version, t('pricing.confirmChannel', { name, old: euro(c.price), new: euro(value) }));
    }, `pricing-save-channel-${c.id}`);
    return el('tr', {}, [
      el('td', { text: c.name || '–' }),
      el('td', { class: 'num', text: c.durationDays === null ? '–' : int.format(c.durationDays) }),
      el('td', { class: 'num', text: euro(c.cost) }),
      el('td', { class: 'num', text: euro(c.marketPrice) }),
      el('td', { class: 'num' }, [input]),
      el('td', { class: 'num', text: c.maxDiscount === null ? '–' : `${c.maxDiscount} %` }),
      el('td', { text: t(c.offerable ? 'pricing.offerable' : 'pricing.notOfferable') }),
      el('td', {}, [button]),
    ]);
  }) : [emptyRow(8, t('pricing.emptyChannels'))]);

  fill('pricing-packages', (d.packages || []).length ? d.packages.map((p) => el('tr', {}, [
    el('td', { text: `${p.name || '–'}${p.packageId ? ` (${p.packageId})` : ''}` }),
    el('td', { class: 'num', text: p.durationDays === null ? '–' : int.format(p.durationDays) }),
    el('td', { class: 'num', text: euro(p.cost) }),
    el('td', { class: 'num', text: euro(p.price) }),
    el('td', { class: 'num', text: p.maxDiscount === null ? '–' : `${Math.round(p.maxDiscount * 1000) / 10} %` }),
    el('td', { text: [p.active ? t('pricing.active') : t('pricing.inactive'), p.placeholder ? t('pricing.placeholder') : ''].filter(Boolean).join(' · ') }),
  ])) : [emptyRow(6, t('pricing.emptyPackages'))]);

  fill('pricing-purchases', (d.purchasePrices || []).length ? d.purchasePrices.map((p) => el('tr', {}, [
    el('td', { text: p.service || '–' }),
    el('td', { text: p.type || '–' }),
    el('td', { class: 'num', text: euro(p.price) }),
    el('td', { class: 'num', text: p.durationDays === null ? '–' : int.format(p.durationDays) }),
  ])) : [emptyRow(4, t('pricing.emptyPurchases'))]);

  setText('pricing-placeholder', d.placeholderBlocked ? t('pricing.placeholderBlocked') : t('pricing.placeholderFree'));
  fill('pricing-questions', (d.questions || []).length ? d.questions.map((q) => el('tr', {}, [
    el('td', { class: 'num', text: q.order === null ? '–' : int.format(q.order) }),
    el('td', { text: q.question || '–' }),
    el('td', { text: q.type || '–' }),
    el('td', { text: [q.required ? t('pricing.required') : '', q.active ? t('pricing.active') : t('pricing.inactive'), q.placeholder ? t('pricing.placeholder') : ''].filter(Boolean).join(' · ') }),
  ])) : [emptyRow(4, t('pricing.emptyQuestions'))]);

  fill('pricing-submissions', (d.submissions || []).length ? d.submissions.map((s) => el('tr', {}, [
    el('td', { text: s.id }),
    el('td', { text: `${s.status || '–'}${s.test ? ` · ${t('pricing.test')}` : ''}` }),
    el('td', { text: s.submittedAt ? dateTime(s.submittedAt) : '–' }),
    el('td', { text: [s.invitedAt, s.remindedAt, s.confirmedAt].map((v) => (v ? dateTime(v) : '–')).join(' / ') }),
    el('td', { text: s.note || '–' }),
  ])) : [emptyRow(5, t('pricing.emptySubmissions'))]);
}


// --- Texte (#839) -----------------------------------------------------------

const TEXT_FIELD_KEYS = {
  leitfaden: ['ziel', 'einstieg', 'fragen', 'positionierung', 'einwaende', 'verboten'],
  mail: ['betreff', 'text'],
  statement: ['aussage'],
};
const TEXT_KINDS = ['leitfaden', 'mail', 'statement'];
const TEXT_PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;
const textKindLabel = (kind) => t(`texts.kind.${kind}`);
const textFieldLabel = (key) => t(`texts.field.${key}`);

function textEntry(d) {
  return (d.entries || []).find((entry) => entry.kind === view.textsKind && entry.id === view.textsId) || null;
}

function readTextValues(kind) {
  const values = {};
  for (const key of TEXT_FIELD_KEYS[kind] || []) {
    const field = $(`texts-field-${key}`);
    values[key] = field ? field.value : '';
  }
  return values;
}

/** Reine Hilfe: Felder, die sich gegenüber dem Stand beim Aufbau des Formulars geändert haben. */
function changedTextValuesFor(kind, current, base) {
  const values = {};
  for (const key of TEXT_FIELD_KEYS[kind] || []) {
    if ((current[key] ?? '') !== (base[key] ?? '')) values[key] = current[key] ?? '';
  }
  return values;
}

/** Nur Felder, die sich seit dem Aufbau des Formulars geändert haben; unberührte Felder überschreiben nichts. */
function changedTextValues(kind, baseFields) {
  return changedTextValuesFor(kind, readTextValues(kind), baseFields);
}

function textPreview(kind, values, examples) {
  const parts = {};
  const missing = new Set();
  for (const key of TEXT_FIELD_KEYS[kind] || []) {
    const raw = values[key] || '';
    if (kind === 'mail') {
      parts[key] = raw.replace(TEXT_PLACEHOLDER, (whole, name) => {
        if (/^[a-z0-9_]+$/.test(name) && Object.hasOwn(examples || {}, name)) return examples[name];
        missing.add(name || '(leer)');
        return whole;
      });
    } else {
      parts[key] = raw;
    }
  }
  return { parts, missing: [...missing].sort() };
}

function renderTextPreview() {
  const d = view.data.texts;
  if (!d) return;
  const preview = $('texts-preview');
  if (!preview) return;
  const entry = textEntry(d);
  const { parts, missing } = textPreview(view.textsKind, readTextValues(view.textsKind), d.examples || {});
  const nodes = [];
  for (const key of TEXT_FIELD_KEYS[view.textsKind] || []) {
    nodes.push(el('h3', { text: textFieldLabel(key) }));
    nodes.push(el('pre', { text: parts[key] || '' }));
  }
  preview.replaceChildren(...nodes);
  const names = missing.join(', ');
  setText('texts-missing', missing.length ? t('texts.missing', { names }) : '');
  const save = $('texts-save');
  if (save) save.disabled = view.textsBusy || !entry || missing.length > 0;
  const restore = $('texts-restore');
  if (restore) restore.disabled = view.textsBusy || !entry;
}

function renderTexts(d) {
  const kindSelect = $('texts-kind');
  if (!kindSelect) return;
  if (!TEXT_KINDS.includes(view.textsKind)) view.textsKind = TEXT_KINDS[0];
  fillSelect('texts-kind', TEXT_KINDS.map((kind) => [kind, textKindLabel(kind)]), view.textsKind);
  const entries = (d.entries || []).filter((entry) => entry.kind === view.textsKind);
  if (!entries.some((entry) => entry.id === view.textsId)) view.textsId = entries[0] ? entries[0].id : '';
  fillSelect('texts-entry', entries.map((entry) => [entry.id, entry.title]), view.textsId);
  const entry = textEntry(d);
  const message = view.textsMessage;
  setText('texts-status', message ? t(message.key, message.params || {}) : t('texts.protectedHint'));
  setText('texts-meta', entry ? entry.meta || '' : t('texts.none'));
  const formKey = entry ? `${view.textsKind}:${entry.id}` : 'none';
  const fields = $('texts-fields');
  if (fields && view.textsFormKey !== formKey) {
    view.textsFormKey = formKey;
    if (!entry) {
      view.textsFormFields = null;
      view.textsFormVersion = '';
      fields.replaceChildren(el('p', { class: 'note', text: t('texts.none') }));
    } else {
      // Vergleichsstand und Version des Formulars festhalten; ein Neuladen bei gleichem Eintrag lässt das offene
      // Formular unangetastet, damit unberührte Felder nicht als Änderung gelten und der alte Stand als base gilt.
      view.textsFormFields = { ...entry.fields };
      view.textsFormVersion = entry.version;
      fields.replaceChildren(...(TEXT_FIELD_KEYS[view.textsKind] || []).map((key) => {
        const area = el('textarea', { id: `texts-field-${key}` });
        area.value = entry.fields[key] || '';
        area.addEventListener('input', renderTextPreview);
        return el('label', {}, [el('span', { text: textFieldLabel(key) }), area]);
      }));
    }
  }
  renderTextPreview();
}

function initTexts() {
  const kindSelect = $('texts-kind');
  if (kindSelect) kindSelect.addEventListener('change', () => {
    view.textsKind = kindSelect.value;
    view.textsId = '';
    view.textsFormKey = '';
    view.textsFormFields = null;
    view.textsFormVersion = '';
    view.textsMessage = null;
    if (view.data.texts) renderTexts(view.data.texts);
  });
  const entrySelect = $('texts-entry');
  if (entrySelect) entrySelect.addEventListener('change', () => {
    view.textsId = entrySelect.value;
    view.textsFormKey = '';
    view.textsFormFields = null;
    view.textsFormVersion = '';
    view.textsMessage = null;
    if (view.data.texts) renderTexts(view.data.texts);
  });
  const save = $('texts-save');
  if (save) save.addEventListener('click', () => {
    const entry = view.data.texts ? textEntry(view.data.texts) : null;
    if (!entry) return;
    const baseFields = view.textsFormFields || entry.fields;
    const values = changedTextValues(entry.kind, baseFields);
    if (Object.keys(values).length === 0) {
      view.textsMessage = { key: 'texts.unchanged' };
      if (view.data.texts) renderTexts(view.data.texts);
      return;
    }
    const base = view.textsFormVersion || entry.version;
    // Passt die Version nicht mehr zum Formular, lehnt der Worker mit conflict ab.
    sendTextAction({ action: 'text_save', kind: entry.kind, id: entry.id, base, values }, t('texts.confirmSave'));
  });
  const restore = $('texts-restore');
  if (restore) restore.addEventListener('click', () => {
    const entry = view.data.texts ? textEntry(view.data.texts) : null;
    if (!entry) return;
    sendTextAction({ action: 'text_restore', kind: entry.kind, id: entry.id, base: view.textsFormVersion || entry.version }, t('texts.confirmRestore'));
  });
}

// --- Anrufzeiten und Leitungen (#846) ---------------------------------------

/** Je Zeile ein Knopf „Speichern“; Beginn und Ende des Anruffensters gehen immer zusammen. */
const SETTINGS_ROWS = [['call_days'], ['call_window_start', 'call_window_end'], ['sperrtage'], ['max_parallel_calls'], ['max_attempts']];
/** Fehlercodes des Workers mit eigenem Text (settings.fail.*); alle anderen zeigen den Code. */
const SETTINGS_FAILS = ['weekend_blocked', 'call_days_invalid', 'blocked_days_invalid', 'attempts_invalid', 'window_time_invalid', 'window_order_invalid',
  'window_outside_schedule', 'bad_value', 'over_hard_limit', 'hard_limit_unclear', 'conflict', 'config_key_missing', 'config_key_duplicate', 'not_configured', 'change_unclear'];

function showSettingsMessage(message) {
  view.settingsMessage = message;
  setText('settings-status', message ? t(message.key, message.params || {}) : '');
}

/** `9:00` nimmt der Dispatcher an, das Zeitfeld und der Worker nur `09:00`. */
const settingsInput = (key, value) => (key.startsWith('call_window') && /^\d:\d\d$/.test(value) ? `0${value}` : value);

/** Eingabefeld eines Werts; `change` bekommt jede Eingabe als Text in der Schreibweise von Airtable. */
function settingsField(key, value, change) {
  if (key === 'call_days') {
    const chosen = new Set(value.split(',').map((day) => day.trim()));
    return el('div', { class: 'settings-days', role: 'group', 'aria-label': t('settings.label.call_days') }, ['1', '2', '3', '4', '5'].map((day) => {
      const box = el('input', { type: 'checkbox', id: `settings-day-${day}` });
      box.checked = chosen.has(day);
      box.addEventListener('change', () => {
        if (box.checked) chosen.add(day);
        else chosen.delete(day);
        change(['1', '2', '3', '4', '5'].filter((one) => chosen.has(one)).join(','));
      });
      return el('label', {}, [box, el('span', { text: weekday(`2026-01-0${Number(day) + 4}`) })]); // 2026-01-05 ist ein Montag
    }));
  }
  const input = key === 'sperrtage'
    ? el('textarea', { id: `settings-${key}`, rows: '3' })
    : el('input', { id: `settings-${key}`, ...(key.startsWith('call_window') ? { type: 'time' } : { type: 'number', min: key === 'max_attempts' ? '1' : '0', step: '1' }) });
  input.value = settingsInput(key, value);
  input.addEventListener('input', () => change(input.value));
  return el('label', {}, [el('span', { text: t(`settings.label.${key}`) }), input]);
}

function renderSettings(d) {
  const message = view.settingsMessage;
  setText('settings-status', message ? t(message.key, message.params || {}) : t(d.writable ? 'settings.hint' : 'control.readOnly'));
  // Nur bei einem neuen Stand neu zeichnen: Der Takt von 60 Sekunden nimmt sonst beim Tippen den Fokus weg.
  const drawn = JSON.stringify([state.lang, d.writable, d.settings]);
  if (view.settingsDrawn === drawn) return;
  view.settingsDrawn = drawn;
  const focused = document.activeElement;
  const byKey = new Map(d.settings.map((setting) => [setting.key, setting]));
  fill('settings-rows', SETTINGS_ROWS.map((keys) => {
    const title = el('h3', { text: t(`settings.title.${keys[0]}`) });
    const broken = keys.map((key) => byKey.get(key)).find((setting) => setting.state !== 'ok');
    if (broken) return el('div', { class: 'settings-row' }, [title, el('p', { class: 'note', text: t(`settings.${broken.state}`, { key: broken.key }) })]);
    const draft = view.settingsDraft;
    const fields = keys.map((key) => settingsField(key, draft[key] ? draft[key].value : byKey.get(key).value, (value) => {
      draft[key] = { value, seen: draft[key] ? draft[key].seen : byKey.get(key).value };
      // Eine neue Eingabe macht die Meldung zur vorigen Speicherung ungültig.
      if (view.settingsMessage && !view.settingsBusy) { view.settingsMessage = null; renderSettings(view.data.settings); }
    }));
    const button = el('button', { type: 'button', class: 'button button-small', id: `settings-save-${keys[0]}`, text: t('settings.save') });
    button.disabled = !d.writable;
    button.addEventListener('click', () => {
      if (!keys.some((key) => draft[key])) { showSettingsMessage({ key: 'settings.unchanged' }); return; }
      const values = Object.fromEntries(keys.map((key) => [key, draft[key] ? draft[key].value : settingsInput(key, byKey.get(key).value)]));
      const seen = Object.fromEntries(keys.map((key) => [key, draft[key] ? draft[key].seen : byKey.get(key).value]));
      const shown = (from) => keys.map((key) => from[key] || '–').join(' – ');
      sendSettings(keys, values, seen, t('settings.confirm', { name: t(`settings.title.${keys[0]}`), old: shown(seen), new: shown(values) }));
    });
    return el('div', { class: 'settings-row' }, [
      title,
      el('p', { class: 'note', text: t(`settings.note.${keys[0]}`) }),
      el('p', { class: 'note', text: t('settings.current', { value: keys.map((key) => byKey.get(key).value || '–').join(' – ') }) }),
      el('div', { class: 'settings-fields' }, [...fields, button]),
    ]);
  }));
  // Das neue Element mit derselben ID bekommt den Fokus des ersetzten.
  const renewed = focused && focused.id ? $(focused.id) : null;
  if (renewed && renewed !== focused) renewed.focus();
}

// --- Verbindungen (#845) ----------------------------------------------------

function renderSetup(d) {
  fill('setup-rows', d.systems.map(({ id, code }) => {
    const [kind, icon] = ownOr(SETUP_BADGE, code, ['critical', '✕']);
    // Bei fehlendem oder abgelehntem Zugang nennt der Text, was genau bei diesem System zu hinterlegen ist.
    const step = code === 'not_configured' || code === 'auth' ? `${id}.${code}` : code;
    return el('tr', {}, [
      el('td', {}, el('strong', { text: SETUP_NAME[id] })),
      el('td', {}, badge(kind, icon, t(`setup.state.${code}`))),
      el('td', { text: t(`setup.step.${step}`, { name: SETUP_NAME[id] }) }),
    ]);
  }));
}

// --- Seitenwechsel ---------------------------------------------------------

const PAGE_RENDER = { campaigns: renderCampaigns, leads: renderLeads, schedule: renderSchedule, pricing: renderPricing, calls: renderCalls, evaluation: renderEvaluation, texts: renderTexts, settings: renderSettings, scraping: renderScraping, alerts: renderAlerts, jobgroups: renderJobGroups, setup: renderSetup };

/** Zeichnet eine Seite aus ihrer Antwort; die Übersicht zeichnet app.js selbst. */
function renderPage(page, d) {
  if (d.timezone) state.timezone = d.timezone; // die Seite „Anrufzeiten und Leitungen“ nennt keine
  PAGE_RENDER[page](d);
  if (typeof labelTables === 'function') labelTables();
  if (page === 'leads') {
    if (view.detailId && view.detailScope !== state.scope) openLead(view.detailId);
    else renderLeadDetail();
  }
  if (page === 'calls') {
    if (view.transcriptId && view.transcriptScope !== state.scope) openTranscript(view.transcriptId);
    else renderTranscript();
  }
  if (page === 'evaluation') {
    renderEvaluationDrill();
    renderEvaluationCall();
  }
  pageView(page).hidden = false;
  if (page === 'alerts') {
    const entry = entryFromHash();
    if (entry) {
      const row = document.getElementById(`watch-${entry}`);
      if (row) {
        row.className = `${row.className || ''} watch-target`.trim();
        // Nur beim ersten Ankommen scrollen; spätere Aktualisierungen lassen die Ansicht stehen.
        if (view.focusedEntry !== entry) {
          view.focusedEntry = entry;
          if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
        }
      }
    }
  }
}

/** Blendet genau die offene Seite ein (sofern sie Daten hat) und markiert sie in der Navigation. */
function syncViews() {
  for (const name of PAGES) pageView(name).hidden = name !== view.page || !pageData(name);
  for (const link of document.querySelectorAll('.pages a')) {
    if (link.dataset.page === view.page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // Am Handy: vier Bereiche unten, Unterpunkte darüber (#826).
  // Ein Tipp auf den schon aktiven Bereich bleibt auf der offenen Unterseite.
  const area = PAGE_AREA[view.page] || 'start';
  for (const link of document.querySelectorAll('.bottom-nav a')) {
    const target = link.dataset.area || '';
    if (target === area) {
      link.setAttribute('aria-current', 'page');
      link.setAttribute('href', `#${view.page}`);
    } else {
      link.removeAttribute('aria-current');
      if (Object.hasOwn(AREA_HOME, target)) link.setAttribute('href', `#${AREA_HOME[target]}`);
    }
  }
  for (const [name, id] of [['sales', 'subnav-sales'], ['settings', 'subnav-settings'], ['tech', 'subnav-tech']]) {
    const nav = $(id);
    if (!nav) continue;
    const show = (AREA_PAGES[name] || []).includes(view.page);
    nav.hidden = !show;
    if (show && typeof nav.querySelectorAll === 'function') {
      for (const link of nav.querySelectorAll('a')) {
        if (link.dataset.subpage === view.page) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    }
  }
}

/** Aufruf am Ende von setLang() in app.js: Platzhalter übersetzen und die offene Seite neu zeichnen. */
function afterLang() {
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) node.setAttribute('placeholder', t(node.dataset.i18nPlaceholder));
  if (view.page === 'overview') return;
  syncViews(); // setLang() hat die Übersicht neu gezeichnet und dabei eingeblendet
  if (view.data[view.page]) drawPage(view.page, view.data[view.page]);
  pageBanners(view.data[view.page], state.fetchError);
}

/** Stellt die Seite aus der Adresse (#campaigns …) dar und lädt ihre Daten. */
function showPage() {
  const nextPage = pageFromHash();
  if (nextPage !== view.page || !location.hash.includes('entry=')) view.focusedEntry = '';
  if (nextPage !== view.page) view.settingsMessage = null;
  view.page = nextPage;
  view.problem = null; // die Meldung gehört zur vorigen Seite
  const data = pageData(view.page);
  syncViews();
  // Vorhandene Daten sofort zeigen (mit ihrem Zeitstempel), dann neu laden.
  if (data && view.page === 'overview') render(data);
  else if (data) drawPage(view.page, data);
  state.dataAt = data ? data.dataAt : null;
  if (!data) state.loaded = false;
  pageBanners(data, '');
  renderAge();
  load();
}

/** Aufruf aus start() in app.js, vor dem ersten load(): Seite aus der Adresse übernehmen, Bedienelemente anschließen. */
function initPages() {
  // Reihenfolge mit Absicht: erst alles anschließen, was in einer anderen Fassung der index.html fehlen könnte.
  // Scheitert das, bleibt view.page auf 'overview' und nichts hört auf die Adresse: start() in app.js fängt den
  // Fehler, und load() lädt die Übersicht, auch wenn die Adresse auf eine andere Seite zeigt.
  $('leads-q').addEventListener('input', () => searchLeads(false));
  $('leads-status').addEventListener('change', () => searchLeads(true));
  $('leads-campaign').addEventListener('change', () => searchLeads(true));
  $('history-close').addEventListener('click', closeLead);
  if (typeof initLeadEdit === 'function') initLeadEdit();
  if (typeof initEvaluationAsk === 'function') initEvaluationAsk();
  $('transcript-close').addEventListener('click', closeTranscript);
  const monthInput = $('evaluation-month');
  if (monthInput) monthInput.addEventListener('change', () => {
    view.evaluationMonth = monthInput.value;
    view.evaluationDrillKey = '';
    view.evaluationDrill = null;
    view.evaluationCallId = '';
    view.evaluationCall = null;
    view.evaluationCallError = '';
    renderEvaluationDrill();
    renderEvaluationCall();
    if (view.page === 'evaluation') load();
  });
  const drillClose = $('evaluation-drill-close');
  if (drillClose) drillClose.addEventListener('click', closeEvaluationDrill);
  const callClose = $('evaluation-call-close');
  if (callClose) callClose.addEventListener('click', closeEvaluationCall);
  initTexts();
  const createButton = $('schedule-create');
  if (createButton) createButton.addEventListener('click', () => {
    const leadId = ($('schedule-lead') || {}).value || '';
    const start = toIsoInput(($('schedule-start') || {}).value || '');
    const durationMin = Number((($('schedule-duration') || {}).value || '15').trim());
    const execution = ($('schedule-execution') || {}).value || 'agent';
    if (!leadId) { state.scheduleMessage = { error: 'bad_id' }; renderSchedule(view.data.schedule || {}); return; }
    if (!start) { state.scheduleMessage = { error: 'bad_start' }; renderSchedule(view.data.schedule || {}); return; }
    if (!Number.isInteger(durationMin)) { state.scheduleMessage = { error: 'bad_duration' }; renderSchedule(view.data.schedule || {}); return; }
    sendScheduleAction({ action: 'appointment_create', leadId, start, durationMin, execution }, t('schedule.confirmCreate'));
  });
  for (const name of PAGES) if (!pageView(name)) throw new Error(`Bereich der Seite „${name}“ fehlt in index.html`);
  window.addEventListener('hashchange', showPage);
  view.page = pageFromHash();
  syncViews();
}
