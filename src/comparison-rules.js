import { readBounded } from './history-files.js';
import { parseStrictJson } from './strict-json.js';
import { validateSnapshot, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_V4_BYTES } from './snapshot.js';
import { diffDocument, codeDetails, slotDetails } from './report.js';
import { fail } from './errors.js';

export const MAX_RULES_BYTES = 4 * 1024;
export const MAX_RULES_REPORT_BYTES = 32 * 1024;
export const RULE_FIELDS = Object.freeze(['target-code', 'implementation-slot', 'admin-slot', 'beacon-slot',
  'implementation-address', 'implementation-code']);

export function validateRules(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'fields,kind,schemaVersion' ||
      value.kind !== 'contract-watch-comparison-rules' || value.schemaVersion !== 1 ||
      !Array.isArray(value.fields) || value.fields.length < 1 || value.fields.length > RULE_FIELDS.length ||
      [...value.fields].some(field => !RULE_FIELDS.includes(field)) || new Set(value.fields).size !== value.fields.length) fail('RULES_INPUT');
  // Input order is immaterial; every report uses the documented fixed order.
  return { kind: value.kind, schemaVersion: 1, fields: RULE_FIELDS.filter(field => value.fields.includes(field)) };
}

export function rulesDiffDocument(before, after, inputRules) {
  // Never filter inputs before full validation or relax the legacy compatibility gates.
  const comparison = diffDocument(before, after), rules = validateRules(inputRules);
  const fields = RULE_FIELDS.map(id => {
    let left, right, status, reason = null;
    if (id === 'target-code') {
      left = codeDetails(before.code); right = codeDetails(after.code);
      status = before.code === after.code ? 'unchanged' : 'changed';
    } else if (id.endsWith('-slot')) {
      const slot = id.slice(0, -5);
      left = slotDetails(before.slots[slot]); right = slotDetails(after.slots[slot]);
      status = before.slots[slot] === after.slots[slot] ? 'unchanged' : 'changed';
    } else {
      const key = id === 'implementation-address' ? 'address' : 'code', implementation = comparison.implementation;
      const available = value => value && ['observed', 'no-code'].includes(value.status);
      const detail = value => !available(value) ? null : key === 'code' ? codeDetails(value.code) : value.address;
      left = detail(before.implementation); right = detail(after.implementation);
      if (!implementation) reason = 'absent-in-version';
      else if (implementation.comparison === 'provenance-changed') reason = 'provenance-changed';
      else if (implementation.comparison === 'unavailable') reason =
        [implementation.before.status, implementation.after.status].includes('not-recorded') ? 'not-recorded' : 'skipped';
      status = reason ? 'unavailable' : before.implementation[key] === after.implementation[key] ? 'unchanged' : 'changed';
    }
    return { id, selected: rules.fields.includes(id), status, reason, before: left, after: right };
  });
  const changedFields = fields.filter(f => f.selected && f.status === 'changed').map(f => f.id);
  const unavailableFields = fields.filter(f => f.selected && f.status === 'unavailable').map(f => f.id);
  // A rule may exclude a field's significance, never suppress contradictory source data.
  const blockedBy = comparison.notices.includes('INCONSISTENT_BLOCK_DATA') ? ['INCONSISTENT_BLOCK_DATA'] : [];
  return { kind: 'contract-watch-rules-diff', schemaVersion: 1, mode: 'offline', rules,
    significance: { status: unavailableFields.length || blockedBy.length ? 'incomplete' : changedFields.length ? 'changed' : 'unchanged',
      changed: changedFields.length > 0, changedFields, unavailableFields, blockedBy },
    fields, comparison,
    caveats: [
      'Rules select local significance only. All factual changes, excluded fields, notices and saved source provenance remain visible.',
      'Unavailable, skipped, not-recorded or changed-provenance implementation observations are never unchanged or empty code.',
      'Code equality uses exact saved bytes; SHA-256 fingerprints are display only. Slots compare the complete raw words.',
      'Saved source and genesis are claims, not authentication. No provider trust, upgrade, ancestry, finality or safety conclusion follows.',
      'This comparison reads only the three explicit local files. It performs no network, environment discovery, writes, migration or capture.'
    ] };
}

async function strictSnapshot(path) {
  const bytes = await readBounded(path, MAX_SNAPSHOT_V4_BYTES, 'FILE_READ');
  const value = validateSnapshot(parseStrictJson(bytes, 'SNAPSHOT'));
  if (value.schemaVersion === 1 && bytes.length > MAX_SNAPSHOT_BYTES) fail('FILE_READ');
  return value;
}

export async function readRulesDiff(beforePath, afterPath, rulesPath) {
  if ([beforePath, afterPath, rulesPath].some(path => typeof path !== 'string' || !path)) fail('USAGE');
  const before = await strictSnapshot(beforePath), after = await strictSnapshot(afterPath);
  const rules = parseStrictJson(await readBounded(rulesPath, MAX_RULES_BYTES, 'RULES_INPUT'), 'RULES_INPUT');
  return rulesDiffDocument(before, after, rules);
}

function bounded(text) {
  if (Buffer.byteLength(text) > MAX_RULES_REPORT_BYTES) fail('RULES_REPORT');
  return text;
}

export function rulesDiffJson(document) { return bounded(`${JSON.stringify(document, null, 2)}\n`); }

export function rulesDiffText(document) {
  const { comparison: factual, significance, fields, rules } = document;
  const show = value => value === null ? 'unavailable' : typeof value === 'string' ? value :
    Object.hasOwn(value, 'raw') ? `${value.raw} (${value.status})` : `${value.bytes} bytes, SHA-256 ${value.sha256}`;
  return bounded([
    `Contract Watch local rules | chain ${factual.chainId} | ${factual.address}`,
    `Source: ${factual.source}${factual.source === 'synthetic' ? ' (demonstration only)' : ''} | snapshot v${factual.schemaVersion}`,
    `Blocks: ${BigInt(factual.blocks.before.number)} (${factual.blocks.before.hash}) -> ${BigInt(factual.blocks.after.number)} (${factual.blocks.after.hash})`,
    `Genesis: ${factual.genesis?.hash ?? 'not recorded in this snapshot version'}`,
    `Selected fields (rules v1): ${rules.fields.join(', ')}`,
    `Significance: ${significance.status}`,
    `Selected observed changes: ${significance.changedFields.join(', ') || 'none'}`,
    `Selected unavailable fields: ${significance.unavailableFields.join(', ') || 'none'}`,
    `Significance blocked by: ${significance.blockedBy.join(', ') || 'none'}`,
    `All observed changes (including excluded): ${factual.changed ? 'yes' : 'no'}`,
    `Factual notices: ${factual.notices.join(', ') || 'none'}`,
    ...fields.flatMap(field => [`${field.id} [${field.selected ? 'selected' : 'excluded'}]: ${field.status}${field.reason ? ` (${field.reason})` : ''}`,
      `  before: ${show(field.before)}`, `  after: ${show(field.after)}`]),
    ...(factual.implementation ? [`Implementation provenance before: ${JSON.stringify(factual.implementation.before)}`,
      `Implementation provenance after: ${JSON.stringify(factual.implementation.after)}`] : ['Implementation provenance: absent in snapshot v1']),
    ...document.caveats, ''
  ].join('\n'));
}

export function rulesDiffExitCode(document, changeExit = false) {
  return document.significance.status === 'incomplete' ? 1 : changeExit && document.significance.changed ? 2 : 0;
}
