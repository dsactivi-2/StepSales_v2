// Seite „Leads“: suchen ohne Suchbegriff in der Adresse, anlegen, bearbeiten, entsperren, Herkunft (#832).
// Wird vor app.js geladen und benutzt dessen Helfer erst beim Aufruf. Kontaktdaten kommen nie vom Worker, nur „vorhanden“.
// Alle Werte gehen über textContent, value und setAttribute in die Seite, nie als HTML.
'use strict';

const LEAD_INPUTS = { Firma: 'company', Telefon: 'phone', 'E-Mail': 'mail', Ansprechpartner: 'contact', Rolle: 'role' };
/** Geöffneter Lead, seine Antwort und die laufende Änderung (nie zwei zugleich). */
const leadEdit = { id: '', data: null, error: '', busy: false, message: null, createMessage: null };

const leadPost = (url, body) => fetch(url, {
  method: 'POST', redirect: 'manual', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
/** Suche der Leads-Seite: Der Begriff kann eine Nummer oder E-Mail sein und steht deshalb im Anfragekörper. */
const postLeadSearch = (url, q) => leadPost(url, { q });

function leadValues(prefix) {
  const values = {};
  for (const [field, name] of Object.entries(LEAD_INPUTS)) {
    const value = $(`${prefix}-${name}`).value.trim();
    if (value) values[field] = value;
  }
  return values;
}
function clearLeadInputs(prefix) {
  for (const name of Object.values(LEAD_INPUTS)) $(`${prefix}-${name}`).value = '';
}

/** Was in den beiden aria-live-Bereichen steht: Neu geschrieben wird nur bei einer Änderung, sonst verliert der Knopf den Fokus. */
const shownMessages = {};

/** Meldung; bei einem doppelten Lead mit Knopf zum vorhandenen. */
function showLeadMessage(id, message) {
  const box = $(id);
  const text = !message ? '' : I18N.de[message.key] ? t(message.key, message.params) : t('leadedit.fail.other', message.params);
  const shown = JSON.stringify([text, (message && message.lead) || '']);
  if (shownMessages[id] === shown) return;
  shownMessages[id] = shown;
  if (!message) { box.replaceChildren(); return; }
  const nodes = [document.createTextNode(text)];
  if (message.lead) {
    const open = el('button', { type: 'button', class: 'linklike', text: t('leadedit.openExisting') });
    open.addEventListener('click', () => openLead(message.lead));
    nodes.push(document.createTextNode(' '), open);
  }
  box.replaceChildren(...nodes);
}

/** Schickt eine bestätigte Aktion; während sie läuft, sind alle Knöpfe gesperrt. Liefert das Ergebnis oder null. */
async function sendLeadAction(body, question, messageKey, doneKey) {
  if (leadEdit.busy || !window.confirm(question)) return null;
  // Inzwischen ein anderer Lead geöffnet: Dort hat das Ergebnis nichts zu suchen.
  const say = (message) => { if (!body.id || leadEdit.id === body.id) leadEdit[messageKey] = message; };
  leadEdit.busy = true;
  say({ key: 'leadedit.saving' });
  drawLeadEdit();
  let result = null;
  try {
    const response = await leadPost('/api/control', { ...body, confirm: true });
    const answer = await response.json().catch(() => null);
    const code = answer && typeof answer.code === 'string' && /^[a-z0-9_]{1,40}$/.test(answer.code) ? answer.code : '';
    if (response.ok && answer && answer.ok === true) result = answer;
    else if (response.type === 'opaqueredirect' || ((response.status === 401 || response.status === 403) && !code)) say({ key: 'banner.session' });
    else say({ key: `leadedit.fail.${code}`, params: { code: code || response.status }, lead: answer && Array.isArray(answer.leads) ? answer.leads[0] : '' });
  } catch {
    // Die Antwort fehlt; die Änderung kann trotzdem angekommen sein.
    say({ key: 'leadedit.fail.change_unclear' });
  }
  leadEdit.busy = false;
  if (result) say({ key: result.changed ? doneKey : 'leadedit.unchanged' });
  drawLeadEdit();
  return result;
}

async function createLead() {
  const values = leadValues('lead-new');
  if (!values.Firma || !values.Telefon) {
    leadEdit.createMessage = { key: 'leadedit.required' };
    drawLeadEdit();
    return;
  }
  const result = await sendLeadAction({ action: 'lead_create', values }, t('leadedit.confirmCreate'), 'createMessage',
    'leadedit.created');
  if (!result) return;
  if (result.eligibility === 'blocked') leadEdit.createMessage = { key: 'leadedit.createdBlocked' };
  clearLeadInputs('lead-new');
  drawLeadEdit();
  load();
  openLead(result.id);
}

async function changeLead(action) {
  const { id, data } = leadEdit;
  if (!data) return;
  let body = { action, id, seen: data.version };
  let question = t('leadedit.confirmUnlock');
  if (action === 'lead_unlock') body = { ...body, reason: $('lead-unlock-reason').value };
  else {
    const values = leadValues('lead-edit');
    if (!Object.keys(values).length) {
      leadEdit.message = { key: 'leadedit.nothing' };
      drawLeadEdit();
      return;
    }
    body = { ...body, values };
    question = t(values.Telefon || values.Firma ? 'leadedit.confirmIdentity' : 'leadedit.confirmUpdate');
  }
  const result = await sendLeadAction(body, question, 'message', action === 'lead_unlock' ? 'leadedit.unlocked' : 'leadedit.saved');
  if (leadEdit.id !== id) return;
  if (result) clearLeadInputs('lead-edit');
  // Auch nach einem Fehler neu lesen: Bei „inzwischen geändert“ ist der gezeigte Stand alt.
  await loadLeadEdit();
  if (result && result.changed) load();
}

function loadLeadEdit() {
  const { id } = leadEdit;
  return queued(async () => {
    let data = null;
    try {
      const response = await fetch(`/api/lead/edit?id=${encodeURIComponent(id)}`, { redirect: 'manual', cache: 'no-store' });
      if (response.ok) data = await response.json();
    } catch { /* bleibt null: unten als Fehler gemeldet */ }
    if (leadEdit.id !== id) return;
    leadEdit.data = data && data.page === 'leadedit' ? data : null;
    leadEdit.error = leadEdit.data ? '' : 'leadedit.loadError';
    drawLeadEdit();
  });
}

/** Aufruf aus renderLeadDetail(): Wechselt der geöffnete Lead, werden Eingaben verworfen und der Stand frisch gelesen. */
function renderLeadEdit() {
  if (leadEdit.id !== view.detailId) {
    Object.assign(leadEdit, { id: view.detailId, data: null, error: '', message: null });
    clearLeadInputs('lead-edit');
    if (leadEdit.id) loadLeadEdit();
  }
  drawLeadEdit();
}

function drawLeadEdit() {
  const d = leadEdit.data;
  $('lead-new-save').disabled = leadEdit.busy;
  showLeadMessage('lead-new-status', leadEdit.createMessage);
  showLeadMessage('lead-edit-status', leadEdit.message);
  const locked = !d || d.dnc || leadEdit.busy;
  $('lead-edit-save').disabled = locked;
  // Auch beim Speichern gesperrt: Danach werden die Felder geleert, Getipptes ginge verloren.
  for (const name of Object.values(LEAD_INPUTS)) {
    $(`lead-edit-${name}`).disabled = locked;
    $(`lead-new-${name}`).disabled = leadEdit.busy;
  }
  $('lead-unlock').hidden = !d || !d.unlockable;
  $('lead-unlock-save').disabled = locked;
  if (!d) {
    setText('lead-edit-sub', leadEdit.id ? t(leadEdit.error || 'app.loading') : '');
    setText('lead-origin-sub', '');
    fill('lead-origin', []);
    return;
  }
  const known = (has) => t(has ? 'leadedit.present' : 'leadedit.absent');
  const hints = { company: d.firma, phone: known(d.has.phone), mail: known(d.has.mail), contact: known(d.has.contact), role: d.role || known(false) };
  for (const [name, hint] of Object.entries(hints)) $(`lead-edit-${name}`).setAttribute('placeholder', hint);
  const reasons = d.reasons.map((code) => label('inreview.reason', code)).join(' · ');
  setText('lead-edit-sub', d.dnc ? t('leadedit.dnc') : [d.eligibility ? label('elig', d.eligibility) : t('elig.none'), reasons].filter(Boolean).join(': '));
  setText('lead-origin-sub', !d.originTotal ? t('leadedit.noOrigin')
    : `${t(d.originOf === 'lead' ? 'leadedit.originLead' : 'leadedit.originCompany')} ${d.originTotal > d.origin.length ? t('leadedit.originLimited', { shown: int.format(d.origin.length), n: int.format(d.originTotal) }) : ''}`.trim());
  fill('lead-origin', d.origin.map((p) => el('tr', {}, [
    el('td', { text: p.source || '–' }),
    el('td', {}, [p.url ? el('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer', text: p.title || p.id }) : document.createTextNode(p.title || p.id)]),
    el('td', { text: p.place || '–' }),
    el('td', { class: 'nowrap', text: p.published ? dayOnly(p.published) : '–' }),
    el('td', { class: 'nowrap', text: p.lastSeen ? dateTime(p.lastSeen) : '–' }),
    el('td', { text: t(p.online ? 'leadedit.online' : 'leadedit.offline') }),
  ])));
  if (typeof labelTables === 'function') labelTables();
}

/** Aufruf aus initPages(). */
function initLeadEdit() {
  $('lead-new-save').addEventListener('click', createLead);
  $('lead-edit-save').addEventListener('click', () => changeLead('lead_update'));
  $('lead-unlock-save').addEventListener('click', () => changeLead('lead_unlock'));
}
