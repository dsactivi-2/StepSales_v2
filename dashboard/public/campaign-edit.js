// Seite „Kampagnen“ (#831): neue Kampagne als Entwurf anlegen, bestehende bearbeiten, pausieren und fortsetzen.
// Nutzt el, t, fill, setText, $ und view aus pages.js/app.js sowie postControl und sendControl aus app.js.
'use strict';

/** Reihenfolge und Eingabeart der Felder; was gespeichert werden darf, entscheidet nur src/campaign-edit.ts. */
const CAMPAIGN_FIELDS = [
  ['Kampagne', 'name', 'text', { maxlength: '120' }],
  ['Kampagnen-ID', 'id', 'text', { maxlength: '40' }],
  ['Produkt', 'product', 'area', { maxlength: '600' }],
  ['Ziel', 'goal', 'area', { maxlength: '600' }],
  ['Verantwortlich', 'responsible', 'text', { maxlength: '120' }],
  ['Start', 'start', 'date', {}],
  ['Ende', 'end', 'date', {}],
  ['Priorität', 'priority', 'number', { min: '1', max: '99', step: '1' }],
  ['Anteil Leitungen %', 'share', 'number', { min: '0', max: '100', step: '1' }],
  ['Tageslimit Anrufe', 'limit', 'number', { min: '0', step: '1' }],
  ['Inbound-Bezug', 'inbound', 'area', { maxlength: '600' }],
  ['Inbound-Hinweise', 'hints', 'area', {}],
  ['Notiz', 'note', 'area', { maxlength: '2000' }],
];
/** Codes des Workers mit eigenem Text (campform.fail.*); alle anderen zeigen den Code. */
const CAMPAIGN_FAILS = ['name_invalid', 'id_invalid', 'product_invalid', 'text_too_long', 'date_invalid', 'period_invalid', 'priority_invalid',
  'share_invalid', 'limit_invalid', 'hints_invalid', 'campaign_exists', 'conflict', 'not_configured', 'change_unclear'];

/** open: '' = zu, 'new' = neue Kampagne, sonst die Record-ID. seen: Stand aus Airtable. draft: getippte Werte. */
const campForm = { open: '', seen: {}, draft: {}, test: false, busy: false, writable: false, message: null, drawn: '' };

function showCampaignMessage(message) {
  campForm.message = message;
  setText('camp-form-status', message ? t(message.key, message.params || {}) : '');
}

/** Solange gespeichert wird, sind die Felder gesperrt: Was dann noch getippt würde, ginge beim Schließen verloren. */
function lockCampaignForm() {
  // Die Kampagnen-ID ändert sich nach dem Anlegen nie; Testdaten gibt es nur beim Anlegen.
  const fixed = campForm.open !== 'new';
  for (const [name, key] of CAMPAIGN_FIELDS) $(`camp-form-${key}`).disabled = campForm.busy || (fixed && name === 'Kampagnen-ID');
  $('camp-form-test').disabled = campForm.busy || fixed;
}

function closeCampaignForm() {
  Object.assign(campForm, { open: '', seen: {}, draft: {}, test: false });
  drawCampaignForm();
}

/** Liest den Stand frisch aus Airtable; null, wenn das nicht geht (die Meldung steht dann da). */
async function readCampaign(id) {
  let code = 'network';
  try {
    const response = await fetch(`/api/campaign?id=${encodeURIComponent(id)}`, { redirect: 'manual', cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (response.ok && body && body.state) return body;
    code = response.type === 'opaqueredirect' || response.status === 401 || response.status === 403 ? 'session' : String((body && body.source && body.source.code) || response.status);
  } catch { /* keine Verbindung */ }
  showCampaignMessage(code === 'session' ? { key: 'banner.session' } : { key: 'campform.loadFailed', params: { code } });
  return null;
}

async function openCampaignForm(id) {
  if (campForm.busy) return;
  if (Object.keys(campForm.draft).length && !window.confirm(t('campform.discard'))) return;
  closeCampaignForm();
  showCampaignMessage(null);
  if (id !== 'new') {
    campForm.busy = true;
    showCampaignMessage({ key: 'campform.loading' });
    const read = await readCampaign(id);
    campForm.busy = false;
    if (!read) return;
    showCampaignMessage(null);
    Object.assign(campForm, { seen: read.state, test: read.test });
  }
  campForm.open = id;
  drawCampaignForm();
  const first = $('camp-form-name');
  first.scrollIntoView({ block: 'center' });
  first.focus();
}

async function saveCampaign() {
  if (campForm.busy) return;
  const { open, seen, draft, test } = campForm;
  const creating = open === 'new';
  // „1e“ oder ein halbes Datum meldet der Browser als leeren Text: Das darf keine Grenze still löschen.
  const bad = CAMPAIGN_FIELDS.find(([, key]) => ($(`camp-form-${key}`).validity || {}).badInput);
  if (bad) { showCampaignMessage({ key: 'campform.badInput', params: { field: t(`campform.f.${bad[1]}`) } }); return; }
  const values = Object.fromEntries(Object.entries(draft).filter(([name, value]) => value !== (seen[name] || '')));
  if (!Object.keys(values).length) { showCampaignMessage({ key: 'campform.unchanged' }); return; }
  const fields = CAMPAIGN_FIELDS.filter(([name]) => name in values)
    .map(([name, key, kind]) => t(`campform.f.${key}`) + (kind === 'area' ? '' : `: ${seen[name] || '–'} → ${values[name] || '–'}`)).join(', ');
  // Aktiv oder Test: Der Dispatcher kann die Kampagne wählen, auch wenn sie erst durch diese Änderung (Start, Ende) an der Reihe ist.
  const live = seen.Status === 'Aktiv' || seen.Status === 'Test';
  const question = creating
    ? t('campform.confirmCreate', { name: values.Kampagne || '–' })
    : t('campform.confirmEdit', { name: seen.Kampagne || seen['Kampagnen-ID'], fields }) + (live ? ` ${t('campform.confirmLive', { status: label('cstatus', seen.Status) })}` : '');
  if (!window.confirm(question)) return;
  campForm.busy = true;
  lockCampaignForm();
  showCampaignMessage({ key: 'settings.saving' });
  const message = await postControl(creating
    ? { action: 'campaign_create', values, test }
    : { action: 'campaign_update', id: open, values, seen });
  const code = message.key === 'control.failed' ? message.params.code : '';
  // Von jemand anderem geändert: den neuen Stand holen. Getipptes bleibt nur in Feldern stehen, die sonst niemand geändert hat.
  const fresh = code === 'conflict' ? await readCampaign(open) : null;
  campForm.busy = false;
  lockCampaignForm();
  if (fresh) {
    for (const name of Object.keys(draft)) if (fresh.state[name] !== seen[name]) delete draft[name];
    campForm.seen = fresh.state;
    drawCampaignForm();
    $('camp-form-save').focus();
  }
  if (message.key === 'control.done' || message.key === 'control.unchanged') {
    closeCampaignForm();
    $('camp-form-new').focus();
    showCampaignMessage({ key: creating ? (message.key === 'control.done' ? 'campform.created' : 'campform.existed') : message.key });
  } else {
    showCampaignMessage(CAMPAIGN_FAILS.includes(code) ? { key: `campform.fail.${code}` } : message);
  }
  load();
}

function campaignInput([name, key, kind, limits]) {
  const input = el(kind === 'area' ? 'textarea' : 'input', { id: `camp-form-${key}`, ...(kind === 'area' ? { rows: '3' } : { type: kind }), ...limits });
  input.value = name in campForm.draft ? campForm.draft[name] : campForm.seen[name] || '';
  input.addEventListener('input', () => { campForm.draft[name] = input.value; });
  return el('label', {}, [el('span', { text: t(`campform.f.${key}`) }), input]);
}

/** Zeichnet das Formular; gleicher Stand bleibt stehen, damit der Takt von 60 Sekunden beim Tippen nicht stört. */
function drawCampaignForm() {
  if (!$('camp-form')) return; // ältere index.html
  if (campForm.message) showCampaignMessage(campForm.message);
  const drawn = JSON.stringify([state.lang, campForm.open, campForm.seen, campForm.writable]);
  if (campForm.drawn === drawn) return;
  campForm.drawn = drawn;
  const button = (key, id, job, off = false) => {
    const node = el('button', { type: 'button', class: 'button', id, text: t(key) });
    node.disabled = off;
    node.addEventListener('click', job);
    return node;
  };
  const link = (page, key) => el('a', { href: `#${page}`, text: t(key) });
  if (!campForm.open) {
    fill('camp-form', [
      button('campform.new', 'camp-form-new', () => openCampaignForm('new'), !campForm.writable),
      ...(campForm.writable ? [] : [el('p', { class: 'note', text: t('control.readOnly') })]),
    ]);
    return;
  }
  const creating = campForm.open === 'new';
  const test = el('input', { type: 'checkbox', id: 'camp-form-test' });
  test.checked = campForm.test;
  test.addEventListener('change', () => { campForm.test = test.checked; });
  fill('camp-form', [
    el('h3', { text: creating ? t('campform.titleNew') : t('campform.titleEdit', { name: campForm.seen.Kampagne || campForm.seen['Kampagnen-ID'], status: label('cstatus', campForm.seen.Status) }) }),
    el('p', { class: 'note', text: t('campform.hint') }),
    el('p', { class: 'note' }, [link('texts', 'campform.toTexts'), document.createTextNode(' · '), link('pricing', 'campform.toPricing')]),
    el('div', { class: 'settings-fields' }, CAMPAIGN_FIELDS.map(campaignInput)),
    el('p', {}, el('label', {}, [test, document.createTextNode(' '), el('span', { text: t('import.test') })])),
    el('div', { class: 'filters filters-inner' }, [
      button(creating ? 'campform.create' : 'settings.save', 'camp-form-save', saveCampaign, !campForm.writable),
      button('campform.cancel', 'camp-form-cancel', () => { if (!campForm.busy) { closeCampaignForm(); showCampaignMessage(null); } }),
    ]),
  ]);
  lockCampaignForm();
}

/** Von renderCampaigns() bei jedem neuen Stand aufgerufen. */
function syncCampaignForm(d) {
  campForm.writable = d.writable === true;
  drawCampaignForm();
}

/** Knöpfe einer Kampagnenkarte. Pausieren und Fortsetzen nutzen den Schalter der Karte „Steuerung“. */
function campaignButtons(d, c) {
  if (d.writable !== true) return null;
  const name = c.name || c.key || c.id;
  // Feste id: renderCampaigns() gibt dem neu gezeichneten Knopf den Fokus zurück, auch nach Pausieren ↔ Fortsetzen.
  const button = (key, kind, job) => {
    const node = el('button', { type: 'button', class: 'button button-small', id: `camp-${kind}-${c.id}`, text: t(key), 'aria-label': `${t(key)}: ${name}` });
    node.addEventListener('click', job);
    return node;
  };
  const running = c.status === 'Aktiv';
  return el('div', { class: 'filters filters-inner' }, [
    button('campform.edit', 'edit', () => openCampaignForm(c.id)),
    running || c.status === 'Pausiert' ? button(running ? 'control.pause' : 'control.resume', 'switch', () => sendControl(
      { action: 'campaign_status', id: c.id, value: running ? 'Pausiert' : 'Aktiv' },
      t(running ? 'control.confirmPause' : 'control.confirmResume', { name }),
    )) : null,
  ].filter(Boolean));
}
