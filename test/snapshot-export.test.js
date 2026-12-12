import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { exportSnapshot, exportSections, renderSnapshotExport, escapeHtml, markdownCode, boundedExport,
  MAX_EXPORT_BYTES, MAX_EXPORT_TEXT_CHARS } from '../src/snapshot-export.js';
import { cli, temporaryDirectory, EMPTY, word } from './helpers/fake-rpc.js';
import { json, preserved } from './helpers/history-fixture.js';

const load = name => fs.readFile(new URL(`fixtures/snapshot-export/${name}.json`, import.meta.url), 'utf8').then(JSON.parse);
const [beacon, empty, direct, migrated, expected, escaping] = await Promise.all(
  ['beacon-v4', 'empty-v1', 'direct-v2', 'migrated-v3', 'beacon-v4.expected', 'escaping'].map(load));
const copy = v => structuredClone(v), execute = promisify(execFile), formats = ['markdown', 'html'];
async function input(t, value = beacon) {
  const dir = await temporaryDirectory(t), path = join(dir, 'PRIVATE_snapshot.json');
  await fs.writeFile(path, typeof value === 'string' || Buffer.isBuffer(value) ? value : json(value), { mode: 0o600 });
  return { dir, path };
}
const args = (path, format = 'markdown') => ['export', path, '--format', format];
function safe(text) { assert.doesNotMatch(text, /PRIVATE|secret|stack|at .*\.js|127\.0\.0\.1/); }
function failure(result, code = 'EXPORT_INPUT') {
  assert.equal(result.code, 1); assert.equal(result.stdout, '');
  assert.match(result.stderr, new RegExp(`^Error \\[${code}\\]: [^\\n]+\\n$`)); safe(result.stderr);
}
const rows = (value, title) => Object.fromEntries(exportSections(value).find(s => s.title === title).rows);
const decode = text => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name]);
function htmlSections(text) {
  return [...text.matchAll(/<section><h2>([^<]*)<\/h2><dl>\n([\s\S]*?)\n<\/dl><\/section>/g)].map(m => ({
    title: decode(m[1]), rows: [...m[2].matchAll(/<dt>([^<]*)<\/dt><dd><code>([^<]*)<\/code><\/dd>/g)].map(r => [decode(r[1]), decode(r[2])])
  }));
}

for (const format of formats) test(`independent full expected rows in ${format}, exact values/order/provenance`, async t => {
  const p = await input(t), result = await cli(args(p.path, format));
  assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, ''); safe(result.stdout);
  assert.deepEqual(exportSections(beacon), expected);
  if (format === 'html') assert.deepEqual(htmlSections(result.stdout), expected);
  else {
    const lines = result.stdout.split('\n'); let position = -1;
    for (const section of expected) {
      const at = lines.indexOf(`## ${section.title}`); assert.ok(at > position); position = at;
      for (const [label, value] of section.rows) { const next = lines.indexOf(`- **${label}:** \` ${value} \``, position); assert.ok(next > position); position = next; }
    }
  }
  assert.match(result.stdout, /not authenticate/); assert.match(result.stdout, /not prove proxy behavior/);
  assert.match(result.stdout, /not empty code or zero words/); assert.ok(!result.stdout.includes(beacon.code));
});

for (const snapshot of [empty, direct, migrated, beacon]) for (const format of formats) {
  test(`v${snapshot.schemaVersion} ${format} preserves bytes, mtime and permissions with deterministic output`, async t => {
    const p = await input(t, snapshot); await fs.chmod(p.path, 0o444); await fs.writeFile(join(p.dir, 'user.txt'), 'PRIVATE preserve');
    const first = await preserved(p.dir, () => cli(args(p.path, format)));
    assert.equal(first.code, 0, first.stderr); assert.equal(first.stderr, ''); safe(first.stdout);
    assert.deepEqual(await cli(args(p.path, format)), first);
    assert.ok(first.stdout.includes(snapshot.capturedAt)); assert.ok(first.stdout.includes(snapshot.block.hash));
    for (const word of Object.values(snapshot.slots)) assert.ok(first.stdout.includes(word));
    const label = snapshot.source === 'rpc' ? 'rpc (unverified saved file label)' : 'synthetic (demonstration only)';
    assert.ok(first.stdout.includes(label));
  });
}

test('empty target, full noncanonical word, address/empty slots and absent v1 implementation remain distinct', () => {
  assert.equal(rows(empty, 'Target code').State, 'empty-code'); assert.equal(rows(empty, 'Target code')['Decoded bytes'], '0');
  const slot = rows(empty, 'Implementation slot'); assert.equal(slot['Raw word'], empty.slots.implementation);
  assert.equal(slot.Interpretation, 'noncanonical'); assert.equal(slot['Address interpretation'], 'unavailable (noncanonical padding)');
  assert.equal(rows(empty, 'Admin slot')['Address interpretation'], '0x' + '44'.repeat(20));
  assert.equal(rows(empty, 'Beacon slot').Interpretation, 'empty');
  const impl = rows(empty, 'Separate implementation observation');
  assert.equal(impl.Status, 'not-recorded (absent in snapshot v1)'); assert.equal(impl['Decoded code bytes'], 'unavailable');
  assert.equal(impl['Code SHA-256'], 'unavailable'); assert.equal(rows(empty, 'Snapshot identity')['Genesis hash'], 'unavailable');
});

test('direct and beacon code/provenance are separate from target code, including no-code', () => {
  const d = rows(direct, 'Separate implementation observation'); assert.equal(d.Status, 'observed'); assert.equal(d.Provenance, 'implementation-slot');
  assert.equal(d['Beacon address'], 'not-applicable (direct slot)'); assert.equal(d['Decoded code bytes'], '4');
  const b = rows(beacon, 'Separate implementation observation'); assert.equal(b.Status, 'no-code'); assert.equal(b['Code state'], 'empty-code');
  assert.equal(b['Decoded code bytes'], '0'); assert.equal(b['Code SHA-256'], 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(b.Provenance, 'beacon'); assert.equal(b['Beacon implementation() raw'], beacon.implementation.raw);
  assert.equal(rows(beacon, 'Target code')['Decoded bytes'], '4');
});

for (const reason of ['NO_TARGET_CODE', 'NONCANONICAL_SLOT', 'AMBIGUOUS_SLOTS', 'EMPTY_SLOTS']) for (const format of formats) {
  test(`saved skip ${reason} in ${format} does not create an implementation address/fingerprint`, async t => {
    const v = copy(direct); v.implementation = { status: 'skipped', reason };
    if (reason === 'NO_TARGET_CODE') v.code = '0x';
    if (reason === 'NONCANONICAL_SLOT') v.slots.admin = '0x01' + '00'.repeat(31);
    if (reason === 'AMBIGUOUS_SLOTS') v.slots.beacon = beacon.slots.beacon;
    if (reason === 'EMPTY_SLOTS') v.slots.implementation = EMPTY;
    const impl = rows(v, 'Separate implementation observation'); assert.equal(impl.Status, 'skipped'); assert.equal(impl['Skip reason'], reason);
    for (const key of ['Address', 'Provenance', 'Decoded code bytes', 'Code SHA-256']) assert.equal(impl[key], 'unavailable');
    const p = await input(t, v), r = await cli(args(p.path, format)); assert.equal(r.code, 0, r.stderr); assert.ok(r.stdout.includes(reason));
  });
}

for (const from of [1, 2]) for (const version of [3, 4]) test(`migration from v${from} into v${version} retains saved provenance and unknown genesis`, () => {
  const v = from === 1 ? copy(migrated) : { ...copy(direct), migration: { fromVersion: 2 } };
  v.schemaVersion = version; if (version === 4) v.genesis = { status: 'not-recorded' };
  const identity = rows(v, 'Snapshot identity'); assert.equal(identity.Migration, `from snapshot v${from}; saved provenance, original capture time retained`);
  assert.equal(identity['Captured at (saved)'], v.capturedAt); assert.equal(identity['Genesis hash'], 'unavailable');
  assert.match(identity['Genesis status'], /^not-recorded/);
  assert.equal(rows(v, 'Separate implementation observation').Status, from === 1 ? 'not-recorded' : 'observed');
  for (const format of formats) assert.ok(renderSnapshotExport(v, format).includes(`from snapshot v${from}`));
});

test('v4 recorded genesis and not-recorded implementation can coexist without migration inference', () => {
  const v = copy(beacon); v.implementation = { status: 'not-recorded' };
  assert.equal(rows(v, 'Snapshot identity')['Genesis hash'], beacon.genesis.hash);
  assert.equal(rows(v, 'Snapshot identity').Migration, 'not-recorded');
  assert.equal(rows(v, 'Separate implementation observation')['Code state'], 'unavailable');
});

test('all uint256 digits and leading-zero addresses survive both formats', () => {
  const v = copy(beacon), max = (1n << 256n) - 1n;
  v.chainId = max.toString(); v.block.number = `0x${max.toString(16)}`;
  v.address = '0x' + '0'.repeat(39) + '1'; v.implementation.address = '0x' + '0'.repeat(39) + '2'; v.implementation.raw = word(v.implementation.address);
  for (const format of formats) { const report = renderSnapshotExport(v, format);
    assert.ok(report.includes(max.toString())); assert.ok(report.includes(v.block.number)); assert.ok(report.includes(v.address));
    assert.ok(report.includes(v.implementation.address)); assert.ok(report.includes(v.implementation.raw)); }
});

for (const vector of escaping) test(`independent markup escaping: ${JSON.stringify(vector.input)}`, () => {
  assert.equal(escapeHtml(vector.input), vector.html); assert.equal(markdownCode(vector.input), vector.markdown);
  assert.equal(decode(vector.html), vector.input); assert.doesNotMatch(vector.html, /[<>"']/);
  // Independently verify one literal CommonMark span with no internal matching delimiter.
  const output = markdownCode(vector.input), fence = output.match(/^`+/)[0];
  assert.ok(output.endsWith(fence)); const content = output.slice(fence.length, -fence.length);
  assert.ok(!content.includes(fence));
  const decoded = /^ +$/.test(content) ? content : content.slice(1, -1); assert.equal(decoded, vector.input);
});

for (const char of [0, 1, 8, 9, 10, 13, 27, 31, 127, 128, 159, 0x61c, 0x200b, 0x200d, 0x200e, 0x200f,
  0x2028, 0x2029, 0x202a, 0x202e, 0x2060, 0x2066, 0x2069, 0xfeff, 0xd800, 0xdfff]) {
  test(`control/format/unpaired scalar U+${char.toString(16)} is rejected by both encoders`, () => {
    for (const encode of [escapeHtml, markdownCode]) assert.throws(() => encode('x' + String.fromCharCode(char) + 'y'), { code: 'EXPORT_TEXT' });
  });
}

test('encoder input types, single-line text size, Unicode and delimiter boundaries are bounded', () => {
  for (const encode of [escapeHtml, markdownCode]) {
    for (const bad of ['', null, undefined, 3, {}, [], { toString() { throw Error('PRIVATE'); } }]) assert.throws(() => encode(bad), { code: 'EXPORT_TEXT' });
    assert.ok(encode('a'.repeat(MAX_EXPORT_TEXT_CHARS))); assert.throws(() => encode('a'.repeat(MAX_EXPORT_TEXT_CHARS + 1)), { code: 'EXPORT_TEXT' });
    assert.ok(encode('Київ 東京 😀'));
  }
  const value = '`'.repeat(MAX_EXPORT_TEXT_CHARS), encoded = markdownCode(value);
  assert.equal(encoded, '`'.repeat(MAX_EXPORT_TEXT_CHARS + 1) + ' ' + value + ' ' + '`'.repeat(MAX_EXPORT_TEXT_CHARS + 1));
});

test('standalone HTML has only fixed passive tags/attributes, hash-bound CSS and no resource URLs or JS', () => {
  const html = renderSnapshotExport(beacon, 'html');
  assert.ok(html.startsWith('<!doctype html>\n<html lang="en">')); assert.ok(html.endsWith('</html>\n'));
  const css = html.match(/<style>([^<]*)<\/style>/)[1], digest = createHash('sha256').update(css).digest('base64');
  assert.ok(html.includes(`default-src 'none'; style-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'`));
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<style>'));
  assert.doesNotMatch(html, /<(?:script|a|img|iframe|object|embed|form|input|link|svg|base|video|audio)\b|\b(?:src|href|on\w+)\s*=|@import|url\(|https?:\/\//i);
  const allowed = new Set(['html','head','meta','title','style','body','main','header','h1','p','section','h2','dl','dt','dd','code','ul','li']);
  for (const m of html.matchAll(/<\/?([a-z][a-z0-9]*)([^>]*)>/g)) {
    assert.ok(allowed.has(m[1]), m[1]);
    if (!['html', 'meta'].includes(m[1])) assert.equal(m[2], '');
  }
  assert.match(css, /overflow-wrap:anywhere/); assert.match(css, /@media\(max-width:480px\)/); assert.match(css, /@media print/);
  assert.equal((html.match(/<h1>/g) ?? []).length, 1); assert.equal(htmlSections(html).length, 6);
});

for (const vector of escaping) test(`hostile snapshot values are rejected before either renderer: ${JSON.stringify(vector.input)}`, async t => {
  const mutations = [v => { v.source = vector.input; }, v => { v.address = vector.input; }, v => { v.capturedAt = vector.input; },
    v => { v.block.hash = vector.input; }, v => { v.code = vector.input; }, v => { v.slots.admin = vector.input; },
    v => { v.implementation.raw = vector.input; }, v => { v.genesis.hash = vector.input; }, v => { v.PRIVATE = vector.input; }];
  for (const mutate of mutations) { const v = copy(beacon); mutate(v);
    for (const format of formats) assert.throws(() => renderSnapshotExport(v, format), { code: 'EXPORT_INPUT' }); }
  const v = copy(beacon); v.implementation.via = vector.input; const p = await input(t, v);
  for (const format of formats) failure(await cli(args(p.path, format)));
});

for (const [name, mutate] of [
  ['unknown version', v => { v.schemaVersion = 5; }], ['wrong type', v => { v.chainId = 1; }],
  ['missing block', v => { delete v.block; }], ['unknown nested key', v => { v.slots.extra = EMPTY; }],
  ['invalid time', v => { v.capturedAt = '2026-02-30T00:00:00.000Z'; }],
  ['chain overflow', v => { v.chainId = (1n << 256n).toString(); }], ['block overflow', v => { v.block.number = '0x1' + '0'.repeat(64); }],
  ['noncanonical quantity', v => { v.block.number = '0x01'; }], ['odd code', v => { v.code = '0x0'; }],
  ['short word', v => { v.slots.admin = '0x00'; }], ['zero genesis', v => { v.genesis.hash = EMPTY; }],
  ['genesis height contradiction', v => { v.block.number = '0x0'; }],
  ['implementation status contradiction', v => { v.implementation.status = 'observed'; }],
  ['implementation address contradiction', v => { v.implementation.address = v.address; }],
  ['migration forbidden with observed genesis', v => { v.migration = { fromVersion: 2 }; }]
]) test(`strict export rejects ${name}`, async t => {
  const v = copy(beacon); mutate(v); const p = await input(t, v);
  for (const format of formats) failure(await cli(args(p.path, format)));
});

for (const [name, raw] of [
  ['invalid utf8', Buffer.from([0xff])], ['BOM', '\ufeff' + json(beacon)], ['truncated JSON', '{"source":'],
  ['duplicate key', json(beacon).replace('{', '{"source":"rpc",')],
  ['escaped duplicate', json(beacon).replace('{', '{"so\\u0075rce":"rpc",')],
  ['nested duplicate', json(beacon).replace('"number":', '"number":"0x1","number":')],
  ['deep object', '{"x":'.repeat(7) + '0' + '}'.repeat(7)], ['deep array', '['.repeat(7) + '0' + ']'.repeat(7)],
  ['trailing data', json(beacon) + 'PRIVATE'], ['null', 'null'], ['array', '[]'], ['empty', ''],
  ['control string', json(beacon).replace('synthetic', 'synthetic\\u0000')],
  ['lone surrogate', json(beacon).replace('synthetic', '\\ud800')]
]) test(`malformed ${name} gives fixed error and empty stdout`, async t => {
  const p = await input(t, raw);
  for (const format of formats) failure(await preserved(p.dir, () => cli(args(p.path, format))));
});

for (const value of [empty, direct, migrated, beacon]) test(`v${value.schemaVersion} exact file boundary and +1 byte`, async t => {
  const limit = value.schemaVersion === 1 ? 512 * 1024 : 768 * 1024, raw = json(value);
  const p = await input(t, raw + ' '.repeat(limit - Buffer.byteLength(raw)));
  for (const format of formats) assert.equal((await cli(args(p.path, format))).code, 0);
  await fs.appendFile(p.path, ' ');
  for (const format of formats) failure(await cli(args(p.path, format)));
});

for (const side of ['target', 'implementation']) test(`128 KiB ${side} code accepts exact bound, refuses +1 and is never printed`, async t => {
  const v = copy(direct); v.code = '0x' + '60'.repeat(128 * 1024); v.implementation.code = '0x' + '61'.repeat(128 * 1024);
  const p = await input(t, v);
  for (const format of formats) { const r = await cli(args(p.path, format)); assert.equal(r.code, 0, r.stderr);
    assert.ok(r.stdout.includes('131072')); assert.ok(!r.stdout.includes(v.code)); assert.ok(!r.stdout.includes(v.implementation.code));
    assert.ok(Buffer.byteLength(r.stdout) < MAX_EXPORT_BYTES); }
  if (side === 'target') v.code += '60'; else v.implementation.code += '61'; await fs.writeFile(p.path, json(v));
  for (const format of formats) failure(await cli(args(p.path, format)));
});

test('output budget counts actual UTF-8 bytes, including the final newline', () => {
  assert.equal(boundedExport('a'.repeat(MAX_EXPORT_BYTES)), 'a'.repeat(MAX_EXPORT_BYTES));
  assert.equal(Buffer.byteLength(boundedExport('é'.repeat(MAX_EXPORT_BYTES / 2))), MAX_EXPORT_BYTES);
  assert.throws(() => boundedExport('a'.repeat(MAX_EXPORT_BYTES) + '\n'), { code: 'EXPORT_REPORT' });
  assert.throws(() => boundedExport('é'.repeat(MAX_EXPORT_BYTES / 2) + 'a'), { code: 'EXPORT_REPORT' });
  assert.throws(() => boundedExport(null), { code: 'EXPORT_REPORT' });
});

for (const kind of ['directory', 'missing', 'symlink', 'broken-link', 'fifo', 'socket']) test(`reject ${kind} without blocking`, async t => {
  const p = await input(t), path = join(p.dir, 'PRIVATE_special');
  if (kind === 'directory') await fs.mkdir(path);
  if (kind === 'symlink') await fs.symlink(p.path, path);
  if (kind === 'broken-link') await fs.symlink(join(p.dir, 'absent'), path);
  if (kind === 'fifo') await execute('mkfifo', [path]);
  if (kind === 'socket') { const { createServer } = await import('node:net'), server = createServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
    t.after(() => new Promise(resolve => server.close(resolve))); }
  for (const format of formats) failure(await cli(args(path, format)));
});

for (const fault of ['lying-size', 'mutation', 'replacement', 'mode', 'read', 'stat', 'close', 'open']) {
  test(`file ${fault} race/IO error suppresses both exports`, async t => {
    for (const format of formats) {
      const p = await input(t), preload = join(p.dir, 'race.mjs');
      if (fault === 'lying-size') await fs.truncate(p.path, 768 * 1024 + 1);
      const inject = {
        'lying-size': `const stat=f.stat.bind(f);f.stat=async(...a)=>{const s=await stat(...a);s.size=1n;return s;};`,
        mutation: `const read=f.read.bind(f);let first=true;f.read=async(...a)=>{const r=await read(...a);if(first){first=false;await fs.appendFile(path,' ');}return r;};`,
        replacement: `const read=f.read.bind(f);let first=true;f.read=async(...a)=>{const r=await read(...a);if(first){first=false;await fs.rename(path,path+'.old');await fs.copyFile(path+'.old',path);}return r;};`,
        mode: `const read=f.read.bind(f);let first=true;f.read=async(...a)=>{const r=await read(...a);if(first){first=false;await fs.chmod(path,0o400);}return r;};`,
        read: `f.read=async()=>{throw Error('PRIVATE read');};`, stat: `f.stat=async()=>{throw Error('PRIVATE stat');};`,
        close: `const close=f.close.bind(f);f.close=async()=>{await close();throw Error('PRIVATE close');};`, open: ''
      }[fault];
      await fs.writeFile(preload, `import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
const open=fs.open,stat=fs.lstat;
${fault === 'lying-size' ? `fs.lstat=async(...a)=>{const s=await stat(...a);if(String(a[0])===${JSON.stringify(p.path)})s.size=1n;return s;};` : ''}
fs.open=async function(path,...a){${fault === 'open' ? `if(String(path)===${JSON.stringify(p.path)})throw Error('PRIVATE open');` : ''}const f=await open.call(this,path,...a);if(String(path)===${JSON.stringify(p.path)}){${inject}}return f;};syncBuiltinESMExports();`);
      failure(await cli(args(p.path, format), { NODE_OPTIONS: `--import=${preload}` }));
    }
  });
}

test('replacement between lstat/open is refused, even with identical bytes', async t => {
  const p = await input(t), preload = join(p.dir, 'open-race.mjs');
  await fs.writeFile(preload, `import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
const open=fs.open;fs.open=async function(path,...a){if(String(path)===${JSON.stringify(p.path)}){await fs.rename(path,path+'.old');await fs.copyFile(path+'.old',path);}return open.call(this,path,...a);};syncBuiltinESMExports();`);
  failure(await cli(args(p.path, 'html'), { NODE_OPTIONS: `--import=${preload}` }));
});

test('short reads are accumulated and the only source handle closes before stdout', async t => {
  const p = await input(t), preload = join(p.dir, 'short.mjs');
  await fs.writeFile(preload, `import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';let active=0,closed=0;const open=fs.open;
fs.open=async function(path,...a){const f=await open.call(this,path,...a);if(String(path)===${JSON.stringify(p.path)}){active++;const read=f.read.bind(f),close=f.close.bind(f);f.read=(b,o,n,p)=>read(b,o,Math.min(n,13),p);f.close=async()=>{await close();active--;closed++;};}return f;};
const write=process.stdout.write.bind(process.stdout);process.stdout.write=(...a)=>{if(active!==0||closed!==1)throw Error('PRIVATE handles');return write(...a);};syncBuiltinESMExports();`);
  for (const format of formats) { const r = await preserved(p.dir, () => cli(args(p.path, format), { NODE_OPTIONS: `--import=${preload}` }));
    assert.equal(r.code, 0, r.stderr); assert.equal(r.stdout, renderSnapshotExport(beacon, format)); }
});

test('both formats are offline with no env/network/discovery or writes and preserve the source', async t => {
  const p = await input(t), preload = join(p.dir, 'offline.mjs'); await fs.writeFile(join(p.dir, '.env'), 'PRIVATE_RPC=secret');
  await fs.writeFile(preload, `import http from 'node:http';import https from 'node:https';import net from 'node:net';import dns from 'node:dns';import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
const no=()=>{throw Error('PRIVATE forbidden')};http.request=https.request=net.Socket.prototype.connect=dns.lookup=globalThis.fetch=no;
const env=process.env;process.env=new Proxy(env,{get(t,k){if(/RPC|API_KEY|SECRET/.test(String(k)))no();return Reflect.get(t,k);}});
const open=fs.open;fs.open=function(p,flags,...a){if(String(p)!==${JSON.stringify(p.path)}||typeof flags==='string'&&/[wa+]/.test(flags)||typeof flags==='number'&&(flags&3)!==0)no();return open.call(this,p,flags,...a);};
for(const k of ['writeFile','appendFile','mkdir','rename','unlink','chmod','utimes','readdir','opendir','link','symlink','truncate','rm'])fs[k]=no;syncBuiltinESMExports();`);
  for (const format of formats) { const r = await preserved(p.dir, () => cli(args(p.path, format), { NODE_OPTIONS: `--import=${preload}`, CONTRACT_WATCH_RPC_URL: 'PRIVATE' }));
    assert.equal(r.code, 0, r.stderr); safe(r.stdout); }
});

for (const extra of [['--json'], ['--out','PRIVATE'], ['--rpc','PRIVATE'], ['--rules','PRIVATE'], ['--config','PRIVATE'],
  ['--exit-code'], ['--format','html'], ['--format=html'], ['--template','PRIVATE'], ['PRIVATE']]) {
  test(`closed export CLI rejects ${extra.join(' ')}`, async t => {
    const p = await input(t); failure(await cli([...args(p.path), ...extra]), 'USAGE');
  });
}

test('format is explicit, validated before reading; exactly one path; supported flags anywhere', async t => {
  for (const args of [['export'], ['export','PRIVATE'], ['export','PRIVATE','--format'], ['export','PRIVATE','--format','json'],
    ['export','--format','html'], ['export','PRIVATE','--format','HTML'], ['export','PRIVATE','--format','--json'],
    ['export','--','PRIVATE','--format','html']]) failure(await cli(args), 'USAGE');
  await assert.rejects(exportSnapshot('PRIVATE', 'PRIVATE'), { code: 'USAGE' });
  const p = await input(t); for (const format of formats) {
    const r = await cli(['export','--format',format,p.path]); assert.equal(r.code, 0, r.stderr); assert.equal(r.stdout, await exportSnapshot(p.path, format));
  }
  failure(await cli(['inspect',p.path,'--format','html']), 'USAGE');
  failure(await cli(['diff',p.path,p.path,'--format','html']), 'USAGE');
});

test('legacy inspect, diff, minimal-proxy and rules report remain byte-identical around exports', async t => {
  const p = await input(t, direct), commands = [
    ['inspect',p.path], ['diff',p.path,p.path], ['diff',p.path,p.path,'--json','--exit-code'],
    ['diff',p.path,p.path,'--rules','examples/comparison-rules.json','--json'], ['minimal-proxy',p.path]
  ];
  const before = await Promise.all(commands.map(c => cli(c)));
  for (const r of before) assert.equal(r.code, 0, r.stderr);
  for (const format of formats) await preserved(p.dir, () => exportSnapshot(p.path, format));
  assert.deepEqual(await Promise.all(commands.map(c => cli(c))), before);
});
