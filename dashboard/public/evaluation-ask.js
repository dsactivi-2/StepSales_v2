// Seite „Auswertung“: Fragen in normaler Sprache (#841). Wird vor app.js geladen und benutzt dessen Helfer erst beim Aufruf.
// Jede Zahl kommt fertig vom Worker und ist ein Knopf in die Anrufliste. Alle Werte gehen über textContent in die Seite.
'use strict';

const evaluationAsk = { ready: false, busy: false, error: null, answer: null }; // error: [Schlüssel, Werte], damit der Sprachwechsel ihn mitnimmt

const askPost = (body) => fetch('/api/evaluation/ask', {
  method: 'POST', redirect: 'manual', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

/** Eine Zahl der Antwort als Knopf in die passende Anrufliste. */
function askButton(answer, figure, previous) {
  const value = previous ? figure.previous : figure.value;
  const label = figure.kind === 'money' ? euro(value) : figure.kind === 'quota' ? quotaText(value) : int.format(value);
  const { month, direction, agent, campaign } = answer.selection;
  return drillButton(label, { month: previous ? answer.previousMonth : month, metric: figure.metric, direction, agent, campaign });
}

function drawEvaluationAsk() {
  const { ready, busy, error, answer } = evaluationAsk;
  $('ask-form').hidden = !ready;
  $('ask-off').hidden = ready;
  $('ask-send').disabled = busy;
  setText('ask-state', busy ? t('ask.busy') : error ? t(...error) : '');
  const box = $('ask-answer');
  box.hidden = !answer || busy;
  if (box.hidden) return;

  const s = answer.selection;
  setText('ask-scope', t('ask.scope', {
    month: monthLabel(s.month),
    direction: s.direction ? evalDirectionText(s.direction) : t('ask.allDirections'),
    agent: s.agent || t('ask.allAgents'),
    campaign: s.campaign ? answer.campaignName : t('ask.allCampaigns'),
  }));
  const figure = (key) => answer.figures.find((f) => f.key === key);
  const notes = [
    answer.state === 'no_data' && t('ask.noData'),
    answer.state === 'rejected' && t('ask.rejected'),
    answer.state === 'unavailable' && t('ask.unavailable'),
    answer.open && t('ask.open'),
    answer.incomplete && t('ask.incomplete'),
  ];
  setText('ask-note', notes.filter(Boolean).join(' '));
  fill('ask-text', (answer.text || []).map((part) => {
    if (part.figure) return askButton(answer, figure(part.figure), part.previous);
    return document.createTextNode(part.month ? monthLabel(part.month) : part.text);
  }));
  $('ask-table').hidden = !answer.figures.length;
  setText('ask-col-month', monthLabel(s.month));
  setText('ask-col-previous', monthLabel(answer.previousMonth));
  fill('ask-figures', answer.figures.map((f) => el('tr', {}, [
    el('td', { text: `${t(`ask.figure.${f.key}`)}${f.missing ? ` ${t('eval.missing', { n: int.format(f.missing) })}` : ''}` }),
    el('td', { class: 'num' }, f.value === null ? document.createTextNode('–') : askButton(answer, f, false)),
    el('td', { class: 'num' }, f.previous === null ? document.createTextNode('–') : askButton(answer, f, true)),
  ])));
  if (typeof labelTables === 'function') labelTables();
}

async function sendEvaluationAsk() {
  const question = $('ask-question').value.trim();
  if (!question || evaluationAsk.busy) return;
  Object.assign(evaluationAsk, { busy: true, error: null, answer: null });
  drawEvaluationAsk();
  try {
    const response = await askPost({ question, lang: state.lang });
    const answer = await response.json().catch(() => null);
    const code = answer && typeof answer.code === 'string' ? answer.code : '';
    if (response.ok && answer && answer.ok === true) evaluationAsk.answer = answer;
    else if (response.type === 'opaqueredirect' || ((response.status === 401 || response.status === 403) && !code)) evaluationAsk.error = ['banner.session'];
    else evaluationAsk.error = I18N.de[`ask.fail.${code}`] ? [`ask.fail.${code}`] : ['ask.fail.other', { code: code || response.status }];
  } catch {
    evaluationAsk.error = ['ask.fail.other', { code: 'network' }];
  }
  evaluationAsk.busy = false;
  drawEvaluationAsk();
}

/** Aufruf aus renderEvaluation(): `ask` sagt, ob die Funktion auf dem Server eingerichtet ist. */
function renderEvaluationAsk(d) {
  evaluationAsk.ready = d.ask === true;
  drawEvaluationAsk();
}

/** Aufruf aus initPages(). */
function initEvaluationAsk() {
  $('ask-form').addEventListener('submit', (event) => { event.preventDefault(); sendEvaluationAsk(); });
}
