import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { compareProviders, comparisonBudget, providerCompareJson, COMPARISON_LIMITS } from '../src/provider-compare.js';
import { checkProvider } from '../src/provider-check.js';
import { fakeRpc, cli, EMPTY, temporaryDirectory } from './helpers/fake-rpc.js';
import { watchChild, watchPreload } from './helpers/watch-child.js';

const f = JSON.parse(await fs.readFile(new URL('fixtures/provider-compare/pair.json', import.meta.url), 'utf8'));
const q = n => `0x${BigInt(n).toString(16)}`;
const value = (side = 'first') => structuredClone({ ...f, ...f[side] });
const options = (a, b, extra = {}) => ({ address: f.address, chainId: f.chainId, genesisHash: f.genesis.hash,
  blockHash: f.block.hash, rpcFirst: a, rpcSecond: b, ...extra });
const args = (a, b, extra = []) => ['provider-compare', '--rpc-first', a, '--rpc-second', b, '--address', f.address,
  '--chain-id', f.chainId, '--genesis-hash', f.genesis.hash, '--block-hash', f.block.hash, ...extra];
function answer(r, v = value()) {
  if (r.method === 'eth_chainId') return q(v.chainId);
  if (r.method === 'eth_getBlockByHash') return v.block;
  if (r.method === 'eth_getBlockByNumber') return r.params[0] === '0x0' ? v.genesis : v.block;
  if (r.method === 'eth_getCode') return v.code;
  if (r.method === 'eth_getStorageAt') return v.slots[Object.keys(f.positions).find(k => f.positions[k] === r.params[1])];
  assert.fail('unexpected RPC');
}
const server = (t, v = value()) => fakeRpc(t, r => ({ result: answer(r, v) }));
const statuses = d => Object.values(d.fields).map(p => p.status);
function noLeak(text) { assert.doesNotMatch(text, /PRIVATE|secret|127\.0\.0\.1|SENSITIVE|stack|\.json/); }
function failure(r, code) { assert.equal(r.code, 1); assert.equal(r.stdout, ''); assert.match(r.stderr, new RegExp(`^Error \\[${code}\\]: [^\\n]+\\n$`)); noLeak(r.stderr); }

for (const same of [true, false]) test(`independent pair fixture: all fields ${same ? 'agree' : 'differ'}, exact order/pins/provenance`, async t => {
  const order = [];
  const a = await fakeRpc(t, r => { order.push('first'); return { result: answer(r) }; });
  const b = await fakeRpc(t, r => { order.push('second'); return { result: answer(r, value(same ? 'first' : 'second')) }; });
  const result = await cli(args(a.url + '/PRIVATE?secret=PRIVATE', b.url));
  assert.equal(result.code, same ? 0 : 2, result.stderr); assert.equal(result.stderr, ''); noLeak(result.stdout);
  const d = JSON.parse(result.stdout);
  assert.equal(d.kind, 'contract-watch-provider-compare'); assert.equal(d.schemaVersion, 1); assert.equal(d.binding, 'verified');
  assert.equal(d.status, same ? 'agreement' : 'disagreement'); assert.equal(d.endpointEquality, 'different');
  assert.deepEqual(Object.keys(d.fields), f.expected.fields);
  assert.deepEqual(statuses(d), same ? Array(4).fill('agreement') : f.expected.statuses);
  assert.deepEqual(order, [...Array(11).fill('first'), ...Array(11).fill('second')]);
  assert.equal(d.verification.requests, 22); assert.deepEqual(d.sources.map(s => s.verification.requests), [11, 11]);
  assert.equal(d.verification.responseBytes, d.sources.reduce((n, s) => n + s.verification.responseBytes, 0));
  assert.ok(Date.parse(d.sources[1].verification.startedAt) >= Date.parse(d.sources[0].verification.completedAt));
  for (const [i, rpc] of [a, b].entries()) {
    assert.deepEqual(rpc.calls.map(r => r.method), f.expected.methods);
    assert.deepEqual(rpc.calls.map(r => r.id), Array.from({ length: 11 }, (_, n) => 11 * i + n + 1));
    assert.deepEqual(d.sources[i].probes.map(p => p.id), f.expected.probeIds);
    const selector = { blockHash: f.block.hash, requireCanonical: true };
    assert.deepEqual(rpc.calls.map(r => r.params), [[], ['0x0', false], [f.block.hash, false], [f.block.number, false],
      [f.address, selector], ...Object.values(f.positions).map(p => [f.address, p, selector]), [f.block.number, false], ['0x0', false], []]);
    for (const [field, p] of Object.entries(d.fields)) {
      assert.equal(p.observations[i].sourceId, i ? 'second' : 'first'); assert.equal(p.observations[i].availability, 'available');
      assert.equal(p.observations[i].binding, 'verified');
      if (field !== 'code') assert.equal(p.observations[i].result.raw, value(i && !same ? 'second' : 'first').slots[field]);
    }
  }
  assert.equal(d.fields.code.observations[0].result.sha256, f.expected.firstCodeSha256);
  assert.doesNotMatch(result.stdout, /0x60006000/); assert.equal(d.limits.concurrency, 1); assert.equal(d.limits.retries, 0);
});

for (const field of f.expected.fields) test(`only ${field} differs; no aggregate truth selection`, async t => {
  const v = value(); if (field === 'code') v.code = f.second.code; else v.slots[field] = f.second.slots[field];
  const a = await server(t), b = await server(t, v), { report: d, exitCode } = await compareProviders(options(a.url, b.url));
  assert.equal(exitCode, 2); for (const key of f.expected.fields) assert.equal(d.fields[key].status, key === field ? 'disagreement' : 'agreement');
  assert.deepEqual(d.contradictions, []);
});

test('empty code/zero slots and hex case are valid agreement; same URL is permitted without independence claim', async t => {
  const v = value(); v.code = '0x'; for (const k of Object.keys(v.slots)) v.slots[k] = EMPTY;
  const rpc = await server(t, v), { report: d, exitCode } = await compareProviders(options(rpc.url, rpc.url));
  assert.equal(exitCode, 0); assert.equal(d.endpointEquality, 'identical'); assert.deepEqual(statuses(d), Array(4).fill('agreement'));
  assert.equal(d.fields.code.observations[0].result.state, 'empty-code'); assert.equal(rpc.calls.length, 22);
  const upper = value(); upper.code = '0x60AB'; upper.slots.beacon = '0xAB' + '00'.repeat(31);
  const lower = structuredClone(upper); lower.code = upper.code.toLowerCase(); lower.slots.beacon = upper.slots.beacon.toLowerCase();
  const a = await server(t, upper), b = await server(t, lower), result = await compareProviders(options(a.url, b.url));
  assert.equal(result.exitCode, 0); assert.equal(result.report.fields.beacon.observations[0].result.status, 'noncanonical');
});

for (const [part, field, replacement] of [['block', 'number', '0x65'], ['block', 'parentHash', '0x' + '11'.repeat(32)],
  ['block', 'timestamp', '0x1235'], ['genesis', 'timestamp', '0x1']]) {
  test(`same hash with different ${part}.${field} prevents every state comparison`, async t => {
    const v = value(); v[part][field] = replacement;
    const a = await server(t), b = await server(t, v), { report: d, exitCode } = await compareProviders(options(a.url, b.url));
    assert.equal(exitCode, 1); assert.equal(d.status, 'incomplete'); assert.equal(d.binding, 'contradictory');
    assert.deepEqual(d.sources.map(s => s.identity), ['verified', 'verified']);
    assert.deepEqual(d.contradictions, [{ subject: part === 'block' ? 'selected-block' : 'genesis', fields: [field], first: f[part], second: v[part] }]);
    assert.ok(Object.values(d.fields).every(p => p.status === 'unavailable' && p.reason === 'header-contradiction'));
    assert.ok(d.fields.code.observations.every(o => o.availability === 'available'));
  });
}

for (const side of [0, 1]) for (const [at, mutate, code] of [
  [1, () => '0x2', 'CHAIN_MISMATCH'], [2, v => ({ ...v, hash: f.block.hash }), 'DIAG_IDENTITY'],
  [3, v => ({ ...v, hash: f.genesis.hash }), 'DIAG_IDENTITY'], [4, v => ({ ...v, number: '0x65' }), 'BLOCK_NOT_CANONICAL'],
  [9, v => ({ ...v, number: '0x65' }), 'BLOCK_CHANGED'], [9, v => ({ ...v, timestamp: '0x1' }), 'BLOCK_CHANGED'],
  [10, v => ({ ...v, timestamp: '0x1' }), 'GENESIS_CHANGED'], [11, () => '0x2', 'CHAIN_MISMATCH']
]) test(`source ${side + 1} identity contradiction at ${at} invalidates binding without blocking the other source`, async t => {
  let n = 0;
  const bad = await fakeRpc(t, r => ({ result: ++n === at ? mutate(answer(r)) : answer(r) })), good = await server(t);
  const pair = side ? [good, bad] : [bad, good], { report: d, exitCode } = await compareProviders(options(...pair.map(r => r.url)));
  assert.equal(exitCode, 1); assert.equal(d.sources[side].identity, 'invalidated'); assert.equal(d.sources[1 - side].identity, 'verified');
  assert.equal(d.sources[side].probes[at - 1].error.code, code); assert.equal(n, at); assert.equal(good.calls.length, 11);
  assert.ok(d.sources[side].probes.filter(p => p.status === 'passed').every(p => p.binding === 'invalidated'));
  assert.ok(statuses(d).every(s => s === 'unavailable'));
  if (at > 8) { assert.ok(d.fields.code.observations[side].result); assert.equal(d.fields.code.observations[side].availability, 'unavailable'); }
});

for (const side of [0, 1]) for (const at of [1, 5, 6, 9, 11]) test(`source ${side + 1} missing response at ${at} never becomes equality`, async t => {
  let n = 0; const bad = await fakeRpc(t, r => ({ result: ++n === at ? null : answer(r) })), good = await server(t);
  const pair = side ? [good, bad] : [bad, good], { report: d, exitCode } = await compareProviders(options(...pair.map(r => r.url)));
  assert.equal(exitCode, 1); assert.equal(d.sources[side].identity, 'unverified'); assert.equal(n, at); assert.equal(good.calls.length, 11);
  assert.ok(statuses(d).every(s => s === 'unavailable'));
});

for (const both of [false, true]) test(`method-not-found skips retain distinct unread observations (${both ? 'both' : 'one'} source)`, async t => {
  const rejected = r => r.method === 'eth_getStorageAt' ? { error: { code: -32601, message: 'PRIVATE', data: 'SENSITIVE' } } : { result: answer(r) };
  const a = await fakeRpc(t, rejected), b = both ? await fakeRpc(t, rejected) : await server(t);
  const { report: d, exitCode, stdout } = await compareProviders(options(a.url, b.url)); noLeak(stdout);
  assert.equal(exitCode, 1); assert.equal(d.binding, 'verified'); assert.equal(d.fields.code.status, 'agreement');
  assert.equal(d.fields.implementation.status, 'unavailable'); assert.equal(d.fields.admin.status, both ? 'not-tested' : 'unavailable');
  assert.equal(d.fields.admin.observations[0].availability, 'not-tested'); assert.equal(d.fields.admin.observations[0].result, null);
  assert.deepEqual(d.sources.map(s => s.verification.requests), [9, both ? 9 : 11]);
});

test('both sources fail before state: not-tested is distinct from agreement and empty', async t => {
  const a = await fakeRpc(t, () => ({ error: { code: -32000, message: 'PRIVATE' } }));
  const { report: d, exitCode } = await compareProviders(options(a.url, a.url));
  assert.equal(exitCode, 1); assert.deepEqual(statuses(d), Array(4).fill('not-tested')); assert.equal(a.calls.length, 2);
  assert.ok(Object.values(d.fields).every(p => p.observations.every(o => o.result === null)));
});

for (const code of [-32000, -32001, -32602]) test(`generic state rejection ${code} permits independent fields and second source`, async t => {
  const a = await fakeRpc(t, r => r.method === 'eth_getCode' ? { error: { code, message: 'PRIVATE' } } : { result: answer(r) });
  const b = await server(t, value('second')), { report: d, exitCode } = await compareProviders(options(a.url, b.url));
  assert.equal(exitCode, 1); assert.deepEqual(statuses(d), ['unavailable', 'disagreement', 'disagreement', 'disagreement']);
  assert.equal(d.binding, 'verified'); assert.equal(a.calls.length, 11); assert.equal(b.calls.length, 11);
});

for (const [name, send, code] of [
  ['duplicate decoded key', (r, res) => res.end(`{"jsonrpc":"2.0","id":${r.id},"result":"0x","res\\u0075lt":"0x"}`), 'RPC_ENVELOPE'],
  ['invalid UTF8', (r, res) => res.end(Buffer.from([0xff])), 'RPC_ENVELOPE'],
  ['BOM', (r, res) => res.end('\ufeff{}'), 'RPC_ENVELOPE'],
  ['wrong ID', (r, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: '5', result: '0x' })), 'RPC_ENVELOPE'],
  ['unknown envelope key', (r, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: r.id, result: '0x', secret: true })), 'RPC_ENVELOPE'],
  ['result and error', (r, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: r.id, result: '0x', error: {} })), 'RPC_ENVELOPE'],
  ['invalid error code', (r, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: r.id, error: { code: '-32601', message: 'PRIVATE' } })), 'RPC_ENVELOPE'],
  ['deep error data', (r, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: r.id, error: { code: -32601, message: 'PRIVATE', data: [[[[[[[0]]]]]]] } })), 'RPC_ENVELOPE'],
  ['compressed', (r, res) => { res.setHeader('Content-Encoding', 'gzip'); res.end('PRIVATE'); }, 'RPC_ENCODING'],
  ['redirect', (r, res) => { res.writeHead(302, { Location: '/PRIVATE' }); res.end(); }, 'RPC_HTTP'],
  ['authentication', (r, res) => { res.writeHead(401); res.end('PRIVATE'); }, 'DIAG_AUTH'],
  ['rate limit', (r, res) => { res.writeHead(429, { 'Retry-After': '1' }); res.end(); }, 'DIAG_RATE_LIMIT'],
  ['server', (r, res) => { res.writeHead(503); res.end(); }, 'DIAG_SERVER'],
  ['headers', (r, res) => { res.setHeader('x-private', 'a'.repeat(16385)); res.end(); }, 'RPC_NETWORK'],
  ['declared body', (r, res) => { res.setHeader('Content-Length', 1048577); res.end('PRIVATE'); }, 'RPC_SIZE'],
  ['streamed body', (r, res) => res.end(' '.repeat(1048577)), 'RPC_SIZE'],
  ['transport', (r, res) => res.destroy(), 'RPC_NETWORK'],
  ['invalid code', (r, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: r.id, result: '0x0' })), 'RPC_DATA']
]) for (const side of [0, 1]) test(`source ${side + 1} strict ${name} failure is safe, finite and isolated`, async t => {
  let n = 0;
  const bad = await fakeRpc(t, (r, res) => { if (++n === 5) { send(r, res); return; } return { result: answer(r) }; });
  const good = await server(t), pair = side ? [good, bad] : [bad, good];
  const { report: d, exitCode, stdout } = await compareProviders(options(...pair.map(r => r.url)));
  assert.equal(exitCode, 1); noLeak(stdout); assert.equal(d.sources[side].probes[4].error.code, code);
  assert.equal(n, 5); assert.equal(good.calls.length, 11); assert.equal(d.fields.code.status, 'unavailable');
});

for (const badWord of ['0x', '0x' + '00'.repeat(31), '0x' + '00'.repeat(33), null, 0, '0x' + 'gg'.repeat(32)]) {
  test(`invalid raw word ${String(badWord).length} is never an empty observation`, async t => {
    const v = value(); v.slots.admin = badWord; const a = await server(t, v), b = await server(t);
    const { report: d, exitCode } = await compareProviders(options(a.url, b.url));
    assert.equal(exitCode, 1); assert.equal(d.sources[0].probes[6].error.code, 'RPC_DATA');
    assert.equal(d.fields.admin.observations[0].result, null); assert.equal(b.calls.length, 11);
  });
}

for (const [key, bad] of [['address', 'PRIVATE'], ['chainId', '0'], ['chainId', (1n << 256n).toString()],
  ['blockHash', EMPTY], ['genesisHash', EMPTY], ['blockHash', 'latest'], ['rpcFirst', 'PRIVATE'], ['rpcSecond', 'http://user:secret@localhost'],
  ['rpcFirstEnv', 'bad-name'], ['rpcSecondEnv', 'bad-name'], ['timeoutMs', '99'], ['timeoutMs', '0100'], ['timeoutMs', '10001'],
  ['deadlineMs', '99'], ['deadlineMs', '60001'], ['deadlineMs', '1e3'], ['deadlineMs', 100], ['unknown', 'PRIVATE']]) {
  test(`invalid ${key} is rejected before any environment or RPC access`, async t => {
    const rpc = await server(t); let reads = 0;
    const env = new Proxy({}, { get() { reads++; throw Error('PRIVATE'); }, getOwnPropertyDescriptor() { reads++; throw Error('PRIVATE'); } });
    await assert.rejects(compareProviders(options(rpc.url, rpc.url, { [key]: bad }), env));
    assert.equal(reads, 0); assert.equal(rpc.calls.length, 0);
  });
}

for (const extra of [['--rpc', 'PRIVATE'], ['--rpc-env', 'PRIVATE'], ['--retries', '0'], ['--block', 'latest'], ['--config', 'PRIVATE'],
  ['--out', 'PRIVATE'], ['--json'], ['--method', 'PRIVATE'], ['--rpc-first-env', 'PRIVATE'], ['--rpc-second', 'PRIVATE'],
  ['--deadline-ms=100'], ['--address'], ['PRIVATE']]) test(`closed comparison CLI rejects ${extra[0]}`, async t => {
  const rpc = await server(t); failure(await cli(args(rpc.url, rpc.url, extra)), 'USAGE'); assert.equal(rpc.calls.length, 0);
});

test('exactly two endpoint selections, selected own env once, all validation precedes env/network', async t => {
  const rpc = await server(t), reads = [];
  const env = { get PRIVATE_FIRST() { reads.push('first'); return rpc.url; }, get PRIVATE_SECOND() { reads.push('second'); return rpc.url; } };
  const opt = options(undefined, undefined, { rpcFirstEnv: 'PRIVATE_FIRST', rpcSecondEnv: 'PRIVATE_SECOND' });
  const { exitCode, stdout } = await compareProviders(opt, env); assert.equal(exitCode, 0); noLeak(stdout); assert.deepEqual(reads, ['first', 'second']);
  for (const input of [options(undefined, rpc.url), options(rpc.url, undefined), { ...opt, rpcFirst: rpc.url }, { ...opt, rpcSecond: rpc.url }]) {
    await assert.rejects(compareProviders(input, env), { code: 'USAGE' });
  }
  assert.deepEqual(reads, ['first', 'second']);
  await assert.rejects(compareProviders(opt, Object.create({ PRIVATE_FIRST: rpc.url, PRIVATE_SECOND: rpc.url })), { code: 'CONFIG_ENV' });
  await assert.rejects(compareProviders(opt, { PRIVATE_FIRST: rpc.url, PRIVATE_SECOND: 'PRIVATE' }));
  assert.equal(rpc.calls.length, 22);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(compareProviders(opt, env, { signal: controller.signal }), { code: 'CAPTURE_CANCELLED' });
  assert.deepEqual(reads, ['first', 'second']);
  const result = await cli(['provider-compare', '--rpc-first-env', 'PRIVATE_FIRST', '--rpc-second-env', 'PRIVATE_SECOND',
    '--address', f.address, '--chain-id', f.chainId, '--genesis-hash', f.genesis.hash, '--block-hash', f.block.hash],
  { PRIVATE_FIRST: rpc.url, PRIVATE_SECOND: rpc.url });
  assert.equal(result.code, 0, result.stderr); noLeak(result.stdout);
});

test('uint256 maxima remain exact in both sources and selectors; overflow cannot compare', async t => {
  const v = value(), max = (1n << 256n) - 1n; v.chainId = max.toString(); v.block.number = q(max); v.block.timestamp = q(max);
  const a = await server(t, v), b = await server(t, v);
  const { report: d, exitCode } = await compareProviders(options(a.url, b.url, { chainId: v.chainId }));
  assert.equal(exitCode, 0); assert.equal(d.chainId, v.chainId);
  assert.equal(d.sources[1].probes[2].result.number, q(max)); assert.equal(b.calls[3].params[0], q(max));
  for (const part of ['number', 'timestamp']) {
    const bad = value(); bad.block[part] = q(max + 1n); const rpc = await server(t, bad);
    const result = await compareProviders(options(rpc.url, rpc.url)); assert.equal(result.exitCode, 1);
    assert.equal(result.report.sources[0].probes[2].error.code, 'RPC_DATA');
  }
});

for (const height of [0, 1]) test(`genesis/height-${height} consistency remains required on both sources`, async t => {
  const v = value(); v.block = height ? { ...v.block, number: '0x1', parentHash: v.genesis.hash } : v.genesis;
  const rpc = await server(t, v), result = await compareProviders(options(rpc.url, rpc.url, { blockHash: v.block.hash }));
  assert.equal(result.exitCode, 0); assert.equal(result.report.sources[1].probes[2].result.number, q(height));
});

test('global request/byte/output bounds accept exact limits and reject the next unit', () => {
  const budget = comparisonBudget(); for (let i = 0; i < 22; i++) budget.beforeRequest();
  assert.equal(budget.snapshot().requests, 22); assert.throws(() => budget.beforeRequest(), { code: 'COMPARE_REQUESTS' });
  budget.receiveBytes(8 * 1048576); assert.throws(() => budget.receiveBytes(1), { code: 'COMPARE_BYTES' });
  const base = Buffer.byteLength(providerCompareJson({ padding: '' })), padding = 'x'.repeat(COMPARISON_LIMITS.reportBytes - base);
  assert.equal(Buffer.byteLength(providerCompareJson({ padding })), 65536);
  assert.throws(() => providerCompareJson({ padding: padding + 'x' }), { code: 'COMPARE_REPORT' });
});

function padded(t, excess = 0) {
  let n = 0, total = 0;
  return fakeRpc(t, (r, res) => {
    n++; const raw = JSON.stringify({ jsonrpc: '2.0', id: r.id, result: answer(r) });
    const size = n <= 3 ? 1048576 : n === 11 ? 4 * 1048576 - total + excess : raw.length;
    assert.ok(size >= raw.length && size <= 1048576); total += size; res.end(raw + ' '.repeat(size - raw.length));
  });
}
for (const mode of ['exact', 'source-excess', 'total-excess']) test(`live body budgets: ${mode}`, async t => {
  const a = await padded(t, mode === 'source-excess' ? 1 : 0);
  const b = mode === 'source-excess' ? await server(t) : await padded(t, mode === 'total-excess' ? 1 : 0);
  const result = await cli(args(a.url, b.url));
  if (mode === 'total-excess') failure(result, 'COMPARE_BYTES');
  else {
    assert.equal(result.code, mode === 'exact' ? 0 : 1, result.stderr); const d = JSON.parse(result.stdout);
    assert.equal(d.sources[0].verification.responseBytes, 4 * 1048576 + (mode === 'source-excess' ? 1 : 0));
    if (mode === 'exact') assert.equal(d.verification.responseBytes, 8 * 1048576);
    else { assert.equal(d.sources[0].probes[10].error.code, 'DIAG_BYTES'); assert.equal(d.sources[1].status, 'passed'); }
  }
  assert.equal(a.calls.length, 11); assert.equal(b.calls.length, 11);
});

for (const excess of [0, 1]) test(`two bounded code observations: 128 KiB + ${excess}`, async t => {
  const v = value(); v.code = '0x' + '00'.repeat(128 * 1024 + excess);
  const a = await server(t, v), b = await server(t, v), { report: d, exitCode, stdout } = await compareProviders(options(a.url, b.url));
  assert.equal(exitCode, excess); assert.ok(Buffer.byteLength(stdout) < 65536);
  if (excess) assert.equal(d.sources[0].probes[4].error.code, 'RPC_DATA');
  else { assert.equal(d.fields.code.status, 'agreement'); assert.equal(d.fields.code.observations[1].result.bytes, 128 * 1024); }
});

for (const at of [1, 5, 11, 12, 16, 22]) test(`whole invocation deadline at request ${at}, never reset for second source`, async t => {
  let now = 0;
  const rpc = await fakeRpc(t, r => { if (r.id === at) now = 100; return { result: answer(r) }; });
  await assert.rejects(compareProviders(options(rpc.url, rpc.url, { deadlineMs: '100' }), {}, { now: () => now }), { code: 'CAPTURE_DEADLINE' });
  assert.equal(rpc.calls.length, at);
});

test('deadline includes both sources and serialization; unexpected runtime failures never become a partial report', async t => {
  let now = 0;
  const rpc = await fakeRpc(t, r => { if (r.id === 11) now = 80; if (r.id === 12) now += 20; return { result: answer(r) }; });
  await assert.rejects(compareProviders(options(rpc.url, rpc.url, { deadlineMs: '100' }), {}, { now: () => now }), { code: 'CAPTURE_DEADLINE' });
  assert.equal(rpc.calls.length, 12);
  let final = false, checks = 0;
  const end = await fakeRpc(t, r => { if (r.id === 22) final = true; return { result: answer(r) }; });
  // Post-read, post-validation, pre-report, then outer guard after serialization.
  await assert.rejects(compareProviders(options(end.url, end.url, { deadlineMs: '100' }), {}, {
    now: () => final && ++checks >= 4 ? 100 : 0
  }), { code: 'CAPTURE_DEADLINE' });
  await assert.rejects(compareProviders(options(end.url, end.url), {}, { check() { throw Error('PRIVATE'); } }), /PRIVATE/);
});

for (const whole of [false, true]) test(`${whole ? 'whole deadline' : 'per-attempt timeout'} drains transport with correct second-source admission`, async t => {
  let closed; const close = new Promise(resolve => { closed = resolve; });
  const a = await fakeRpc(t, (r, res) => { if (r.id === 5) { res.once('close', closed); res.write('{'); return; } return { result: answer(r) }; });
  const b = await server(t), r = await cli(args(a.url, b.url, whole ? ['--deadline-ms', '1000'] : ['--timeout-ms', '500']));
  await close;
  if (whole) { failure(r, 'CAPTURE_DEADLINE'); assert.equal(b.calls.length, 0); }
  else { assert.equal(r.code, 1); const d = JSON.parse(r.stdout); assert.equal(d.sources[0].probes[4].error.code, 'RPC_TIMEOUT'); assert.equal(b.calls.length, 11); }
});

for (const signal of ['SIGINT', 'SIGTERM']) for (const at of [1, 5, 11, 12, 16, 22]) {
  test(`${signal} at request ${at} stops admission and drains with empty stdout`, { timeout: 10000 }, async t => {
    let ready, closed; const requested = new Promise(resolve => { ready = resolve; }), close = new Promise(resolve => { closed = resolve; });
    const rpc = await fakeRpc(t, (r, res) => {
      if (r.id === at) { res.once('close', closed); res.write('{'); ready(); return; } return { result: answer(r) };
    });
    const child = watchChild(t, args(rpc.url, rpc.url)); await requested; child.p.kill(signal);
    const result = await child.result; await close;
    assert.equal(result.code, signal === 'SIGINT' ? 130 : 143); assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Error \[CAPTURE_CANCELLED\]: [^\n]+\n$/); noLeak(result.stderr); assert.equal(rpc.calls.length, at);
  });
}
for (const [first, status] of [['SIGINT', 130], ['SIGTERM', 143]]) for (const rejected of [false, true]) {
  test(`first ${first} wins at ${rejected ? 'incomplete' : 'complete'} report boundary`, { timeout: 10000 }, async t => {
    const dir = await temporaryDirectory(t);
    const rpc = await fakeRpc(t, r => rejected && r.id === 5 ? { error: { code: -32602, message: 'PRIVATE' } } : { result: answer(r) });
    const preload = await watchPreload(dir, 'none', 1, `
let comparisonTurns=0;
timers.setImmediate=async(...a)=>{if(++comparisonTurns===2){process.send({point:'comparison-report'});await new Promise(r=>process.once('message',r));}return immediate(...a);};
`);
    const child = watchChild(t, args(rpc.url, rpc.url), { NODE_OPTIONS: `--import=${preload}` });
    await child.message(m => m.point === 'comparison-report'); child.p.kill(first); await child.message(m => m.signal === first);
    const second = first === 'SIGINT' ? 'SIGTERM' : 'SIGINT'; child.p.kill(second); await child.message(m => m.signal === second); child.p.send('resume');
    const r = await child.result; assert.equal(r.code, status); assert.equal(r.stdout, ''); assert.equal(rpc.calls.length, 22);
  });
}

test('signal before operation suppresses environment resolution and all admission', { timeout: 10000 }, async t => {
  const dir = await temporaryDirectory(t), rpc = await server(t);
  const preload = await watchPreload(dir, 'none', 1, `
let comparisonTurns=0;
timers.setImmediate=async(...a)=>{if(++comparisonTurns===1){process.send({point:'before-comparison'});await new Promise(r=>process.once('message',r));}return immediate(...a);};
`);
  const opt = args(rpc.url, rpc.url); opt.splice(1, 4, '--rpc-first-env', 'PRIVATE_MISSING_FIRST', '--rpc-second-env', 'PRIVATE_MISSING_SECOND');
  const child = watchChild(t, opt, { NODE_OPTIONS: `--import=${preload}` });
  await child.message(m => m.point === 'before-comparison'); child.p.kill('SIGINT'); await child.message(m => m.signal === 'SIGINT'); child.p.send('resume');
  const r = await child.result; assert.equal(r.code, 130); assert.equal(r.stdout, ''); assert.equal(rpc.calls.length, 0);
});

test('comparison has no user-file IO/discovery, implicit env or overlapping/open requests at output', async t => {
  const dir = await temporaryDirectory(t), rpc = await server(t), preload = join(dir, 'forbid.mjs');
  const source = join(dir, '.env'); await fs.writeFile(source, 'PRIVATE');
  await fs.writeFile(preload, `
import fs from 'node:fs/promises'; import http from 'node:http'; import {syncBuiltinESMExports} from 'node:module';
for(const k of ['open','writeFile','appendFile','mkdir','unlink','rm','rmdir','rename','link','symlink','chmod','truncate','readdir']) fs[k]=async()=>{throw Error('PRIVATE file operation');};
const read=fs.readFile;fs.readFile=async(p,...a)=>{if(!/\\.m?js$/.test(String(p)))throw Error('PRIVATE user-file read');return read(p,...a);};
const env=process.env;process.env=new Proxy(env,{get(t,k){if(k==='CONTRACT_WATCH_RPC_URL')throw Error('PRIVATE implicit env');return t[k];}});
const request=http.request;let active=0,peak=0,closed=0;
http.request=function(...a){active++;peak=Math.max(peak,active);if(active>1)throw Error('PRIVATE overlap');const r=request.apply(this,a);r.once('close',()=>{active--;closed++;});return r;};
const write=process.stdout.write.bind(process.stdout);process.stdout.write=(s,...a)=>{if(active!==0||peak!==1||closed!==22)throw Error('PRIVATE transport not drained');return write(s,...a);};
syncBuiltinESMExports();
`);
  const before = await fs.stat(source, { bigint: true });
  const result = await cli(args(rpc.url, rpc.url), { NODE_OPTIONS: `--import=${preload}`, CONTRACT_WATCH_RPC_URL: 'PRIVATE' });
  assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, ''); assert.equal(await fs.readFile(source, 'utf8'), 'PRIVATE');
  const after = await fs.stat(source, { bigint: true }); assert.equal(after.mtimeNs, before.mtimeNs); assert.equal(after.mode, before.mode);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['.env', 'forbid.mjs']);
});

test('provider-check v1 stays unchanged when reusing the profile; comparison does not influence other commands', async t => {
  const rpc = await server(t), input = { address: f.address, chainId: f.chainId, genesisHash: f.genesis.hash, blockHash: f.block.hash, rpc: rpc.url };
  const before = (await checkProvider(input)).report;
  const commands = [['minimal-proxy', 'test/fixtures/minimal-proxy/snapshot-v1.json'], ['inspect', 'examples/before.json'],
    ['diff', '--json', 'examples/before.json', 'examples/after.json']];
  const original = await Promise.all(commands.map(c => cli(c)));
  const comparison = await compareProviders(options(rpc.url, rpc.url)); assert.equal(comparison.exitCode, 0);
  const after = (await checkProvider(input)).report;
  const withoutTimes = d => { const copy = structuredClone(d); delete copy.verification.startedAt; delete copy.verification.completedAt; return copy; };
  assert.deepEqual(withoutTimes(after), withoutTimes(before));
  assert.deepEqual(comparison.report.sources[0].probes, before.probes); assert.equal(before.probes[4].result.code, undefined);
  assert.deepEqual(await Promise.all(commands.map(c => cli(c))), original);
});

test('code comparison uses bytes even when diagnostic fingerprints collide', async t => {
  const dir = await temporaryDirectory(t), preload = join(dir, 'digest.mjs');
  await fs.writeFile(preload, `
import crypto from 'node:crypto'; import {syncBuiltinESMExports} from 'node:module';
crypto.createHash=()=>({update(){return this;},digest(){return 'a'.repeat(64);}});syncBuiltinESMExports();
`);
  const a = await server(t), b = await server(t, value('second'));
  const r = await cli(args(a.url, b.url), { NODE_OPTIONS: `--import=${preload}` });
  assert.equal(r.code, 2, r.stderr); const d = JSON.parse(r.stdout);
  assert.equal(d.fields.code.status, 'disagreement');
  assert.equal(d.fields.code.observations[0].result.sha256, d.fields.code.observations[1].result.sha256);
});

test('cancellation between completed first profile and second admission prevents the next request', async t => {
  const controller = new AbortController(); let completed = false, checks = 0;
  const rpc = await fakeRpc(t, r => { if (r.id === 11) completed = true; return { result: answer(r) }; });
  await assert.rejects(compareProviders(options(rpc.url, rpc.url), {}, { signal: controller.signal,
    check() { if (completed && ++checks === 3) controller.abort(); }
  }), { code: 'RETRY_CANCELLED' });
  assert.equal(rpc.calls.length, 11);
});

test('missing selected second environment value is a global CLI error before either source', async t => {
  const rpc = await server(t), opt = args(rpc.url, rpc.url);
  opt.splice(3, 2, '--rpc-second-env', 'PRIVATE_MISSING_SECOND');
  failure(await cli(opt, { PRIVATE_MISSING_SECOND: '' }), 'CONFIG_ENV'); assert.equal(rpc.calls.length, 0);
});

test('comparison maximum time options remain one shared deadline with no retry', async t => {
  const rpc = await server(t);
  for (const timeoutMs of ['100', '10000']) {
    const { report: d, exitCode } = await compareProviders(options(rpc.url, rpc.url, { timeoutMs, deadlineMs: '60000' }));
    assert.equal(exitCode, 0); assert.equal(d.limits.timeoutMs, Number(timeoutMs)); assert.equal(d.limits.deadlineMs, 60000);
    assert.equal(d.limits.deadlineScope, 'whole-invocation'); assert.equal(d.limits.retries, 0);
  }
});
