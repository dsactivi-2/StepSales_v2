#!/usr/bin/env node
// Vergleicht die in n8n/workflows/README.md festgehaltenen Workflow-Versionen mit n8n (#1030, #1031).
//
//   N8N_BASE_URL=... N8N_API_KEY=... node n8n/workflows/scripts/version_check.mjs \
//     --readme n8n/workflows/README.md
//
// Liest in n8n nur: GET /api/v1/workflows (mit nextCursor). Braucht nur workflow:list.
// Der Inhalt der Workflows wird hier nicht verglichen; dafür dient compare_export.mjs.
// Ende mit 0 = keine Versionsabweichung, 1 = Abweichung, 2 = Fehler (nichts verglichen,
// README unlesbar, n8n nicht lesbar). Wurde nichts verglichen, endet der Lauf nie mit 0.

import { readFileSync } from 'node:fs';

const LIMIT = 250;
const MAX_PAGES = 100;

class CheckError extends Error {}

function section(text, title) {
  const marker = `\n${title}\n`;
  const start = text.indexOf(marker);
  if (start < 0) throw new CheckError(`Abschnitt „${title}“ fehlt in der README`);
  const rest = text.slice(start + marker.length);
  const end = rest.search(/\n## /);
  return end < 0 ? rest : rest.slice(0, end);
}

function cells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function backticked(value) {
  const match = value.match(/`([^`]+)`/);
  return match ? match[1] : null;
}

function parseReadme(text) {
  const overview = new Map();
  for (const line of section(text, '## Übersicht').split('\n')) {
    if (!line.startsWith('| StepSales – ')) continue;
    const row = cells(line);
    if (row.length < 2 || row[1].startsWith('noch nicht in n8n')) continue;
    const name = row[0].replace(/^StepSales – /, '');
    const id = backticked(row[1]);
    if (!id) throw new CheckError(`Workflow-ID fehlt in der Übersicht bei „${name}“`);
    if (overview.has(name)) throw new CheckError(`Workflow doppelt in der Übersicht: ${name}`);
    overview.set(name, id);
  }

  const workflows = [];
  for (const line of section(text, '## Stand in n8n').split('\n')) {
    if (!line.startsWith('| ') || line.startsWith('| Workflow') || line.startsWith('| ---')) continue;
    const row = cells(line);
    if (row.length < 2 || !row[1].startsWith('`')) continue;
    const name = row[0];
    const version = backticked(row[1]);
    if (!version) throw new CheckError(`Version fehlt in „Stand in n8n“ bei „${name}“`);
    const id = overview.get(name);
    if (!id) throw new CheckError(`Workflow-ID fehlt in der Übersicht bei „${name}“`);
    workflows.push({ name, id, version });
  }
  if (!workflows.length) {
    throw new CheckError('keine Workflows in der Tabelle „Stand in n8n“ gefunden – nichts verglichen');
  }
  return workflows;
}

async function fetchWorkflows() {
  const base = String(process.env.N8N_BASE_URL ?? '').replace(/\/+$/, '');
  const key = String(process.env.N8N_API_KEY ?? '');
  if (!base || !key) throw new CheckError('N8N_BASE_URL oder N8N_API_KEY fehlt');
  const first = `${base}/api/v1/workflows?limit=${LIMIT}`;
  const workflows = [];
  const seenCursors = new Set();
  let url = first;
  let pages = 0;
  while (url) {
    pages += 1;
    if (pages > MAX_PAGES) throw new CheckError('n8n liefert zu viele Seiten Workflows');
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { 'X-N8N-API-KEY': key, Accept: 'application/json' },
      });
    } catch (err) {
      throw new CheckError(`n8n nicht erreichbar (${err && err.message})`);
    }
    if (!response.ok) throw new CheckError(`n8n antwortet mit HTTP ${response.status}`);
    let body;
    try {
      body = await response.json();
    } catch {
      throw new CheckError('n8n liefert kein gültiges JSON');
    }
    if (!body || !Array.isArray(body.data)) {
      throw new CheckError('n8n liefert keine Workflow-Liste (data fehlt)');
    }
    workflows.push(...body.data);
    if (body.nextCursor === undefined || body.nextCursor === null || body.nextCursor === '') {
      url = null;
    } else {
      const cursor = String(body.nextCursor);
      if (seenCursors.has(cursor)) throw new CheckError('n8n liefert denselben cursor erneut');
      seenCursors.add(cursor);
      url = `${first}&cursor=${encodeURIComponent(cursor)}`;
    }
  }
  return workflows;
}

async function check(readmeText, liveWorkflows) {
  const expected = parseReadme(readmeText);
  const live = new Map();
  for (const workflow of liveWorkflows) {
    const id = workflow && workflow.id !== undefined ? String(workflow.id) : '';
    if (!id) continue;
    if (live.has(id)) throw new CheckError(`Workflow-ID doppelt in n8n: ${id}`);
    live.set(id, workflow);
  }
  const drift = [];
  let compared = 0;
  for (const workflow of expected) {
    const found = live.get(workflow.id);
    if (!found) {
      drift.push({ ...workflow, live: '(nicht gefunden)', problem: 'in n8n nicht gefunden' });
      continue;
    }
    compared += 1;
    const liveVersion = typeof found.versionId === 'string' ? found.versionId : '';
    if (liveVersion !== workflow.version) {
      drift.push({
        ...workflow,
        live: liveVersion || '(leer)',
        problem: 'Version in n8n weicht von der README ab',
      });
    }
  }
  if (compared === 0) {
    throw new CheckError('nichts verglichen: kein Workflow der Tabelle in n8n gefunden');
  }
  return { expected: expected.length, compared, drift };
}

function report(result) {
  const lines = [];
  lines.push(`## n8n-Quelltext-Drift (${new Date().toISOString().slice(0, 10)})`);
  lines.push('');
  lines.push(
    `Verglichen: **${result.compared} von ${result.expected} Workflows** (Version in n8n gegen die Tabelle „Stand in n8n“ in \`n8n/workflows/README.md\`).`,
  );
  lines.push('');
  if (!result.drift.length) {
    lines.push('Kein Versions-Drift erkannt.');
    lines.push('');
    lines.push(
      'Der Inhalt der Workflows wurde nicht geprüft. Bei einer neuen Version den Inhalt mit `n8n/workflows/scripts/compare_export.mjs` nach `docs/runbooks/n8n-abgleich.md` vergleichen und die Tabelle danach fortschreiben.',
    );
    return lines.join('\n') + '\n';
  }
  lines.push(`### Abweichungen (${result.drift.length})`);
  lines.push('');
  lines.push('| Workflow | ID | Version in README | Version in n8n | Problem |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const row of result.drift) {
    lines.push(`| ${row.name} | \`${row.id}\` | \`${row.version}\` | \`${row.live}\` | ${row.problem} |`);
  }
  lines.push('');
  lines.push(
    'Die Versionen weichen ab. Den Inhalt mit `n8n/workflows/scripts/compare_export.mjs` nach `docs/runbooks/n8n-abgleich.md` prüfen; nichts in n8n ändern ohne eigenes „bestätige“.',
  );
  return lines.join('\n') + '\n';
}

function parseArgs(argv) {
  const args = { readme: 'n8n/workflows/README.md', help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--readme') args.readme = argv[++i];
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new CheckError(`unbekanntes Argument: ${arg}`);
  }
  if (!args.readme) throw new CheckError('--readme fehlt');
  return args;
}

const USAGE = 'Aufruf: node version_check.mjs --readme <n8n/workflows/README.md>\n';

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err.message}\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  let readmeText;
  try {
    readmeText = readFileSync(args.readme, 'utf8');
  } catch (err) {
    process.stderr.write(`Fehler: README nicht lesbar (${err && err.message})\n`);
    return 2;
  }
  let result;
  try {
    const live = await fetchWorkflows();
    result = await check(readmeText, live);
  } catch (err) {
    process.stderr.write(`Fehler: ${err instanceof CheckError ? err.message : (err && err.message)}\n`);
    return 2;
  }
  process.stdout.write(report(result));
  return result.drift.length ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`Fehler: ${err && err.message}\n`);
  process.exitCode = 2;
}
