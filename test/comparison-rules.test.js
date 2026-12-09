import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateRules, rulesDiffDocument, readRulesDiff, rulesDiffJson, rulesDiffText, rulesDiffExitCode,
  RULE_FIELDS, MAX_RULES_BYTES, MAX_RULES_REPORT_BYTES } from '../src/comparison-rules.js';
import { diffDocument } from '../src/report.js';
import { cli, temporaryDirectory, EMPTY, word } from './helpers/fake-rpc.js';
import { json, preserved } from './helpers/history-fixture.js';

const load = name => fs.readFile(new URL(`fixtures/comparison-rules/${name}.json`, import.meta.url), 'utf8').then(JSON.parse);
const [before, after, expected] = await Promise.all(['before-v2', 'after-v2', 'expected'].map(load));
const copy = v => structuredClone(v), execute = promisify(execFile), hash = n => `0x${n.repeat(64)}`;
const rules = (fields = expected.fieldOrder) => ({ kind: 'contract-watch-comparison-rules', schemaVersion: 1, fields });
const v1 = v => { const s = copy(v); s.schemaVersion = 1; delete s.implementation; return s; };
function version(v, n) {
  const s = copy(v); s.schemaVersion = n;
  if (n === 1) delete s.implementation;
  if (n === 3) s.migration = { fromVersion: 2 };
  if (n === 4) s.genesis = { status: 'observed', hash: hash('e') };
  return s;
}
async function files(t, a = before, b = after, r = rules()) {
  const dir = await temporaryDirectory(t), paths = ['PRIVATE_before.json', 'PRIVATE_after.json', 'PRIVATE_rules.json'].map(n => join(dir, n));
  for (const [i, value] of [a, b, r].entries()) await fs.writeFile(paths[i], typeof value === 'string' || Buffer.isBuffer(value) ? value : json(value), { mode: 0o600 });
  return { dir, paths, args: ['diff', paths[0], paths[1], '--rules', paths[2]] };
}
function safe(text) { assert.doesNotMatch(text, /PRIVATE|secret|https?:|stack|at .*\.js/); }
function failure(result, code) {
  assert.equal(result.code, 1); assert.equal(result.stdout, '');
  assert.match(result.stderr, new RegExp(`^Error \\[${code}\\]: [^\\n]+\\n$`)); safe(result.stderr);
}

test('independent expected vectors preserve the whole legacy document and all fields despite exclusion', () => {
  assert.deepEqual(RULE_FIELDS, expected.fieldOrder);
  const d = rulesDiffDocument(before, after, rules(['beacon-slot']));
  assert.equal(d.kind, 'contract-watch-rules-diff'); assert.equal(d.schemaVersion, 1); assert.equal(d.mode, 'offline');
  assert.deepEqual(d.comparison, diffDocument(before, after)); assert.deepEqual(d.significance, expected.selectedOnlyBeacon);
  assert.deepEqual(d.fields.map(f => f.id), expected.fieldOrder); assert.deepEqual(d.fields.map(f => f.status), expected.statuses);
  assert.deepEqual(d.comparison.changes.map(c => c.field), expected.factualChanges);
  assert.deepEqual(d.comparison.implementation.changes.map(c => c.field), expected.implementationChanges);
  assert.deepEqual(d.comparison.notices, expected.notices);
  for (const line of expected.textLines) assert.ok(rulesDiffText(d).split('\n').includes(line), line);
  assert.equal(d.fields[2].after.raw, after.slots.admin); assert.equal(d.fields[1].before.raw, before.slots.implementation);
});

for (const n of [1, 2, 3, 4]) for (const changeExit of [false, true]) for (const format of ['text', 'json']) {
  test(`snapshot v${n}, ${format}, exit-code ${changeExit}: new reports and preserved source files`, async t => {
    const p = await files(t, version(before, n), version(after, n), rules(['target-code']));
    for (const path of p.paths) await fs.chmod(path, 0o444);
    const r = await preserved(p.dir, () => cli([...p.args, ...(format === 'json' ? ['--json'] : []), ...(changeExit ? ['--exit-code'] : [])]));
    assert.equal(r.code, changeExit ? 2 : 0, r.stderr); assert.equal(r.stderr, ''); safe(r.stdout);
    if (format === 'json') { const d = JSON.parse(r.stdout); assert.equal(d.comparison.schemaVersion, n); assert.equal(d.significance.status, 'changed'); }
    else assert.match(r.stdout, /Significance: changed/);
  });
}

for (const field of expected.fieldOrder) for (const selected of [false, true]) {
  test(`${field} changed and ${selected ? 'selected' : 'excluded'}: exact field significance`, () => {
    let a = copy(before), b = copy(before); b.block = after.block;
    if (field === 'target-code') b.code = '0x6001';
    else if (field.endsWith('-slot')) { a = v1(a); b = v1(b); b.slots[field.slice(0, -5)] = '0x01' + '00'.repeat(31); }
    else if (field === 'implementation-address') { b.implementation.address = after.implementation.address; b.implementation.raw = after.implementation.raw; }
    else b.implementation.code = after.implementation.code;
    const chosen = selected ? [field] : [field === 'target-code' ? 'admin-slot' : 'target-code'];
    const d = rulesDiffDocument(a, b, rules(chosen));
    assert.equal(d.significance.status, selected ? 'changed' : 'unchanged'); assert.equal(d.comparison.changed, true);
    assert.equal(d.fields.find(f => f.id === field).status, 'changed'); assert.equal(d.fields.find(f => f.id === field).selected, selected);
    assert.equal(rulesDiffExitCode(d, true), selected ? 2 : 0); assert.equal(rulesDiffExitCode(d), 0);
  });
}

test('all fields have canonical order independent of rule order or object key order', () => {
  const a = rulesDiffDocument(before, after, rules()), b = rulesDiffDocument(before, after,
    { fields: [...expected.fieldOrder].reverse(), schemaVersion: 1, kind: 'contract-watch-comparison-rules' });
  assert.deepEqual(a, b); assert.deepEqual(a.significance.changedFields, expected.changedFields);
  assert.deepEqual(validateRules(rules(['implementation-code', 'target-code'])).fields, ['target-code', 'implementation-code']);
});

test('same low address with noncanonical high word bytes is a raw slot change', () => {
  const a = v1(before), b = v1(before); b.block = after.block;
  b.slots.beacon = '0x01' + a.slots.beacon.slice(4);
  const d = rulesDiffDocument(a, b, rules(['beacon-slot']));
  assert.equal(d.significance.status, 'changed'); assert.equal(d.fields[3].after.status, 'noncanonical');
  assert.equal(d.fields[3].after.raw, b.slots.beacon); assert.ok(rulesDiffText(d).includes(b.slots.beacon));
});

for (const empty of ['target', 'implementation']) test(`observed ${empty} empty code is data, not unavailability`, () => {
  let a = copy(before), b = copy(before); b.block = after.block;
  const field = empty === 'target' ? 'target-code' : 'implementation-code';
  if (empty === 'target') { a = v1(a); b = v1(b); b.code = '0x'; }
  else { b.implementation.code = '0x'; b.implementation.status = 'no-code'; }
  const changed = rulesDiffDocument(a, b, rules([field])); assert.equal(changed.significance.status, 'changed');
  const same = rulesDiffDocument(b, b, rules([field])); assert.equal(same.significance.status, 'unchanged');
  assert.equal(same.fields.find(f => f.id === field).before.bytes, 0);
});

for (const kind of ['v1', 'skipped', 'not-recorded', 'provenance-changed']) for (const field of ['implementation-address', 'implementation-code']) {
  test(`${kind} ${field} cannot become unchanged; exclusion keeps unavailable evidence`, () => {
    let a = copy(before), b = copy(before); b.block = after.block;
    if (kind === 'v1') { a = v1(a); b = v1(b); }
    if (kind === 'skipped') { a.slots.beacon = EMPTY; a.implementation = { status: 'skipped', reason: 'EMPTY_SLOTS' }; }
    if (kind === 'not-recorded') { a = version(a, 3); b = version(b, 3); a.migration.fromVersion = 1; a.implementation = { status: 'not-recorded' }; }
    if (kind === 'provenance-changed') { b.slots.beacon = word('0x' + '44'.repeat(20)); b.implementation.beacon = '0x' + '44'.repeat(20); }
    const d = rulesDiffDocument(a, b, rules([field]));
    assert.equal(d.significance.status, 'incomplete'); assert.equal(d.significance.changed, false);
    assert.deepEqual(d.significance.unavailableFields, [field]); assert.equal(rulesDiffExitCode(d), 1); assert.equal(rulesDiffExitCode(d, true), 1);
    const entry = d.fields.find(f => f.id === field); assert.equal(entry.status, 'unavailable'); assert.equal(entry.reason, kind === 'v1' ? 'absent-in-version' : kind);
    if (kind !== 'provenance-changed') assert.equal(entry.before, null);
    const excluded = rulesDiffDocument(a, b, rules(['target-code'])); assert.equal(excluded.significance.status, 'unchanged');
    assert.equal(excluded.fields.find(f => f.id === field).status, 'unavailable');
  });
}

test('same skipped or not-recorded observations remain unavailable, with both null values', () => {
  for (const n of [2, 3, 4]) {
    const a = version(before, n);
    if (n === 2) { a.slots.beacon = EMPTY; a.implementation = { status: 'skipped', reason: 'EMPTY_SLOTS' }; }
    else { a.implementation = { status: 'not-recorded' }; if (n === 3) a.migration.fromVersion = 1; }
    const d = rulesDiffDocument(a, a, rules(['implementation-code'])); assert.equal(d.significance.status, 'incomplete');
    assert.equal(d.fields[5].before, null); assert.equal(d.fields[5].after, null);
  }
});

test('incomplete takes precedence over selected changes without discarding those changes', async t => {
  const a = v1(before), b = v1(after), r = rules(['target-code', 'implementation-code']);
  const d = rulesDiffDocument(a, b, r); assert.equal(d.significance.status, 'incomplete'); assert.equal(d.significance.changed, true);
  assert.deepEqual(d.significance.changedFields, ['target-code']); const p = await files(t, a, b, r);
  for (const flags of [[], ['--json'], ['--exit-code'], ['--json', '--exit-code']]) {
    const result = await cli([...p.args, ...flags]); assert.equal(result.code, 1); assert.equal(result.stderr, ''); assert.ok(result.stdout);
  }
});

for (const changed of [false, true]) test(`same-height fork, changed ${changed}, keeps notice without choosing a source`, () => {
  const a = copy(before), b = copy(changed ? after : before); b.block.number = a.block.number; b.block.hash = after.block.hash;
  const d = rulesDiffDocument(a, b, rules(['target-code'])); assert.deepEqual(d.comparison.notices, ['SAME_HEIGHT_DIFFERENT_HASH']);
  assert.equal(d.significance.status, changed ? 'changed' : 'unchanged'); assert.match(rulesDiffText(d), /SAME_HEIGHT_DIFFERENT_HASH/);
});

for (const cause of ['excluded-code', 'height', 'implementation']) test(`same-hash ${cause} contradiction blocks significance even when excluded`, () => {
  const a = copy(before), b = copy(before);
  if (cause === 'excluded-code') b.code = after.code;
  if (cause === 'height') b.block.number = after.block.number;
  if (cause === 'implementation') { b.implementation.address = after.implementation.address; b.implementation.raw = after.implementation.raw; }
  const d = rulesDiffDocument(a, b, rules(['admin-slot']));
  assert.deepEqual(d.comparison.notices, ['INCONSISTENT_BLOCK_DATA']); assert.equal(d.significance.status, 'incomplete');
  assert.equal(d.significance.changed, false); assert.deepEqual(d.significance.blockedBy, ['INCONSISTENT_BLOCK_DATA']);
  assert.equal(rulesDiffExitCode(d), 1); assert.equal(rulesDiffExitCode(d, true), 1);
});

test('missing historical implementation at the same hash is unavailable without inventing a contradiction', () => {
  const a = version(before, 3), b = version(before, 3); a.migration.fromVersion = 1; a.implementation = { status: 'not-recorded' };
  const d = rulesDiffDocument(a, b, rules(['implementation-code']));
  assert.deepEqual(d.comparison.notices, []); assert.equal(d.significance.status, 'incomplete');
});

for (const [name, mutate, code] of [
  ['mixed versions', v => { v.schemaVersion = 1; delete v.implementation; }, 'DIFF_VERSION'],
  ['target', v => { v.address = '0x' + '99'.repeat(20); }, 'INCOMPARABLE'],
  ['chain', v => { v.chainId = '2'; }, 'INCOMPARABLE'],
  ['source', v => { v.source = 'rpc'; }, 'INCOMPARABLE'],
  ['descending height', v => { v.block.number = '0x1'; }, 'ORDER'],
  ['unknown field', v => { v.PRIVATE = true; }, 'SNAPSHOT'],
  ['invalid excluded code', v => { v.code = '0x0'; }, 'SNAPSHOT'],
  ['invalid excluded raw slot', v => { v.slots.admin = '0x'; }, 'SNAPSHOT'],
  ['invalid excluded implementation', v => { v.implementation.address = 'PRIVATE'; }, 'SNAPSHOT'],
  ['invalid capture time', v => { v.capturedAt = 'PRIVATE'; }, 'SNAPSHOT'],
  ['uint256 overflow', v => { v.chainId = (1n << 256n).toString(); }, 'SNAPSHOT']
]) test(`rules cannot bypass ${name}`, async t => {
  const b = copy(after); mutate(b);
  assert.throws(() => rulesDiffDocument(before, b, rules(['beacon-slot'])), { code });
  const p = await files(t, before, b, rules(['beacon-slot'])); failure(await cli([...p.args, '--json']), code);
});

for (const missing of [false, true]) test(`v4 genesis ${missing ? 'unavailable' : 'different'} remains a fatal identity error`, async t => {
  const a = version(before, 4), b = version(after, 4);
  if (missing) { b.genesis = { status: 'not-recorded' }; b.migration = { fromVersion: 2 }; }
  else b.genesis.hash = hash('f');
  const p = await files(t, a, b, rules(['admin-slot'])); failure(await cli(p.args), missing ? 'GENESIS_UNAVAILABLE' : 'GENESIS_MISMATCH');
});

test('maximum uint256 identity/heights remain exact; no numeric rounding', () => {
  const a = copy(before), b = copy(after), max = (1n << 256n) - 1n;
  a.chainId = b.chainId = max.toString(); a.block.number = `0x${(max - 1n).toString(16)}`; b.block.number = `0x${max.toString(16)}`;
  const d = rulesDiffDocument(a, b, rules()); assert.equal(d.comparison.chainId, max.toString());
  assert.ok(rulesDiffText(d).includes(`${max - 1n} (`)); assert.ok(rulesDiffText(d).includes(` -> ${max} (`));
});

for (const bad of [null, [], {}, true, 'PRIVATE', { ...rules(), kind: 'PRIVATE' }, { ...rules(), schemaVersion: 2 },
  { ...rules(), schemaVersion: '1' }, { ...rules(), extra: 'PRIVATE' }, { ...rules(), fields: [] },
  { ...rules(), fields: ['code'] }, { ...rules(), fields: ['target-code', 'target-code'] },
  { ...rules(), fields: ['target-code', 'PRIVATE'] }, { ...rules(), fields: 'target-code' },
  { ...rules(), fields: [null] }, { ...rules(), fields: [1] }, { ...rules(), fields: [{}] },
  { ...rules(), fields: ['*'] }, { ...rules(), fields: ['implementation.code'] }, { ...rules(), fields: [...expected.fieldOrder, 'target-code'] }]) {
  test(`strict rules schema refuses ${JSON.stringify(bad)}`, () => assert.throws(() => validateRules(bad), { code: 'RULES_INPUT' }));
}

for (const target of [0, 1, 2]) for (const malformed of ['utf8', 'bom', 'duplicate', 'deep', 'trailing', 'empty']) {
  test(`strict ${malformed} JSON at input ${target + 1} fails safely`, async t => {
    const p = await files(t);
    const raw = target === 2 ? json(rules()) : json(target === 0 ? before : after);
    let bytes;
    if (malformed === 'utf8') bytes = Buffer.concat([Buffer.from(raw), Buffer.from([0xff])]);
    if (malformed === 'bom') bytes = '\ufeff' + raw;
    if (malformed === 'duplicate') bytes = raw.replace('{', '{"schemaVersion":1,"schema\\u0056ersion":2,');
    if (malformed === 'deep') bytes = raw.replace('{', '{"PRIVATE":[[[[[[[0]]]]]]],');
    if (malformed === 'trailing') bytes = raw + 'PRIVATE';
    if (malformed === 'empty') bytes = '';
    await fs.writeFile(p.paths[target], bytes);
    failure(await preserved(p.dir, () => cli([...p.args, '--json'])), target === 2 ? 'RULES_INPUT' : 'SNAPSHOT');
  });
}

for (const n of [1, 2, 3, 4]) test(`snapshot v${n} file size boundary is exact`, async t => {
  const a = version(before, n), limit = n === 1 ? 512 * 1024 : 768 * 1024;
  const raw = json(a), p = await files(t, raw + ' '.repeat(limit - Buffer.byteLength(raw)), a, rules(['target-code']));
  assert.equal((await cli(p.args)).code, 0);
  await fs.appendFile(p.paths[0], ' '); failure(await cli(p.args), 'FILE_READ');
});

test('4 KiB rules boundary and 32 KiB serialized output boundaries are enforced', async t => {
  const raw = json(rules()), p = await files(t, before, after, raw + ' '.repeat(MAX_RULES_BYTES - Buffer.byteLength(raw)));
  assert.equal((await cli(p.args)).code, 0); await fs.appendFile(p.paths[2], ' '); failure(await cli(p.args), 'RULES_INPUT');
  const base = Buffer.byteLength(rulesDiffJson({ padding: '' }));
  const padding = 'a'.repeat(MAX_RULES_REPORT_BYTES - base);
  assert.equal(Buffer.byteLength(rulesDiffJson({ padding })), MAX_RULES_REPORT_BYTES);
  assert.throws(() => rulesDiffJson({ padding: padding + 'a' }), { code: 'RULES_REPORT' });
  const d = rulesDiffDocument(before, after, rules()); d.caveats = [];
  const textBase = Buffer.byteLength(rulesDiffText(d)); d.caveats = ['a'.repeat(MAX_RULES_REPORT_BYTES - textBase - 1)];
  assert.equal(Buffer.byteLength(rulesDiffText(d)), MAX_RULES_REPORT_BYTES);
  d.caveats[0] += 'a'; assert.throws(() => rulesDiffText(d), { code: 'RULES_REPORT' });
});

for (const field of ['code', 'implementation']) test(`128 KiB ${field} code is allowed, one extra byte is rejected`, async t => {
  const a = copy(before), b = copy(after);
  if (field === 'code') a.code = b.code = '0x' + '60'.repeat(128 * 1024);
  else a.implementation.code = b.implementation.code = '0x' + '60'.repeat(128 * 1024);
  const p = await files(t, a, b); const d = await readRulesDiff(...p.paths);
  assert.ok(Buffer.byteLength(rulesDiffJson(d)) < 32768);
  assert.equal(d.fields.find(f => f.id === (field === 'code' ? 'target-code' : 'implementation-code')).status, 'unchanged');
  if (field === 'code') b.code += '60'; else b.implementation.code += '60';
  await fs.writeFile(p.paths[1], json(b)); failure(await cli(p.args), 'SNAPSHOT');
});

for (const target of [0, 1, 2]) for (const kind of ['directory', 'missing', 'symlink', 'broken-link', 'fifo', 'socket']) {
  test(`input ${target + 1} rejects ${kind} without blocking or writing`, async t => {
    const p = await files(t), path = p.paths[target]; await fs.unlink(path);
    if (kind === 'directory') await fs.mkdir(path);
    if (kind === 'symlink') await fs.symlink(p.paths[(target + 1) % 3], path);
    if (kind === 'broken-link') await fs.symlink(join(p.dir, 'PRIVATE_absent'), path);
    if (kind === 'fifo') await execute('mkfifo', [path]);
    if (kind === 'socket') {
      const { createServer } = await import('node:net'); const server = createServer();
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
      t.after(() => new Promise(resolve => server.close(resolve)));
    }
    failure(await cli(p.args), target === 2 ? 'RULES_INPUT' : 'FILE_READ');
  });
}

for (const target of [0, 1, 2]) for (const fault of ['lying-size', 'mutation', 'replacement', 'mode', 'read', 'stat', 'close']) {
  test(`input ${target + 1} ${fault} race/IO error suppresses all output`, async t => {
    const p = await files(t), path = p.paths[target], preload = join(p.dir, 'race.mjs');
    if (fault === 'lying-size') await fs.truncate(path, (target === 2 ? MAX_RULES_BYTES : 768 * 1024) + 1);
    const inject = {
      'lying-size': `const stat=f.stat.bind(f);f.stat=async(...a)=>{const s=await stat(...a);s.size=1n;return s;};`,
      mutation: `const read=f.read.bind(f);let first=true;f.read=async(...a)=>{const r=await read(...a);if(first){first=false;await fs.appendFile(path,' ');}return r;};`,
      replacement: `const read=f.read.bind(f);let first=true;f.read=async(...a)=>{const r=await read(...a);if(first){first=false;await fs.rename(path,path+'.old');await fs.copyFile(path+'.old',path);}return r;};`,
      mode: `const read=f.read.bind(f);let first=true;f.read=async(...a)=>{const r=await read(...a);if(first){first=false;await fs.chmod(path,0o400);}return r;};`,
      read: `f.read=async()=>{throw Error('PRIVATE read');};`,
      stat: `f.stat=async()=>{throw Error('PRIVATE stat');};`,
      close: `const close=f.close.bind(f);f.close=async()=>{await close();throw Error('PRIVATE close');};`
    }[fault];
    await fs.writeFile(preload, `import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
const open=fs.open,stat=fs.lstat;
${fault === 'lying-size' ? `fs.lstat=async(...a)=>{const s=await stat(...a);if(String(a[0])===${JSON.stringify(path)})s.size=1n;return s;};` : ''}
fs.open=async function(path,...a){const f=await open.call(this,path,...a);if(String(path)===${JSON.stringify(path)}){${inject}}return f;};syncBuiltinESMExports();`);
    failure(await cli([...p.args, '--json'], { NODE_OPTIONS: `--import=${preload}` }), target === 2 ? 'RULES_INPUT' : 'FILE_READ');
  });
}

test('short reads are accumulated correctly, all handles close before stdout, and inputs remain unchanged', async t => {
  const p = await files(t), preload = join(p.dir, 'short-read.mjs');
  await fs.writeFile(preload, `import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
const paths=new Set(${JSON.stringify(p.paths)}),open=fs.open;let active=0,closed=0;
fs.open=async function(path,...a){const f=await open.call(this,path,...a);if(paths.has(String(path))){active++;const read=f.read.bind(f),close=f.close.bind(f);f.read=(b,o,n,p)=>read(b,o,Math.min(n,17),p);f.close=async()=>{await close();active--;closed++;};}return f;};
const write=process.stdout.write.bind(process.stdout);process.stdout.write=(...a)=>{if(active!==0||closed!==3)throw Error('PRIVATE handles');return write(...a);};syncBuiltinESMExports();`);
  const r = await preserved(p.dir, () => cli([...p.args, '--json'], { NODE_OPTIONS: `--import=${preload}` }));
  assert.equal(r.code, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), rulesDiffDocument(before, after, rules()));
});

test('code bytes determine target/implementation changes even with identical diagnostic hashes', async t => {
  const p = await files(t), preload = join(p.dir, 'digest.mjs');
  await fs.writeFile(preload, `import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';crypto.createHash=()=>({update(){return this;},digest(){return 'a'.repeat(64);}});syncBuiltinESMExports();`);
  const r = await cli([...p.args, '--json', '--exit-code'], { NODE_OPTIONS: `--import=${preload}` }); assert.equal(r.code, 2, r.stderr);
  const d = JSON.parse(r.stdout);
  for (const id of ['target-code', 'implementation-code']) {
    const f = d.fields.find(f => f.id === id); assert.equal(f.status, 'changed'); assert.equal(f.before.sha256, f.after.sha256);
  }
});

test('offline rules mode makes no network/env lookup/discovery or file writes', async t => {
  const p = await files(t), preload = join(p.dir, 'offline.mjs'); await fs.writeFile(join(p.dir, '.env'), 'PRIVATE_RPC=secret');
  await fs.writeFile(preload, `import http from 'node:http';import https from 'node:https';import net from 'node:net';import dns from 'node:dns';import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
const no=()=>{throw Error('PRIVATE forbidden')};http.request=https.request=net.Socket.prototype.connect=dns.lookup=globalThis.fetch=no;
const env=process.env;process.env=new Proxy(env,{get(t,k){if(/RPC|API_KEY|SECRET/.test(String(k)))no();return Reflect.get(t,k);}});
const allowed=new Set(${JSON.stringify(p.paths)}),open=fs.open;fs.open=function(p,flags,...a){if(!allowed.has(String(p))||typeof flags==='string'&&/[wa+]/.test(flags)||typeof flags==='number'&&(flags&3)!==0)no();return open.call(this,p,flags,...a);};
for(const k of ['writeFile','appendFile','mkdir','rename','unlink','chmod','utimes','readdir','opendir','link','symlink','truncate','rm'])fs[k]=no;syncBuiltinESMExports();`);
  const r = await preserved(p.dir, () => cli([...p.args, '--json'], { NODE_OPTIONS: `--import=${preload}`, CONTRACT_WATCH_RPC_URL: 'PRIVATE' }));
  assert.equal(r.code, 0, r.stderr); safe(r.stdout);
});

for (const extra of [['--rules', 'PRIVATE'], ['--rules=PRIVATE'], ['--json', '--json'], ['--exit-code', '--exit-code'],
  ['--rpc', 'PRIVATE'], ['--out', 'PRIVATE'], ['--config', 'PRIVATE'], ['--field', 'target-code'], ['PRIVATE']]) {
  test(`rules CLI rejects conflicts ${extra.join(' ')}`, async t => {
    const p = await files(t); failure(await cli([...p.args, ...extra]), 'USAGE');
  });
}

test('rules CLI requires a value and exactly two snapshots; accepts options anywhere', async t => {
  const p = await files(t);
  for (const args of [['diff', ...p.paths.slice(0, 2), '--rules'], ['diff', '--rules', '--json', ...p.paths.slice(0, 2)],
    ['diff', '--rules', p.paths[2], p.paths[0]], ['diff', '--rules', p.paths[2], ...p.paths]]) failure(await cli(args), 'USAGE');
  for (const args of [['diff', '--rules', p.paths[2], '--json', p.paths[0], p.paths[1]],
    ['diff', p.paths[0], '--rules', p.paths[2], p.paths[1], '--json']]) {
    const r = await cli(args); assert.equal(r.code, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), rulesDiffDocument(before, after, rules()));
  }
  failure(await cli(['inspect', p.paths[0], '--rules', p.paths[2]]), 'USAGE');
});

test('legacy diff text/JSON and exits remain byte-identical before and after rules mode, v1-v4', async t => {
  for (const n of [1, 2, 3, 4]) {
    const p = await files(t, version(before, n), version(after, n), rules(['beacon-slot']));
    const commands = [[], ['--json'], ['--exit-code'], ['--json', '--exit-code']].map(flags => ['diff', ...p.paths.slice(0, 2), ...flags]);
    const originals = await Promise.all(commands.map(c => cli(c)));
    assert.deepEqual(originals.map(r => r.code), [0, 0, 2, 2]);
    assert.equal((await cli([...p.args, '--exit-code'])).code, 0);
    assert.deepEqual(await Promise.all(commands.map(c => cli(c))), originals);
  }
});

test('sparse in-memory selections cannot silently drop missing entries', () => {
  assert.throws(() => validateRules(rules(['target-code', , 'admin-slot'])), { code: 'RULES_INPUT' });
});

test('direct versus beacon provenance is unavailable even when address and code agree', () => {
  const a = copy(before), b = copy(before); b.block = after.block;
  b.slots.beacon = EMPTY; b.slots.implementation = word(b.implementation.address);
  b.implementation = { status: 'observed', via: 'implementation-slot', address: a.implementation.address, code: a.implementation.code };
  const d = rulesDiffDocument(a, b, rules(['implementation-address', 'implementation-code']));
  assert.equal(d.significance.status, 'incomplete'); assert.deepEqual(d.significance.unavailableFields, ['implementation-address', 'implementation-code']);
  assert.equal(d.fields[4].before, d.fields[4].after); assert.equal(d.fields[4].reason, 'provenance-changed');
  assert.equal(d.comparison.implementation.before.via, 'beacon'); assert.equal(d.comparison.implementation.after.via, 'implementation-slot');
});

test('direct implementation address change preserves coupled raw slot change and separate significance', () => {
  const a = copy(before), b = copy(after);
  for (const v of [a, b]) { v.slots.beacon = EMPTY; v.slots.implementation = word(v.implementation.address);
    v.implementation = { status: 'observed', via: 'implementation-slot', address: v.implementation.address, code: v.implementation.code }; }
  const d = rulesDiffDocument(a, b, rules(['implementation-address']));
  assert.equal(d.significance.status, 'changed'); assert.deepEqual(d.significance.changedFields, ['implementation-address']);
  assert.equal(d.fields[1].selected, false); assert.equal(d.fields[1].status, 'changed'); assert.equal(d.fields[1].after.raw, b.slots.implementation);
});

for (const target of [0, 1, 2]) test(`input ${target + 1} replacement between lstat/open cannot evade inode verification`, async t => {
  const p = await files(t), path = p.paths[target], preload = join(p.dir, 'open-race.mjs');
  await fs.writeFile(preload, `import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
const open=fs.open;fs.open=async function(path,...a){if(String(path)===${JSON.stringify(path)}){await fs.rename(path,path+'.old');await fs.copyFile(path+'.old',path);}return open.call(this,path,...a);};syncBuiltinESMExports();`);
  failure(await cli(p.args, { NODE_OPTIONS: `--import=${preload}` }), target === 2 ? 'RULES_INPUT' : 'FILE_READ');
});

test('four maximum code blobs fit the input limits and fingerprint-only reports', async t => {
  const a = copy(before), b = copy(after);
  for (const v of [a, b]) { v.code = '0x' + '60'.repeat(128 * 1024); v.implementation.code = '0x' + '61'.repeat(128 * 1024); }
  const p = await files(t, a, b), d = await preserved(p.dir, () => readRulesDiff(...p.paths));
  assert.equal(d.fields[0].status, 'unchanged'); assert.equal(d.fields[5].status, 'unchanged');
  assert.ok(Buffer.byteLength(rulesDiffJson(d)) < MAX_RULES_REPORT_BYTES); assert.ok(Buffer.byteLength(rulesDiffText(d)) < MAX_RULES_REPORT_BYTES);
  assert.ok(!rulesDiffJson(d).includes(a.code));
});
