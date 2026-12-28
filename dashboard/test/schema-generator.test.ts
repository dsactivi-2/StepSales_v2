// Generator für Typen, Feldlisten und einfache Formulare aus dem Airtable-Schema (#828).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildOutputs, GENERATED_FORMS, GENERATED_TS, sensitiveReason, SIMPLE_FORM_TABLES, validateConfig } from '../scripts/generate-schema.mjs';
import { SCHEMA_FIELDS, SCHEMA_EXPORTED_AT } from '../src/generated/airtable-schema.ts';

await import('../public/generated/schema-forms.js');
const FORMS = (globalThis as any).STEPSALES_SCHEMA_FORMS as Record<string, { table: string; fields: { name: string; input: string; choices?: string[]; multiple?: boolean }[] }>;
const DASHBOARD = fileURLToPath(new URL('..', import.meta.url));
const schema = JSON.parse(readFileSync(new URL('../../airtable/schema.json', import.meta.url), 'utf8')) as any;
const config = JSON.parse(readFileSync(new URL('../schema-generator.json', import.meta.url), 'utf8')) as any;

test('erzeugte Dateien passen zum Schema (CI wird bei Abweichung rot)', () => {
  const result = spawnSync(process.execPath, ['scripts/generate-schema.mjs', '--check'], { cwd: DASHBOARD, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /passen zum Schema/);
});

test('Typen und Feldlisten enthalten die sicheren Felder des Schemas', () => {
  assert.equal(SCHEMA_EXPORTED_AT, schema.exportedAt);
  assert.deepEqual(Object.keys(SCHEMA_FIELDS), schema.tables.map((table: any) => table.name));
  const leads = schema.tables.find((table: any) => table.name === 'Leads');
  const firma = leads.fields.find((field: any) => field.name === 'Firma');
  assert.deepEqual((SCHEMA_FIELDS as any).Leads.find((field: any) => field.name === 'Firma'), { id: firma.id, name: 'Firma', type: 'singleLineText', primary: true });
  const status = (SCHEMA_FIELDS as any).Leads.find((field: any) => field.name === 'Status');
  assert.ok(status.choices.includes('new') && status.choices.includes('dnc'));
});

test('Personen-, Schlüssel- und Gesprächsfelder bleiben ohne Freigabe draußen', () => {
  assert.deepEqual(config.approvedSensitiveFields, []);
  for (const [table, field, reason] of [
    ['Leads', 'Ansprechpartner', 'person'],
    ['Leads', 'Telefon', 'phone'],
    ['Leads', 'E-Mail', 'email'],
    ['Leads', 'Anrufhistorie', 'conversation'],
    ['Anrufe', 'Anrufer-Nummer', 'phone'],
    ['Anrufe', 'Zusammenfassung', 'conversation'],
    ['Anrufe', 'LiveKit Session-ID', 'key'],
    ['Config', 'Schlüssel', 'key'],
    ['Einreichungen', 'Token', 'key'],
    ['Stellenanzeigen', 'Anzeigen-Key', 'key'],
    ['Stellenanzeigen', 'Kontakt Name', 'person'],
    ['Firmen', 'Telefone', 'phone'],
  ] as const) {
    const tableDef = schema.tables.find((t: any) => t.name === table);
    const fieldDef = tableDef.fields.find((f: any) => f.name === field);
    assert.equal(sensitiveReason(fieldDef), reason, `${table}.${field}`);
  }
  const ts = readFileSync(new URL(`../${GENERATED_TS}`, import.meta.url), 'utf8');
  for (const table of schema.tables) {
    const generated = (SCHEMA_FIELDS as any)[table.name] as { name: string }[];
    for (const field of table.fields) {
      if (sensitiveReason(field)) {
        assert.ok(!generated.some((item) => item.name === field.name), `${table.name}.${field.name} darf ohne Freigabe nicht im Generator stehen`);
        assert.ok(!ts.includes(`"name":"${field.name}"`), `${table.name}.${field.name}`);
      }
    }
  }
});

test('einfache Formulare nur für harmlose Tabellen, ohne berechnete und sensible Felder', () => {
  assert.deepEqual(Object.keys(FORMS).sort(), [...SIMPLE_FORM_TABLES].sort());
  for (const table of ['Config', 'Kanäle', 'Kampagnen', 'Leitfäden', 'Lead-Regeln', 'Aktionen', 'Anrufe', 'Angebote', 'Zahlungen', 'Leads', 'Follow-ups', 'Quell-Läufe']) {
    assert.equal(FORMS[table], undefined, `${table} bleibt Handarbeit`);
  }
  const termine = FORMS.Termine.fields;
  assert.ok(termine.some((field) => field.name === 'Start' && field.input === 'datetime-local'));
  assert.ok(!termine.some((field) => field.name === 'Kontext für Agent'), 'Gesprächsinhalt braucht Freigabe');
  assert.ok(!termine.some((field) => field.name === 'Lead'), 'Verknüpfungen sind kein einfaches Formularfeld');
  assert.ok(!termine.some((field) => /^(Erstellt am|Zuletzt geändert|Formel)$/.test(field.name)));
  assert.ok(FORMS.Firmen.fields.every((field) => !/Telefon/i.test(field.name)));
  const durchfuehrung = termine.find((field) => field.name === 'Durchführung');
  assert.ok(durchfuehrung && durchfuehrung.input === 'select' && durchfuehrung.choices?.includes('agent'));
});

test('eine Schemaänderung erzeugt anderen Code', () => {
  const changed = structuredClone(schema);
  const termine = changed.tables.find((table: any) => table.name === 'Termine');
  termine.fields.push({ id: 'fldTest828Neu', name: 'Neues Feld', type: 'singleLineText' });
  changed.exportedAt = '2026-12-28';
  const outputs = buildOutputs(changed, { approvedSensitiveFields: [] });
  assert.notEqual(outputs[GENERATED_TS], buildOutputs(schema, config)[GENERATED_TS]);
  assert.match(outputs[GENERATED_TS], /"name":"Neues Feld","type":"singleLineText"/);
  assert.match(outputs[GENERATED_TS], /"Neues Feld"\?: string;/);
  assert.match(outputs[GENERATED_TS], /2026-12-28/);
  assert.match(outputs[GENERATED_FORMS], /"name": "Neues Feld"/);
});

test('sensible Felder kommen nur mit ausdrücklicher Freigabe in den Generator', () => {
  const approval = { table: 'Termine', field: 'Kontext für Agent', approvedBy: 'Denis', date: '2026-12-28', reason: 'Freigabe für Test und Formular.' };
  assert.throws(() => validateConfig({ approvedSensitiveFields: [] }, schema) && validateConfig({ approvedSensitiveFields: [{ ...approval, reason: 'kurz' }] }, schema), /mindestens 10 Zeichen/);
  assert.throws(() => validateConfig({ approvedSensitiveFields: [{ ...approval, date: '28.12.2026' }] }, schema), /JJJJ-MM-TT/);
  assert.throws(() => validateConfig({ approvedSensitiveFields: [{ ...approval, field: 'Gibt es nicht' }] }, schema), /fehlt im Schema/);
  assert.throws(() => validateConfig({ approvedSensitiveFields: [{ ...approval, table: 'Termine', field: 'Start' }] }, schema), /kein sensibles Feld/);
  assert.throws(() => validateConfig({ approvedSensitiveFields: [approval, approval] }, schema), /doppelt freigegeben/);

  const outputs = buildOutputs(schema, { approvedSensitiveFields: [approval] });
  assert.match(outputs[GENERATED_TS], /"name":"Kontext für Agent","type":"multilineText","sensitive":"conversation"/);
  assert.match(outputs[GENERATED_FORMS], /"name": "Kontext für Agent"/);
  assert.ok(!buildOutputs(schema, config)[GENERATED_TS].includes('"name":"Kontext für Agent"'));
  assert.ok(!buildOutputs(schema, config)[GENERATED_FORMS].includes('"name": "Kontext für Agent"'));
});
