import { createHash } from 'node:crypto';
import { readBounded } from './history-files.js';
import { parseStrictJson } from './strict-json.js';
import { validateSnapshot, SLOTS, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_V4_BYTES } from './snapshot.js';
import { codeDetails, slotDetails } from './report.js';
import { fail } from './errors.js';

export const MAX_EXPORT_BYTES = 32 * 1024;
export const MAX_EXPORT_TEXT_CHARS = 4096;
const CAVEATS = [
  'This report describes saved data. Synthetic data is a demonstration; an rpc source label and recorded genesis do not authenticate the file or provider.',
  'Slot interpretations and code presence do not prove proxy behavior, an upgrade, safety, ancestry, finality or complete proxy detection.',
  'Unavailable observations remain unavailable, not empty code or zero words. SHA-256 fingerprints summarize decoded bytes; they are not Ethereum code hashes.',
  'Export performs no RPC, environment lookup, capture, migration or file writes. The saved capture time is retained; this is not a refreshed observation.'
];
const STYLE = `:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f4f5f7;color:#18212f;font:16px/1.6 system-ui,sans-serif}main{max-width:960px;margin:0 auto;padding:32px 24px}header{border-bottom:3px solid #324c75;margin-bottom:28px}h1{font-size:2rem;line-height:1.2}h2{font-size:1.2rem;margin-top:0}section{background:white;border:1px solid #d7dce3;border-radius:8px;padding:20px;margin:20px 0}dl{margin:0}dt{font-weight:650;margin-top:12px}dd{margin:2px 0 12px}code{font-family:ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}li{margin-bottom:10px}@media(max-width:480px){main{padding:16px 12px}section{padding:14px}h1{font-size:1.6rem}}@media print{body{background:white;color:black}main{max-width:none;padding:0}section{border-radius:0;break-inside:avoid}}`;
const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');

function scalar(value) {
  if (typeof value !== 'string' || !value.length || value.length > MAX_EXPORT_TEXT_CHARS || !value.isWellFormed() ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) fail('EXPORT_TEXT');
  return value;
}

export function escapeHtml(value) {
  return scalar(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

// Data occurs only in single-line code spans, never Markdown link/HTML contexts.
// A longer delimiter cannot be closed by any backtick run inside the value.
export function markdownCode(value) {
  scalar(value);
  let length = 1;
  for (const match of value.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  const fence = '`'.repeat(length), padded = /^ +$/.test(value) ? value : ` ${value} `;
  return `${fence}${padded}${fence}`;
}

export function exportSections(snapshot) {
  try { validateSnapshot(snapshot); } catch { fail('EXPORT_INPUT'); }
  const code = codeDetails(snapshot.code), impl = snapshot.implementation;
  const available = impl && ['observed', 'no-code'].includes(impl.status);
  const implementationCode = available ? codeDetails(impl.code) : null;
  const genesis = snapshot.genesis;
  return [
    { title: 'Snapshot identity', rows: [
      ['Source', snapshot.source === 'synthetic' ? 'synthetic (demonstration only)' : 'rpc (unverified saved file label)'],
      ['Snapshot version', String(snapshot.schemaVersion)], ['Captured at (saved)', snapshot.capturedAt],
      ['Chain ID (decimal)', snapshot.chainId], ['Target address', snapshot.address],
      ['Block number (decimal)', BigInt(snapshot.block.number).toString()], ['Block number (hex)', snapshot.block.number],
      ['Block hash', snapshot.block.hash],
      ['Genesis status', genesis?.status ?? 'not-recorded (absent in this snapshot version)'],
      ['Genesis hash', genesis?.status === 'observed' ? genesis.hash : 'unavailable'],
      ['Migration', snapshot.migration ? `from snapshot v${snapshot.migration.fromVersion}; saved provenance, original capture time retained` : 'not-recorded']
    ] },
    { title: 'Target code', rows: [['State', snapshot.code === '0x' ? 'empty-code' : 'nonempty-code'],
      ['Decoded bytes', String(code.bytes)], ['SHA-256', code.sha256]] },
    ...Object.entries(SLOTS).map(([name, position]) => {
      const slot = slotDetails(snapshot.slots[name]);
      return { title: `${name[0].toUpperCase()}${name.slice(1)} slot`, rows: [
        ['Position', position], ['Raw word', slot.raw], ['Interpretation', slot.status],
        ['Address interpretation', slot.address ?? (slot.status === 'empty' ? 'unavailable (empty slot)' : 'unavailable (noncanonical padding)')]
      ] };
    }),
    { title: 'Separate implementation observation', rows: [
      ['Status', impl?.status ?? 'not-recorded (absent in snapshot v1)'],
      ['Skip reason', impl?.status === 'skipped' ? impl.reason : available ? 'not-applicable' : 'unavailable'],
      ['Address', available ? impl.address : 'unavailable'], ['Provenance', available ? impl.via : 'unavailable'],
      ['Beacon address', available ? impl.via === 'beacon' ? impl.beacon : 'not-applicable (direct slot)' : 'unavailable'],
      ['Beacon implementation() raw', available ? impl.via === 'beacon' ? impl.raw : 'not-applicable (direct slot)' : 'unavailable'],
      ['Code state', available ? impl.status === 'no-code' ? 'empty-code' : 'nonempty-code' : 'unavailable'],
      ['Decoded code bytes', implementationCode ? String(implementationCode.bytes) : 'unavailable'],
      ['Code SHA-256', implementationCode?.sha256 ?? 'unavailable']
    ] }
  ];
}

export function boundedExport(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_EXPORT_BYTES) fail('EXPORT_REPORT');
  return text;
}

function formatOption(format) { if (!['markdown', 'html'].includes(format)) fail('USAGE'); }

export function renderSnapshotExport(snapshot, format) {
  formatOption(format);
  const sections = exportSections(snapshot);
  if (format === 'markdown') return boundedExport([
    '# Contract Watch snapshot report', '', 'Offline export v1. Saved observations only.', '',
    ...sections.flatMap(section => [`## ${section.title}`, '',
      ...section.rows.map(([label, value]) => `- **${label}:** ${markdownCode(value)}`), '']),
    '## Evidence limits', '', ...CAVEATS.map(text => `- ${text}`), ''
  ].join('\n'));
  return boundedExport(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${STYLE_HASH}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Contract Watch snapshot report</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header><h1>Contract Watch snapshot report</h1><p>Offline export v1. Saved observations only.</p></header>
${sections.map(section => `<section><h2>${escapeHtml(section.title)}</h2><dl>\n${section.rows.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd><code>${escapeHtml(value)}</code></dd>`).join('\n')}\n</dl></section>`).join('\n')}
<section><h2>Evidence limits</h2><ul>${CAVEATS.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul></section>
</main>
</body>
</html>
`);
}

export async function exportSnapshot(path, format) {
  formatOption(format);
  if (typeof path !== 'string' || !path) fail('USAGE');
  const bytes = await readBounded(path, MAX_SNAPSHOT_V4_BYTES, 'EXPORT_INPUT');
  const snapshot = parseStrictJson(bytes, 'EXPORT_INPUT');
  if (snapshot?.schemaVersion === 1 && bytes.length > MAX_SNAPSHOT_BYTES) fail('EXPORT_INPUT');
  return renderSnapshotExport(snapshot, format);
}
