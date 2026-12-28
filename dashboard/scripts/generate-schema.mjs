#!/usr/bin/env node
// Erzeugt aus airtable/schema.json Typen, Feldlisten und einfache Formulare für Voice Control (#828).
// Nicht von Hand ändern, was dieser Generator schreibt. Aufruf im Ordner dashboard:
//   npm run generate:schema     schreibt die Dateien neu
//   npm run check:schema        prüft nur, ob die Dateien zum Schema passen (CI)
//
// Personen- und Schlüsselfelder werden nur ausgegeben, wenn sie in schema-generator.json ausdrücklich
// freigegeben sind. Einfache Formulare entstehen nur für Tabellen in SIMPLE_FORM_TABLES; alles, was
// Anrufe auslöst, Geld kostet oder Live-Systeme ändert, bleibt Handarbeit.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DASHBOARD_DIR = resolve(HERE, '..');
export const REPO_ROOT = resolve(DASHBOARD_DIR, '..');
export const SCHEMA_PATH = join(REPO_ROOT, 'airtable', 'schema.json');
export const CONFIG_PATH = join(DASHBOARD_DIR, 'schema-generator.json');
export const GENERATED_TS = 'src/generated/airtable-schema.ts';
export const GENERATED_FORMS = 'public/generated/schema-forms.js';

// Nur diese harmlosen Tabellen bekommen erzeugte einfache Formulare. Alles andere (Config, Kanäle,
// Kampagnen, Anrufe, Angebote, Zahlungen, Lead-Regeln, Aktionen, …) bleibt bewusst Handarbeit.
export const SIMPLE_FORM_TABLES = new Set([
  'Abfrageliste',
  'Berufsgruppen-Berichte',
  'Firmen',
  'Fehler-Log',
  'Mail-Vorlagen',
  'Marketing-Aussagen',
  'Suchbegriff-Vorschläge',
  'Termine',
]);

// Muster für Personen-, Schlüssel- und Gesprächsinhaltsfelder. Geprüft wird der Feldname; zusätzlich
// gelten die Airtable-Typen email und phoneNumber immer als sensibel.
const SENSITIVE_PATTERNS = [
  ['person', /ansprechpartner|^kontakt\b|empfänger$|^rechnung (straße|plz|ort)$/i],
  ['phone', /telefon|anrufer-nummer/i],
  ['email', /e-?mail/i],
  ['key', /(^|[^a-zäöüß])(token|secret|passwort|password|schlüssel|session|key)([^a-zäöüß]|$)/i],
  ['conversation', /zusammenfassung|anrufhistorie|kontext für agent|info für die agentin|^antworten$/i],
];

/** Grund, warum ein Feld nicht ohne Freigabe ausgegeben wird, oder null. */
export function sensitiveReason(field) {
  if (field.type === 'email') return 'email';
  if (field.type === 'phoneNumber') return 'phone';
  for (const [reason, pattern] of SENSITIVE_PATTERNS) if (pattern.test(field.name)) return reason;
  return null;
}

/** Liest und prüft schema-generator.json. Freigaben brauchen Person, Datum und Begründung. */
export function validateConfig(config, schema) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('schema-generator.json: Objekt erwartet');
  const unknown = Object.keys(config).filter((key) => key !== 'approvedSensitiveFields');
  if (unknown.length) throw new Error(`schema-generator.json: unbekannte Schlüssel ${unknown.join(', ')}`);
  const approvals = config.approvedSensitiveFields;
  if (!Array.isArray(approvals)) throw new Error('schema-generator.json: approvedSensitiveFields muss eine Liste sein');
  const approved = new Map();
  for (const [index, entry] of approvals.entries()) {
    const where = `schema-generator.json: approvedSensitiveFields[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${where}: Objekt erwartet`);
    const allowedKeys = new Set(['table', 'field', 'approvedBy', 'date', 'reason']);
    const extra = Object.keys(entry).filter((key) => !allowedKeys.has(key));
    if (extra.length) throw new Error(`${where}: unbekannte Schlüssel ${extra.join(', ')}`);
    for (const key of ['table', 'field', 'approvedBy', 'date', 'reason']) {
      if (typeof entry[key] !== 'string' || !entry[key].trim()) throw new Error(`${where}: ${key} fehlt`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) throw new Error(`${where}: date muss JJJJ-MM-TT sein`);
    if (entry.reason.trim().length < 10) throw new Error(`${where}: reason muss mindestens 10 Zeichen lang sein`);
    const table = schema.tables.find((t) => t.name === entry.table);
    if (!table) throw new Error(`${where}: Tabelle ${entry.table} fehlt im Schema`);
    const field = table.fields.find((f) => f.name === entry.field);
    if (!field) throw new Error(`${where}: Feld ${entry.table}.${entry.field} fehlt im Schema`);
    if (!sensitiveReason(field)) throw new Error(`${where}: ${entry.table}.${entry.field} ist kein sensibles Feld`);
    const key = `${entry.table}.${entry.field}`;
    if (approved.has(key)) throw new Error(`${where}: ${key} ist doppelt freigegeben`);
    approved.set(key, { ...entry, reason: sensitiveReason(field) });
  }
  return approved;
}

const stringTypes = new Set(['singleLineText', 'multilineText', 'email', 'phoneNumber', 'url', 'date', 'dateTime', 'createdTime', 'lastModifiedTime']);
const numberTypes = new Set(['number', 'currency', 'percent']);
const computedTypes = new Set(['formula', 'rollup', 'multipleLookupValues', 'createdTime', 'lastModifiedTime', 'lastModifiedBy']);
const formInputs = {
  singleLineText: 'text',
  multilineText: 'textarea',
  email: 'email',
  phoneNumber: 'tel',
  url: 'url',
  date: 'date',
  dateTime: 'datetime-local',
  number: 'number',
  currency: 'number',
  percent: 'number',
  checkbox: 'checkbox',
  singleSelect: 'select',
  multipleSelects: 'select',
};

function tsType(field) {
  if (stringTypes.has(field.type)) return 'string';
  if (numberTypes.has(field.type)) return 'number';
  if (field.type === 'checkbox') return 'boolean';
  if (field.type === 'singleSelect') {
    const choices = Array.isArray(field.choices) && field.choices.length ? field.choices : null;
    return choices ? choices.map((choice) => JSON.stringify(choice)).join(' | ') : 'string';
  }
  if (field.type === 'multipleSelects') {
    const choices = Array.isArray(field.choices) && field.choices.length ? field.choices : null;
    return choices ? `Array<${choices.map((choice) => JSON.stringify(choice)).join(' | ')}>` : 'string[]';
  }
  if (field.type === 'multipleRecordLinks') return 'string[]';
  if (field.type === 'multipleAttachments') return 'SchemaAttachment[]';
  if (field.type === 'lastModifiedBy') return '{ id?: string; name?: string }';
  if (computedTypes.has(field.type)) return 'unknown';
  return 'unknown';
}

function interfaceName(table) {
  const ascii = table
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss');
  return ascii
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function fieldMeta(table, field, approval) {
  const reason = sensitiveReason(field);
  if (reason && !approval) return null;
  const meta = { id: field.id, name: field.name, type: field.type };
  if (field.primary) meta.primary = true;
  if (Array.isArray(field.choices) && field.choices.length) meta.choices = field.choices;
  if (field.linksTo) meta.linksTo = field.linksTo;
  if (reason && approval) meta.sensitive = reason;
  return meta;
}

function formField(field) {
  const input = formInputs[field.type];
  if (!input || computedTypes.has(field.type)) return null;
  const item = { name: field.name, input };
  if (field.type === 'singleSelect' || field.type === 'multipleSelects') {
    if (Array.isArray(field.choices) && field.choices.length) item.choices = field.choices;
    if (field.type === 'multipleSelects') item.multiple = true;
  }
  if (field.primary) item.primary = true;
  return item;
}

function renderTs(schema, approvals) {
  const lines = [
    '// AUTO-GENERATED by dashboard/scripts/generate-schema.mjs from airtable/schema.json (#828).',
    '// Nicht von Hand ändern: npm run generate:schema im Ordner dashboard.',
    '// Personen-, Schlüssel- und Gesprächsinhaltsfelder fehlen, solange sie nicht in',
    '// dashboard/schema-generator.json ausdrücklich freigegeben sind.',
    '',
    'export interface SchemaField {',
    '  readonly id: string;',
    '  readonly name: string;',
    '  readonly type: string;',
    '  readonly primary?: boolean;',
    '  readonly choices?: readonly string[];',
    '  readonly linksTo?: string;',
    '  readonly sensitive?: string;',
    '}',
    '',
    'export interface SchemaAttachment {',
    '  readonly id?: string;',
    '  readonly url: string;',
    '  readonly filename: string;',
    '  readonly type?: string;',
    '}',
    '',
    `export const SCHEMA_EXPORTED_AT = ${JSON.stringify(schema.exportedAt)} as const;`,
    `export const SCHEMA_BASE_ID = ${JSON.stringify(schema.baseId)} as const;`,
    '',
    'export const SCHEMA_FIELDS = {',
  ];
  for (const table of schema.tables) {
    const fields = table.fields.map((field) => fieldMeta(table, field, approvals.get(`${table.name}.${field.name}`))).filter(Boolean);
    lines.push(`  ${JSON.stringify(table.name)}: [`);
    for (const field of fields) lines.push(`    ${JSON.stringify(field)},`);
    lines.push('  ],');
  }
  lines.push('} as const satisfies Record<string, readonly SchemaField[]>;', '');
  lines.push('export type SchemaTableName = keyof typeof SCHEMA_FIELDS;');
  lines.push('export type SchemaFieldName<T extends SchemaTableName> = (typeof SCHEMA_FIELDS)[T][number]["name"];', '');
  for (const table of schema.tables) {
    const fields = table.fields.map((field) => fieldMeta(table, field, approvals.get(`${table.name}.${field.name}`))).filter(Boolean);
    lines.push(`export interface ${interfaceName(table.name)}Record {`);
    for (const field of fields) lines.push(`  ${JSON.stringify(field.name)}?: ${tsType(field)};`);
    lines.push('}', '');
  }
  lines.push('export interface SchemaRecords {');
  for (const table of schema.tables) lines.push(`  ${JSON.stringify(table.name)}: ${interfaceName(table.name)}Record;`);
  lines.push('}', '');
  lines.push('export type SchemaRecord<T extends SchemaTableName> = SchemaRecords[T];', '');
  return lines.join('\n');
}

function renderForms(schema, approvals) {
  const forms = {};
  for (const table of schema.tables) {
    if (!SIMPLE_FORM_TABLES.has(table.name)) continue;
    const fields = [];
    for (const field of table.fields) {
      const reason = sensitiveReason(field);
      if (reason && !approvals.get(`${table.name}.${field.name}`)) continue;
      const item = formField(field);
      if (item) fields.push(item);
    }
    forms[table.name] = { table: table.name, fields };
  }
  return [
    '// AUTO-GENERATED by dashboard/scripts/generate-schema.mjs from airtable/schema.json (#828).',
    '// Nicht von Hand ändern: npm run generate:schema im Ordner dashboard.',
    '// Einfache Formulare nur für harmlose Tabellen; sensible Felder nur mit Freigabe in schema-generator.json.',
    `globalThis.STEPSALES_SCHEMA_FORMS = ${JSON.stringify(forms, null, 2)};`,
    '',
  ].join('\n');
}

/** Reine Erzeugung für Tests und CLI: liefert die Dateien relativ zu dashboard/. */
export function buildOutputs(schema, config) {
  const approvals = validateConfig(config, schema);
  return {
    [GENERATED_TS]: renderTs(schema, approvals),
    [GENERATED_FORMS]: renderForms(schema, approvals),
  };
}

function loadInputs() {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  return { schema, config };
}

function main() {
  const check = process.argv.includes('--check');
  const { schema, config } = loadInputs();
  const outputs = buildOutputs(schema, config);
  if (check) {
    const stale = [];
    for (const [file, expected] of Object.entries(outputs)) {
      let actual = null;
      try {
        actual = readFileSync(join(DASHBOARD_DIR, file), 'utf8');
      } catch {
        actual = null;
      }
      if (actual !== expected) stale.push(file);
    }
    if (stale.length) {
      console.error('Erzeugte Dateien passen nicht zu airtable/schema.json:');
      for (const file of stale) console.error(`  dashboard/${file}`);
      console.error('Neu erzeugen im Ordner dashboard: npm run generate:schema');
      process.exit(1);
    }
    console.log(`OK: ${relative(REPO_ROOT, join(DASHBOARD_DIR, GENERATED_TS))} und ${relative(REPO_ROOT, join(DASHBOARD_DIR, GENERATED_FORMS))} passen zum Schema.`);
    return;
  }
  for (const [file, content] of Object.entries(outputs)) {
    const path = join(DASHBOARD_DIR, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
    console.log(`geschrieben: ${relative(REPO_ROOT, path)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
