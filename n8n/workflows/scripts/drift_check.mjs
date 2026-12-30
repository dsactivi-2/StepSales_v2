#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const COMPARE = join(HERE, 'compare_export.mjs');
const DEFAULT_ROOT = resolve(HERE, '../../..');
const TICKET_PREFIX = 'chore: n8n-Quelltext-Drift erkannt';
const KNOWN_NON_CODE_AREAS = new Set(['Parameter', 'Eigenschaften', 'Notizen', 'Gruppen']);

function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') args.root = resolve(argv[++i]);
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`unbekanntes Argument: ${arg}`);
  }
  return args;
}

function section(text, title) {
  const marker = `\n## ${title}\n`;
  const start = text.indexOf(marker);
  if (start < 0) return '';
  const rest = text.slice(start + marker.length);
  const end = rest.indexOf('\n## ');
  return end < 0 ? rest : rest.slice(0, end);
}

function cells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function parseReadme(text) {
  const entries = [];
  const skipped = [];
  for (const line of section(text, 'Übersicht').split('\n')) {
    if (!line.startsWith('| StepSales – ')) continue;
    const row = cells(line);
    const name = row[0].replace(/^StepSales – /, '');
    if (row[1].startsWith('noch nicht in n8n')) {
      skipped.push({ name, reason: 'noch nicht in n8n' });
      continue;
    }
    const idMatch = row[1].match(/`([A-Za-z0-9]{12,24})`/);
    const sourceMatch = line.match(/`(src\/[A-Za-z0-9._/-]+\.ts)`/);
    if (!sourceMatch && /\bin n8n archiviert\b/i.test(row.join(' '))) {
      skipped.push({ name, reason: 'archiviert' });
      continue;
    }
    if (!idMatch) {
      entries.push({ name, id: '–', source: '', parseError: 'keine Workflow-ID in der README' });
      continue;
    }
    if (!sourceMatch) {
      entries.push({
        name,
        id: idMatch[1],
        source: '',
        parseError: 'keine Quelldatei in der README',
      });
      continue;
    }
    entries.push({ name, id: idMatch[1], source: sourceMatch[1] });
  }

  const known = new Map();
  for (const line of section(text, 'Stand in n8n').split('\n')) {
    if (!line.startsWith('| ') || line.startsWith('| Workflow') || line.startsWith('| ---')) continue;
    const row = cells(line);
    if (row.length < 3) continue;
    const match = row[2].match(/(\d+)\s+von\s+(\d+)/);
    if (!match) continue;
    known.set(row[0], { codeEqual: Number(match[1]), codeTotal: Number(match[2]) });
  }
  return { entries, skipped, known };
}

function oneLine(value, max = 400) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function classify(result, baseline) {
  if (result.equal) return { status: 'equal' };
  const findings = (result.findings || []).map((item) => ({
    area: String(item.area || ''),
    text: String(item.text || ''),
  }));
  const codeFindings = findings.filter((item) => item.area === 'Code');
  const nonCode = findings.filter((item) => item.area !== 'Code');
  const counts = result.counts || {};
  const expected = baseline && Number.isInteger(baseline.codeTotal) ? baseline : null;
  const countsMatch = Boolean(
    expected
      && counts.codeNodes === expected.codeTotal
      && counts.codeEqual === expected.codeEqual,
  );
  const nonCodeKnown = nonCode.every((item) => KNOWN_NON_CODE_AREAS.has(item.area));
  if (
    countsMatch
    && nonCodeKnown
    && (expected.codeEqual < expected.codeTotal || codeFindings.length === 0)
  ) {
    const reason = expected.codeEqual < expected.codeTotal
      ? `wie in der README dokumentiert (Code ${counts.codeEqual} von ${counts.codeNodes})`
      : 'wie in der README dokumentierte Abweichung außerhalb des Codes';
    return { status: 'known', reason, findings };
  }
  let reason;
  if (!expected) reason = 'keine bekannte Abweichung in der README geführt';
  else if (!countsMatch) {
    reason = `Code ${counts.codeEqual} von ${counts.codeNodes}, README nennt ${expected.codeEqual} von ${expected.codeTotal}`;
  } else if (!nonCodeKnown) reason = 'Abweichung außerhalb der dokumentierten Bereiche';
  else reason = 'Abweichung nicht als bekannt dokumentiert';
  return { status: 'drift', reason, findings };
}

function compareFile(root, entry, data) {
  const folder = mkdtempSync(join(tmpdir(), 'n8n-drift-'));
  try {
    const exportFile = join(folder, `${entry.id}.json`);
    writeFileSync(exportFile, JSON.stringify(data), 'utf8');
    const proc = spawnSync(
      process.execPath,
      [COMPARE, '--export', exportFile, '--source', join(root, 'n8n/workflows', entry.source), '--json'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    if (proc.error) return { status: 'unchecked', reason: `Vergleich nicht startbar: ${oneLine(proc.error.message)}` };
    if (proc.status !== 0 && proc.status !== 1) {
      const detail = oneLine(proc.stderr || proc.stdout || `Exit ${proc.status}`);
      return { status: 'unchecked', reason: `Vergleich Exit ${proc.status}: ${detail}` };
    }
    let result;
    try {
      result = JSON.parse(proc.stdout);
    } catch {
      return { status: 'unchecked', reason: 'Vergleich lieferte kein JSON' };
    }
    if (result.equal === true && proc.status === 0) return { status: 'equal' };
    if (result.equal === false && proc.status === 1) return { ...classify(result, entry.baseline), result };
    return { status: 'unchecked', reason: `Vergleich Exit ${proc.status} passt nicht zum Ergebnis` };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function checkWorkflow(root, workflow, known, apiKey, baseUrl) {
  const entry = { ...workflow, baseline: known.get(workflow.name) };
  if (workflow.parseError) return { ...entry, status: 'unchecked', reason: workflow.parseError };
  const sourceFile = join(root, 'n8n/workflows', workflow.source);
  if (!existsSync(sourceFile)) {
    return { ...entry, status: 'unchecked', reason: `Quelldatei fehlt: ${workflow.source}` };
  }
  const url = `${baseUrl.replace(/\/+$/, '')}/api/v1/workflows/${encodeURIComponent(workflow.id)}`;
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { 'X-N8N-API-KEY': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    return { ...entry, status: 'unchecked', reason: `n8n nicht erreichbar (${error && error.name ? error.name : 'Fehler'})` };
  }
  if (!response.ok) return { ...entry, status: 'unchecked', reason: `n8n antwortet HTTP ${response.status}` };
  let data;
  try {
    data = await response.json();
  } catch {
    return { ...entry, status: 'unchecked', reason: 'n8n-Antwort ist kein gültiges JSON' };
  }
  if (!data || typeof data !== 'object') {
    return { ...entry, status: 'unchecked', reason: 'n8n-Antwort enthält keine Workflow-Definition' };
  }
  return { ...entry, ...compareFile(root, entry, data) };
}

function escapeCell(text) {
  return String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

function formatFindings(item) {
  const details = (item.findings || []).map((finding) => `[${finding.area}] ${finding.text}`);
  return [item.reason, ...details].filter(Boolean).join('; ');
}

function buildReport(date, results, skipped) {
  const count = (status) => results.filter((item) => item.status === status).length;
  const unchecked = count('unchecked');
  const compared = results.length - unchecked;
  const lines = [
    `## n8n-Quelltext-Drift (${date})`,
    '',
    `Workflows verglichen: ${compared} von ${results.length}`,
    `gleich: ${count('equal')} · bekannte Abweichung: ${count('known')} · Drift: ${count('drift')} · nicht geprüft: ${unchecked}`,
  ];
  if (skipped.length) {
    lines.push(`Übersprungen: ${skipped.map((item) => `${item.name} (${item.reason})`).join(', ')}`);
  }
  lines.push('');

  const drift = results.filter((item) => item.status === 'drift');
  if (drift.length) {
    lines.push('### Abweichungen', '', '| Workflow | ID | Befund |', '| --- | --- | --- |');
    for (const item of drift) lines.push(`| ${escapeCell(item.name)} | \`${item.id}\` | ${escapeCell(formatFindings(item))} |`);
    lines.push('');
  }
  const known = results.filter((item) => item.status === 'known');
  if (known.length) {
    lines.push('### Bekannte Abweichungen', '', '| Workflow | ID | Grund |', '| --- | --- | --- |');
    for (const item of known) lines.push(`| ${escapeCell(item.name)} | \`${item.id}\` | ${escapeCell(item.reason)} |`);
    lines.push('');
  }
  if (unchecked) {
    lines.push('### Nicht geprüft', '', '| Workflow | ID | Grund |', '| --- | --- | --- |');
    for (const item of results.filter((entry) => entry.status === 'unchecked')) {
      lines.push(`| ${escapeCell(item.name)} | \`${item.id}\` | ${escapeCell(item.reason)} |`);
    }
    lines.push('');
  }
  if (!drift.length) {
    lines.push('✅ **Kein neuer Drift erkannt.**');
    if (unchecked) lines.push(`**${unchecked} Workflow(s) nicht geprüft** – nicht als gleich gewertet.`);
    else lines.push('Quelltext und n8n sind gleich oder nur wie in der README dokumentiert abweichend.');
  }
  return lines.join('\n') + '\n';
}

function gh(args) {
  const proc = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (proc.error) return { ok: false, error: proc.error.message };
  if (proc.status !== 0) {
    return { ok: false, error: oneLine(proc.stderr || proc.stdout || `Exit ${proc.status}`) };
  }
  return { ok: true, stdout: proc.stdout };
}

function ensureTicket(report, date) {
  const repo = process.env.GH_REPO;
  if (!repo) return { ok: false, error: 'GH_REPO fehlt' };
  const listed = gh(['issue', 'list', '--repo', repo, '--state', 'open', '--limit', '200', '--json', 'number,title,author']);
  if (!listed.ok) return { ok: false, error: `offene Tickets nicht lesbar: ${listed.error}` };
  let issues;
  try {
    issues = JSON.parse(listed.stdout);
  } catch {
    return { ok: false, error: 'Ticket-Liste ist kein JSON' };
  }
  const existing = issues
    .filter((issue) => issue && issue.title && issue.title.startsWith(TICKET_PREFIX))
    .filter((issue) => issue.author && typeof issue.author === 'object' && issue.author.login === 'github-actions[bot]')
    .sort((a, b) => a.number - b.number)[0];
  const server = (process.env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/+$/, '');
  const run = process.env.GITHUB_RUN_ID
    ? `${server}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : '';
  const footer = [
    '',
    '---',
    'Bitte den Quelltext in `n8n/workflows/src/` abgleichen: [`docs/runbooks/n8n-abgleich.md`](docs/runbooks/n8n-abgleich.md)',
    ...(run ? [`[Lauf ansehen](${run})`] : []),
    '',
  ].join('\n');
  const folder = mkdtempSync(join(tmpdir(), 'n8n-drift-issue-'));
  try {
    const bodyFile = join(folder, 'issue.md');
    writeFileSync(bodyFile, report + footer, 'utf8');
    if (existing) {
      const edited = gh(['issue', 'edit', String(existing.number), '--repo', repo, '--body-file', bodyFile]);
      if (!edited.ok) return { ok: false, error: `Ticket #${existing.number} nicht aktualisierbar: ${edited.error}` };
      return { ok: true, message: `Drift-Ticket #${existing.number} aktualisiert.` };
    }
    const created = gh([
      'issue', 'create', '--repo', repo,
      '--title', `${TICKET_PREFIX} (${date})`,
      '--body-file', bodyFile,
      '--label', 'type:chore,area:n8n,prio:p2',
    ]);
    if (!created.ok) return { ok: false, error: `Ticket nicht anlegbar: ${created.error}` };
    return { ok: true, message: `Drift-Ticket angelegt: ${oneLine(created.stdout)}` };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`Fehler: ${error.message}`);
    return 2;
  }
  if (args.help) {
    console.log('Aufruf: node drift_check.mjs [--root <repo>]');
    return 0;
  }
  const apiKey = process.env.N8N_API_KEY || '';
  const baseUrl = process.env.N8N_BASE_URL || '';
  if (!apiKey || !baseUrl) {
    console.log('N8N_API_KEY oder N8N_BASE_URL nicht gesetzt. Drift-Check übersprungen.');
    return 0;
  }
  const readmeFile = join(args.root, 'n8n/workflows/README.md');
  let text;
  try {
    text = readFileSync(readmeFile, 'utf8');
  } catch (error) {
    console.error(`Fehler: README nicht lesbar: ${oneLine(error.message)}`);
    return 2;
  }
  const { entries, skipped, known } = parseReadme(text);
  if (!entries.length) {
    console.error('Fehler: keine Workflows in der README-Übersicht gefunden');
    return 2;
  }
  const results = [];
  for (const entry of entries) {
    results.push(await checkWorkflow(args.root, entry, known, apiKey, baseUrl));
  }
  const date = new Date().toISOString().slice(0, 10);
  const report = buildReport(date, results, skipped);
  process.stdout.write(report);
  const drift = results.filter((item) => item.status === 'drift').length;
  const unchecked = results.filter((item) => item.status === 'unchecked').length;
  if (drift) {
    const ticket = ensureTicket(report, date);
    if (!ticket.ok) {
      console.error(`Fehler: ${ticket.error}`);
      return 2;
    }
    console.log(ticket.message);
  }
  if (unchecked) return 2;
  return drift ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`Fehler: ${error && error.message}`);
  process.exitCode = 2;
}
