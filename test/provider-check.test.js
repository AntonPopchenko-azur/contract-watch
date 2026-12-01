import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { checkProvider, providerCheckJson, providerBudget, PROVIDER_LIMITS } from '../src/provider-check.js';
import { diagnosticHttp, diagnosticRemote } from '../src/rpc-diagnostics.js';
import { createRpc } from '../src/rpc.js';
import { fakeRpc, cli, EMPTY, temporaryDirectory } from './helpers/fake-rpc.js';
import { watchChild, watchPreload } from './helpers/watch-child.js';

const f = JSON.parse(await fs.readFile(new URL('fixtures/provider-check/profile.json', import.meta.url), 'utf8'));
const errors = JSON.parse(await fs.readFile(new URL('fixtures/provider-check/errors.json', import.meta.url), 'utf8'));
const clone = () => structuredClone(f), q = n => `0x${BigInt(n).toString(16)}`;
const options = (rpc, extra = {}) => ({ rpc, address: f.address, chainId: f.chainId,
  genesisHash: f.genesis.hash, blockHash: f.block.hash, ...extra });
const args = (rpc, extra = []) => ['provider-check', '--rpc', rpc, '--address', f.address,
  '--chain-id', f.chainId, '--genesis-hash', f.genesis.hash, '--block-hash', f.block.hash, ...extra];
function answer(r, value = f) {
  if (r.method === 'eth_chainId') return q(value.chainId);
  if (r.method === 'eth_getBlockByHash') return value.block;
  if (r.method === 'eth_getBlockByNumber') return r.params[0] === '0x0' ? value.genesis : value.block;
  if (r.method === 'eth_getCode') return value.code;
  if (r.method === 'eth_getStorageAt') return value.slots[Object.keys(value.positions).find(k => value.positions[k] === r.params[1])];
  assert.fail('unexpected RPC method');
}
const server = (t, value = f) => fakeRpc(t, r => ({ result: answer(r, value) }));
function noLeak(text) { assert.doesNotMatch(text, /PRIVATE|secret|127\.0\.0\.1|SENSITIVE|stack|\.json/); }
function failure(result, code) {
  assert.equal(result.code, 1); assert.equal(result.stdout, '');
  assert.match(result.stderr, new RegExp(`^Error \\[${code}\\]: [^\\n]+\\n$`)); noLeak(result.stderr);
}
function diagnostic(result, at, code, outcome) {
  assert.equal(result.code, 1); assert.equal(result.stderr, ''); noLeak(result.stdout);
  const d = JSON.parse(result.stdout); assert.equal(d.status, 'failed');
  assert.equal(d.probes[at - 1].status, 'failed'); assert.equal(d.probes[at - 1].error.code, code);
  assert.equal(d.probes[at - 1].outcome, outcome); assert.equal(d.probes[at - 1].result, null);
  return d;
}

test('independent successful profile: exact eleven probes, selectors, observations and no broad support claim', async t => {
  const rpc = await server(t), result = await cli(args(rpc.url + '/PRIVATE?secret=PRIVATE'));
  assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, ''); noLeak(result.stdout);
  const d = JSON.parse(result.stdout);
  assert.equal(d.kind, 'contract-watch-provider-check'); assert.equal(d.schemaVersion, 1); assert.equal(d.profile, 'pinned-state-v1');
  assert.equal(d.status, 'passed'); assert.equal(d.identity, 'verified');
  assert.equal(d.verification.requests, f.expected.requests); assert.equal(d.verification.passed, 11);
  assert.equal(d.verification.failed, 0); assert.equal(d.verification.notTested, 0);
  assert.ok(Date.parse(d.verification.completedAt) >= Date.parse(d.verification.startedAt));
  assert.deepEqual(d.probes.map(p => p.id), f.expected.probeIds); assert.deepEqual(d.probes.map(p => p.method), f.expected.methods);
  assert.ok(d.probes.every(p => p.status === 'passed' && p.outcome === 'validated-response' && p.binding === 'verified'));
  assert.deepEqual(d.probes[4].result, { state: 'nonempty-code', bytes: 4, sha256: f.expected.codeSha256 });
  assert.deepEqual(d.probes.slice(5, 8).map(p => p.result.raw), Object.values(f.slots));
  assert.deepEqual(d.notTested, ['logs', 'beacon-call', 'retries', 'archive-ranges', 'block-tags', 'other-targets', 'other-blocks', 'future-support']);
  const selector = { blockHash: f.block.hash, requireCanonical: true };
  assert.deepEqual(rpc.calls.map(r => [r.method, r.params]), [
    ['eth_chainId', []], ['eth_getBlockByNumber', ['0x0', false]], ['eth_getBlockByHash', [f.block.hash, false]],
    ['eth_getBlockByNumber', [f.block.number, false]], ['eth_getCode', [f.address, selector]],
    ...Object.values(f.positions).map(p => ['eth_getStorageAt', [f.address, p, selector]]),
    ['eth_getBlockByNumber', [f.block.number, false]], ['eth_getBlockByNumber', ['0x0', false]], ['eth_chainId', []]
  ]);
  assert.deepEqual(rpc.calls.map(r => r.id), Array.from({ length: 11 }, (_, i) => i + 1));
});

test('empty code and zero slots are valid observations, not unavailable methods', async t => {
  const value = clone(); value.code = '0x'; for (const key of Object.keys(value.slots)) value.slots[key] = EMPTY;
  const rpc = await server(t, value), { report: d, exitCode } = await checkProvider(options(rpc.url));
  assert.equal(exitCode, 0); assert.equal(d.probes[4].result.state, 'empty-code'); assert.equal(d.probes[4].result.bytes, 0);
  assert.ok(d.probes.slice(5, 8).every(p => p.status === 'passed' && p.result.status === 'empty'));
});
for (const field of Object.keys(f.slots)) test(`noncanonical ${field} is valid raw DATA without proxy interpretation`, async t => {
  const value = clone(); value.slots[field] = '0x01' + '00'.repeat(31);
  const rpc = await server(t, value), { report: d, exitCode } = await checkProvider(options(rpc.url));
  const p = d.probes.find(p => p.id === `storage-${field}`);
  assert.equal(exitCode, 0); assert.equal(p.result.raw, value.slots[field]); assert.equal(p.result.status, 'noncanonical'); assert.equal(p.result.address, null);
});

for (const v of errors) for (const at of [3, 5, 6, 9]) test(`${v.name} at probe ${at}: narrow classification and dependency policy`, async t => {
  let count = 0;
  const rpc = await fakeRpc(t, r => ++count === at ? { error: v.error } : { result: answer(r) });
  const d = diagnostic(await cli(args(rpc.url)), at, v.code, v.outcome);
  const continues = at >= 5 && at <= 8 && v.continueState;
  assert.equal(d.identity, continues ? 'verified' : 'unverified');
  assert.ok(d.probes.filter(p => p.status === 'passed').every(p => p.binding === d.identity));
  if (!continues) {
    assert.equal(count, at); assert.ok(d.probes.slice(at).every(p => p.status === 'not-tested' && p.blockedBy === f.expected.probeIds[at - 1]));
  } else if (at === 6 && v.code === 'DIAG_METHOD_NOT_FOUND') {
    assert.equal(count, 9); assert.deepEqual(d.probes.slice(6, 8).map(p => [p.status, p.outcome, p.blockedBy]),
      Array.from({ length: 2 }, () => ['not-tested', 'earlier-method-not-found', 'storage-implementation']));
  } else { assert.equal(count, 11); assert.equal(d.verification.failed, 1); }
});

test('all state requests rejected still recheck identity, with no manufactured successful data', async t => {
  const rpc = await fakeRpc(t, r => ['eth_getCode', 'eth_getStorageAt'].includes(r.method)
    ? { error: { code: -32000, message: 'PRIVATE pruned state' } } : { result: answer(r) });
  const { report: d, exitCode } = await checkProvider(options(rpc.url));
  assert.equal(exitCode, 1); assert.equal(d.identity, 'verified'); assert.equal(d.verification.failed, 4); assert.equal(rpc.calls.length, 11);
  assert.ok(d.probes.slice(4, 8).every(p => p.outcome === 'request-rejected' && p.result === null));
});

for (const at of [1, 2, 3, 4, 9, 10, 11]) test(`critical null result at probe ${at} prevents dependent probes`, async t => {
  const rpc = await fakeRpc(t, r => ({ result: r.id === at ? null : answer(r) }));
  const header = ![1, 11].includes(at), code = header ? 'BLOCK_UNAVAILABLE' : 'RPC_DATA';
  const d = diagnostic(await cli(args(rpc.url)), at, code, header ? 'data-unavailable' : 'validation-error');
  assert.equal(d.identity, 'unverified'); assert.equal(rpc.calls.length, at);
  assert.ok(d.probes.slice(at).every(p => p.status === 'not-tested'));
});

for (const [name, at, mutate, code] of [
  ['chain before', 1, () => '0x2', 'CHAIN_MISMATCH'], ['chain after', 11, () => '0x2', 'CHAIN_MISMATCH'],
  ['genesis before', 2, v => ({ ...v, hash: f.block.hash }), 'DIAG_IDENTITY'],
  ['genesis after', 10, v => ({ ...v, hash: f.block.hash }), 'GENESIS_CHANGED'],
  ['genesis timestamp race', 10, v => ({ ...v, timestamp: '0x1' }), 'GENESIS_CHANGED'],
  ['hash mismatch', 3, v => ({ ...v, hash: f.genesis.hash }), 'DIAG_IDENTITY'],
  ['height-one mismatch', 3, v => ({ ...v, number: '0x1' }), 'DIAG_IDENTITY'],
  ['initial canonical hash', 4, v => ({ ...v, hash: f.genesis.hash }), 'BLOCK_NOT_CANONICAL'],
  ['final canonical hash', 9, v => ({ ...v, hash: f.genesis.hash }), 'BLOCK_CHANGED'],
  ['final canonical height', 9, v => ({ ...v, number: '0x65' }), 'BLOCK_CHANGED'],
  ['final canonical parent', 9, v => ({ ...v, parentHash: f.block.hash }), 'BLOCK_CHANGED'],
  ['final canonical timestamp', 9, v => ({ ...v, timestamp: '0x1' }), 'BLOCK_CHANGED']
]) test(`identity invalidation: ${name}`, async t => {
  const rpc = await fakeRpc(t, r => ({ result: r.id === at ? mutate(answer(r)) : answer(r) }));
  const d = diagnostic(await cli(args(rpc.url)), at, code, 'identity-error');
  assert.equal(d.identity, 'invalidated'); assert.equal(rpc.calls.length, at);
  assert.ok(d.probes.slice(0, at - 1).every(p => p.status === 'passed' && p.binding === 'invalidated'));
  assert.ok(d.probes.slice(at).every(p => p.status === 'not-tested'));
});

for (const [field, invalid] of [['number', '0x00'], ['number', q(1n << 256n)], ['hash', EMPTY], ['parentHash', EMPTY],
  ['parentHash', 'PRIVATE'], ['timestamp', '-1'], ['timestamp', null]]) test(`strict header ${field} rejects ${String(invalid).slice(0, 10)}`, async t => {
  const rpc = await fakeRpc(t, r => ({ result: r.id === 3 ? { ...f.block, [field]: invalid } : answer(r) }));
  const d = diagnostic(await cli(args(rpc.url)), 3, 'RPC_DATA', 'validation-error'); assert.equal(d.identity, 'unverified'); assert.equal(rpc.calls.length, 3);
});
for (const at of [5, 6, 7, 8]) for (const invalid of [null, 0, [], {}, '0x0', '0X00', '0xgg']) {
  test(`strict state probe ${at} rejects ${JSON.stringify(invalid)}`, async t => {
    const rpc = await fakeRpc(t, r => ({ result: r.id === at ? invalid : answer(r) }));
    const d = diagnostic(await cli(args(rpc.url)), at, 'RPC_DATA', 'validation-error');
    assert.equal(d.identity, 'unverified'); assert.equal(rpc.calls.length, at);
  });
}

test('uint256 identities/heights/timestamps and selected genesis preserve exact strings', async t => {
  const value = clone(), max = (1n << 256n) - 1n;
  value.chainId = max.toString(); value.block.number = q(max); value.block.timestamp = q(max);
  const rpc = await server(t, value), result = await checkProvider(options(rpc.url, { chainId: value.chainId }));
  assert.equal(result.report.chainId, value.chainId); assert.equal(result.report.probes[2].result.number, q(max));
  assert.equal(result.report.probes[2].result.timestamp, q(max));
  value.block = structuredClone(value.genesis); const genesisRpc = await server(t, value);
  assert.equal((await checkProvider(options(genesisRpc.url, { chainId: value.chainId, blockHash: value.genesis.hash }))).exitCode, 0);
});

for (const [name, invalid] of [
  ['null', null], ['array', []], ['string', 'PRIVATE'], ['missing message', { code: -32601 }],
  ['numeric message', { code: -32601, message: 1 }], ['string code', { code: '-32601', message: 'PRIVATE' }],
  ['fractional code', { code: -32601.5, message: 'PRIVATE' }], ['unsafe code', { code: 1e30, message: 'PRIVATE' }],
  ['unknown field', { code: -32601, message: 'PRIVATE', extra: 'PRIVATE' }]
]) test(`malformed RPC error ${name} cannot establish method absence`, async t => {
  assert.equal(diagnosticRemote(invalid), 'RPC_ENVELOPE');
  const rpc = await fakeRpc(t, r => r.id === 5 ? { error: invalid } : { result: answer(r) });
  diagnostic(await cli(args(rpc.url)), 5, 'RPC_ENVELOPE', 'validation-error'); assert.equal(rpc.calls.length, 5);
});

for (const [status, code, outcome] of [
  [401, 'DIAG_AUTH', 'authentication-failed'], [403, 'DIAG_FORBIDDEN', 'access-denied'],
  [429, 'DIAG_RATE_LIMIT', 'rate-limited'], [500, 'DIAG_SERVER', 'server-failure'],
  [502, 'DIAG_SERVER', 'server-failure'], [503, 'DIAG_SERVER', 'server-failure'], [599, 'DIAG_SERVER', 'server-failure'],
  [301, 'RPC_HTTP', 'http-failure'], [302, 'RPC_HTTP', 'http-failure'], [404, 'RPC_HTTP', 'http-failure']
]) test(`HTTP ${status} stops profile without retry, redirect, method claim or provider text`, async t => {
  assert.equal(diagnosticHttp(status), code); let closed;
  const close = new Promise(resolve => { closed = resolve; });
  const rpc = await fakeRpc(t, (r, res) => {
    if (r.id !== 5) return { result: answer(r) };
    res.once('close', closed); res.writeHead(status, { Location: '/PRIVATE', 'Retry-After': '1' }); res.end('PRIVATE -32601');
  });
  const d = diagnostic(await cli(args(rpc.url)), 5, code, outcome); await close;
  assert.equal(d.identity, 'unverified'); assert.equal(rpc.calls.length, 5); assert.equal(d.verification.notTested, 6);
});

for (const kind of ['declared-size', 'stream-size', 'headers', 'timeout', 'disconnect', 'compression',
  'duplicate-key', 'duplicate-error-code', 'utf8', 'utf16', 'bom', 'nesting', 'json', 'wrong-id', 'both', 'neither', 'array', 'version', 'unknown-field']) {
  test(`strict diagnostic transport ${kind}`, async t => {
    let closed; const close = new Promise(resolve => { closed = resolve; });
    const rpc = await fakeRpc(t, (r, res) => {
      if (r.id !== 5) return { result: answer(r) };
      res.once('close', closed);
      if (kind === 'timeout') return;
      if (kind === 'disconnect') { res.destroy(); return; }
      if (kind === 'declared-size') { res.writeHead(200, { 'content-length': 1048577 }); res.end(); return; }
      if (kind === 'stream-size') { res.write(' '.repeat(1048576)); res.end(' '); return; }
      if (kind === 'headers') { res.setHeader('X-Private', 'PRIVATE'.repeat(3000)); res.end('{}'); return; }
      if (kind === 'compression') { res.setHeader('content-encoding', 'gzip'); res.end('PRIVATE'); return; }
      if (kind === 'duplicate-key') { res.end(`{"jsonrpc":"2.0","id":${r.id},"result":null,"resu\\u006ct":"0x"}`); return; }
      if (kind === 'duplicate-error-code') { res.end(`{"jsonrpc":"2.0","id":${r.id},"error":{"code":-32601,"code":-32000,"message":"PRIVATE"}}`); return; }
      if (kind === 'utf8') { res.end(Buffer.from([0xff])); return; }
      const body = { jsonrpc: '2.0', id: r.id, result: '0x' };
      if (kind === 'utf16') { res.end(Buffer.from(JSON.stringify(body), 'utf16le')); return; }
      if (kind === 'bom') { res.end('\uFEFF' + JSON.stringify(body)); return; }
      if (kind === 'nesting') { res.end('{"a":'.repeat(7) + '0' + '}'.repeat(7)); return; }
      if (kind === 'json') { res.end('PRIVATE{'); return; }
      if (kind === 'wrong-id') body.id++;
      if (kind === 'version') body.jsonrpc = '1.0';
      if (kind === 'both') body.error = { code: -32601, message: 'PRIVATE' };
      if (kind === 'neither') delete body.result;
      if (kind === 'unknown-field') body.extra = 'PRIVATE';
      res.end(JSON.stringify(kind === 'array' ? [body] : body));
    });
    const code = kind.includes('size') ? 'RPC_SIZE' : ['headers', 'disconnect'].includes(kind) ? 'RPC_NETWORK'
      : kind === 'timeout' ? 'RPC_TIMEOUT' : kind === 'compression' ? 'RPC_ENCODING' : 'RPC_ENVELOPE';
    const outcome = code === 'RPC_SIZE' ? 'budget-exceeded' : code === 'RPC_NETWORK' ? 'transport-failure'
      : code === 'RPC_TIMEOUT' ? 'timeout' : 'validation-error';
    const d = diagnostic(await cli(args(rpc.url, ['--timeout-ms', '100'])), 5, code, outcome);
    await close; assert.equal(rpc.calls.length, 5); assert.equal(d.identity, 'unverified');
  });
}

test('state probe null remains invalid data while well-formed resource-not-found is unavailable', async t => {
  const rpc = await fakeRpc(t, r => r.id === 5 ? { error: { code: -32001, message: 'PRIVATE', data: { cause: 'PRIVATE' } } }
    : { result: r.id === 6 ? null : answer(r) });
  const { report: d, exitCode } = await checkProvider(options(rpc.url));
  assert.equal(exitCode, 1); assert.equal(d.probes[4].outcome, 'data-unavailable'); assert.equal(d.probes[5].outcome, 'validation-error');
  assert.equal(d.verification.failed, 2); assert.equal(d.identity, 'unverified'); assert.equal(rpc.calls.length, 6);
});

for (const [key, values, code] of [
  ['address', [undefined, '', 'PRIVATE', null], 'ADDRESS'], ['chainId', [undefined, '0', '01', q(1n << 256n)], 'CHAIN_ID'],
  ['genesisHash', [undefined, EMPTY, 'latest'], 'BLOCK_HASH'], ['blockHash', [undefined, EMPTY, 'latest'], 'BLOCK_HASH'],
  ['rpcEnv', ['lower', 'A'.repeat(65), 'PRIVATE-X'], 'USAGE'],
  ['timeoutMs', ['99', '10001', '0100', '1e3', '100\n', 100], 'DIAG_TIMEOUT_OPTION'],
  ['deadlineMs', ['99', '60001', '0100', '1e3', '100\n', 100], 'DIAG_DEADLINE_OPTION'],
  ['retries', ['0'], 'USAGE'], ['methods', [[]], 'USAGE'], ['profile', ['arbitrary'], 'USAGE']
]) for (const value of values) test(`input ${key}: ${String(value).slice(0, 10)} is refused before env/network`, async () => {
  await assert.rejects(checkProvider(options(undefined, { rpcEnv: 'PRIVATE', [key]: value }),
    { get PRIVATE() { assert.fail('environment read before validation'); } }), { code });
});

test('explicit environment is read once; direct endpoint and cancelled/invalid inputs never discover env', async t => {
  const rpc = await server(t); let reads = 0;
  const env = { get PRIVATE() { reads++; return rpc.url; }, get CONTRACT_WATCH_RPC_URL() { assert.fail('implicit env'); } };
  assert.equal((await checkProvider(options(undefined, { rpcEnv: 'PRIVATE' }), env)).exitCode, 0); assert.equal(reads, 1);
  await checkProvider(options(rpc.url), new Proxy({}, { get() { assert.fail('unselected env'); } }));
  await assert.rejects(checkProvider(options(undefined, { rpcEnv: 'PRIVATE' }), Object.create({ PRIVATE: rpc.url })), { code: 'CONFIG_ENV' });
  await assert.rejects(checkProvider(options(undefined), env), { code: 'USAGE' });
  await assert.rejects(checkProvider(options(rpc.url, { rpcEnv: 'PRIVATE' }), env), { code: 'USAGE' });
  const controller = new AbortController(); controller.abort('PRIVATE');
  await assert.rejects(checkProvider(options(undefined, { rpcEnv: 'PRIVATE' }), env, { signal: controller.signal }), { code: 'CAPTURE_CANCELLED' });
  assert.equal(reads, 1); assert.equal(rpc.calls.length, 22);
});

for (const extra of [['--json'], ['--out', 'PRIVATE'], ['--block', 'latest'], ['--depth', '1'], ['--retries', '0'],
  ['--config', 'PRIVATE'], ['--dir', 'PRIVATE'], ['--rpc-env', 'PRIVATE'], ['--block-hash', f.block.hash],
  ['--max-visits', '1'], ['--resolve-beacon'], ['--implementation-code'], ['--method', 'PRIVATE'], ['--address'], ['--profile', 'base']]) {
  test(`closed CLI rejects ${extra[0]}`, async t => {
    const rpc = await server(t); failure(await cli(args(rpc.url, extra)), 'USAGE'); assert.equal(rpc.calls.length, 0);
  });
}

test('request/body/output hard caps accept the boundary and refuse one extra', () => {
  const budget = providerBudget(); for (let i = 0; i < 11; i++) budget.beforeRequest();
  assert.equal(budget.snapshot().requests, 11); assert.throws(() => budget.beforeRequest(), { code: 'DIAG_REQUESTS' });
  budget.receiveBytes(4 * 1024 * 1024); assert.throws(() => budget.receiveBytes(1), { code: 'DIAG_BYTES' });
  const base = Buffer.byteLength(providerCheckJson({ padding: '' }));
  const exact = { padding: 'x'.repeat(PROVIDER_LIMITS.reportBytes - base) };
  assert.equal(Buffer.byteLength(providerCheckJson(exact)), 32 * 1024);
  assert.throws(() => providerCheckJson({ padding: exact.padding + 'x' }), { code: 'DIAG_REPORT' });
});

for (const excess of [0, 1]) test(`live aggregate response boundary: 4 MiB + ${excess}`, async t => {
  let total = 0;
  const rpc = await fakeRpc(t, (r, res) => {
    const raw = JSON.stringify({ jsonrpc: '2.0', id: r.id, result: answer(r) });
    const size = r.id <= 3 ? 1048576 : r.id === 11 ? 4 * 1048576 - total + excess : raw.length;
    assert.ok(size >= raw.length && size <= 1048576); total += size; res.end(raw + ' '.repeat(size - raw.length));
  });
  const { report: d, exitCode } = await checkProvider(options(rpc.url));
  assert.equal(rpc.calls.length, 11); assert.equal(exitCode, excess); assert.equal(d.verification.responseBytes, 4 * 1048576 + excess);
  if (excess) { assert.equal(d.probes[10].error.code, 'DIAG_BYTES'); assert.equal(d.identity, 'unverified'); }
  else assert.equal(d.status, 'passed');
});

for (const excess of [0, 1]) test(`decoded code boundary: 128 KiB + ${excess}`, async t => {
  const value = clone(); value.code = '0x' + '00'.repeat(128 * 1024 + excess);
  const rpc = await server(t, value), { report: d, stdout, exitCode } = await checkProvider(options(rpc.url));
  assert.equal(exitCode, excess); assert.ok(Buffer.byteLength(stdout) < 32768);
  if (excess) { assert.equal(d.probes[4].error.code, 'RPC_DATA'); assert.equal(rpc.calls.length, 5); }
  else assert.equal(d.probes[4].result.bytes, 128 * 1024);
});

test('one full 1 MiB valid padded RPC response is accepted', async t => {
  const rpc = await fakeRpc(t, (r, res) => {
    if (r.id !== 5) return { result: answer(r) };
    const raw = JSON.stringify({ jsonrpc: '2.0', id: r.id, result: f.code });
    res.end(raw + ' '.repeat(1048576 - raw.length));
  });
  assert.equal((await checkProvider(options(rpc.url))).exitCode, 0);
});

test('explicit maximum timeout/deadline and minimum timeout preserve profile limits', async t => {
  for (const timeoutMs of ['100', '10000']) {
    const rpc = await server(t), { report: d } = await checkProvider(options(rpc.url, { timeoutMs, deadlineMs: '60000' }));
    assert.equal(d.limits.timeoutMs, Number(timeoutMs)); assert.equal(d.limits.deadlineMs, 60000); assert.equal(d.limits.retries, 0);
  }
});

for (const at of [1, 5, 6, 9, 11]) test(`monotonic deadline at probe ${at} suppresses every partial diagnostic report`, async t => {
  let now = 0;
  const rpc = await fakeRpc(t, r => { if (r.id === at) now = 100; return { result: answer(r) }; });
  await assert.rejects(checkProvider(options(rpc.url, { deadlineMs: '100' }), {}, { now: () => now }), { code: 'CAPTURE_DEADLINE' });
  assert.equal(rpc.calls.length, at);
});

test('deadline wins over simultaneous remote rejection and after final report serialization', async t => {
  let now = 0;
  const rpc = await fakeRpc(t, r => { if (r.id === 5) { now = 100; return { error: errors[0].error }; } return { result: answer(r) }; });
  await assert.rejects(checkProvider(options(rpc.url, { deadlineMs: '100' }), {}, { now: () => now }), { code: 'CAPTURE_DEADLINE' });
  assert.equal(rpc.calls.length, 5);
  let final = false, checks = 0;
  const finalRpc = await fakeRpc(t, r => { if (r.id === 11) final = true; return { result: answer(r) }; });
  // Post-read check, post-validation check, then guard's check after serialization.
  await assert.rejects(checkProvider(options(finalRpc.url, { deadlineMs: '100' }), {}, {
    now: () => final && ++checks >= 3 ? 100 : 0
  }), { code: 'CAPTURE_DEADLINE' });
  assert.equal(finalRpc.calls.length, 11);
});

test('real deadline closes stalled transport and leaves stdout empty', async t => {
  let closed; const close = new Promise(resolve => { closed = resolve; });
  const rpc = await fakeRpc(t, (r, res) => {
    if (r.id === 5) { res.once('close', closed); res.write('{"jsonrpc":'); return; }
    return { result: answer(r) };
  });
  failure(await cli(args(rpc.url, ['--deadline-ms', '1000'])), 'CAPTURE_DEADLINE'); await close; assert.equal(rpc.calls.length, 5);
});

for (const signal of ['SIGINT', 'SIGTERM']) for (const at of [1, 5, 6, 11]) {
  test(`${signal} at request ${at}: abort/drain and empty stdout`, { timeout: 10000 }, async t => {
    let ready, closed;
    const requested = new Promise(resolve => { ready = resolve; }), close = new Promise(resolve => { closed = resolve; });
    const rpc = await fakeRpc(t, (r, res) => {
      if (r.id === at) { res.once('close', closed); if (at !== 1) res.write('{"jsonrpc":'); ready(); return; }
      return { result: answer(r) };
    });
    const child = watchChild(t, args(rpc.url)); await requested; child.p.kill(signal);
    const result = await child.result; await close;
    assert.equal(result.code, signal === 'SIGINT' ? 130 : 143); assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Error \[CAPTURE_CANCELLED\]: [^\n]+\n$/); noLeak(result.stderr); assert.equal(rpc.calls.length, at);
  });
}

for (const rejected of [false, true]) test(`first signal wins at ${rejected ? 'failed' : 'passed'} report boundary`, { timeout: 10000 }, async t => {
  const dir = await temporaryDirectory(t);
  const rpc = await fakeRpc(t, r => rejected && r.id === 5 ? { error: errors[0].error } : { result: answer(r) });
  const preload = await watchPreload(dir, 'none', 1, `
let diagnosticTurns=0;
timers.setImmediate=async(...a)=>{if(++diagnosticTurns===2){process.send({point:'diagnostic-report'});await new Promise(r=>process.once('message',r));}return immediate(...a);};
`);
  const child = watchChild(t, args(rpc.url), { NODE_OPTIONS: `--import=${preload}` });
  await child.message(m => m.point === 'diagnostic-report'); child.p.kill('SIGTERM'); await child.message(m => m.signal === 'SIGTERM');
  child.p.kill('SIGINT'); await child.message(m => m.signal === 'SIGINT'); child.p.send('resume');
  const result = await child.result;
  assert.equal(result.code, 143); assert.equal(result.stdout, ''); assert.equal(rpc.calls.length, 11);
});

test('no user-file reads/writes/discovery, implicit env or open/overlapping transports at output', async t => {
  const dir = await temporaryDirectory(t), rpc = await server(t), preload = join(dir, 'forbid.mjs');
  const source = join(dir, '.env'); await fs.writeFile(source, 'PRIVATE');
  await fs.writeFile(preload, `
import fs from 'node:fs/promises'; import http from 'node:http'; import {syncBuiltinESMExports} from 'node:module';
for(const k of ['open','writeFile','appendFile','mkdir','unlink','rm','rmdir','rename','link','symlink','chmod','truncate','readdir']) fs[k]=async()=>{throw Error('PRIVATE file operation');};
const read=fs.readFile;fs.readFile=async(p,...a)=>{if(!/\\.m?js$/.test(String(p)))throw Error('PRIVATE user-file read');return read(p,...a);};
const env=process.env;process.env=new Proxy(env,{get(t,k){if(k==='CONTRACT_WATCH_RPC_URL')throw Error('PRIVATE implicit env');return t[k];}});
const request=http.request;let active=0,peak=0,closed=0;
http.request=function(...a){active++;peak=Math.max(peak,active);if(active>1)throw Error('PRIVATE overlap');const r=request.apply(this,a);r.once('close',()=>{active--;closed++;});return r;};
const write=process.stdout.write.bind(process.stdout);process.stdout.write=(s,...a)=>{if(active!==0||peak!==1||closed!==11)throw Error('PRIVATE transport not drained');return write(s,...a);};
syncBuiltinESMExports();
`);
  const before = await fs.stat(source, { bigint: true });
  const result = await cli(args(rpc.url), { NODE_OPTIONS: `--import=${preload}`, CONTRACT_WATCH_RPC_URL: 'PRIVATE' });
  assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, '');
  assert.equal(await fs.readFile(source, 'utf8'), 'PRIVATE'); const after = await fs.stat(source, { bigint: true });
  assert.equal(after.mtimeNs, before.mtimeNs); assert.equal(after.mode, before.mode);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['.env', 'forbid.mjs']);
});

for (const v of errors) test(`legacy RPC preserves RPC_REMOTE for ${v.name}`, async t => {
  const rpc = await fakeRpc(t, () => ({ error: v.error }));
  await assert.rejects(createRpc(rpc.url)('eth_chainId'), { code: 'RPC_REMOTE' });
  await assert.rejects(createRpc(rpc.url, 10000, undefined, { diagnosticErrors: true })('eth_chainId'), { code: v.code });
  assert.equal(rpc.calls.length, 2);
});
for (const status of [401, 403, 429, 500, 502, 503, 302]) test(`legacy HTTP ${status} remains RPC_HTTP without retries`, async t => {
  const rpc = await fakeRpc(t, (r, res) => { res.writeHead(status, { 'Retry-After': '1', Location: '/PRIVATE' }); res.end('PRIVATE'); });
  await assert.rejects(createRpc(rpc.url)('eth_chainId'), { code: 'RPC_HTTP' }); assert.equal(rpc.calls.length, 1);
});

test('restricted RPC methods and previous range-only provider-limit classification stay unchanged', async t => {
  const rpc = await fakeRpc(t, () => ({ error: { code: -32005, message: 'PRIVATE' } }));
  const legacy = createRpc(rpc.url), diagnosticClient = createRpc(rpc.url, 10000, undefined, { diagnosticErrors: true });
  for (const method of ['eth_call', 'eth_getLogs', 'eth_sendRawTransaction', 'web3_clientVersion']) {
    await assert.rejects(diagnosticClient(method), { code: 'USAGE' });
  }
  assert.equal(rpc.calls.length, 0);
  await assert.rejects(legacy.eip1967RangeLogs(f.address, '0x1', '0x2'), { code: 'RANGE_PROVIDER_LIMIT' });
  await assert.rejects(legacy.eip1967Logs(f.address, f.block.hash), { code: 'RPC_REMOTE' });
  await assert.rejects(legacy.beaconImplementation(f.address, f.address, f.block.hash), { code: 'RPC_REMOTE' });
  await assert.rejects(diagnosticClient('eth_getCode', [f.address, { blockHash: f.block.hash, requireCanonical: true }]), { code: 'DIAG_REJECTED' });
  assert.equal(rpc.calls.length, 4);
});

test('previous strictJson does not opt into new diagnostic error/envelope classifications', async t => {
  const rpc = await fakeRpc(t, () => ({ extra: 'PRIVATE', error: { code: '-32601', message: 'PRIVATE' } }));
  await assert.rejects(createRpc(rpc.url, 10000, undefined, { strictJson: true })('eth_chainId'), { code: 'RPC_REMOTE' });
  await assert.rejects(createRpc(rpc.url, 10000, undefined, { diagnosticErrors: true })('eth_chainId'), { code: 'RPC_ENVELOPE' });
});

test('offline minimal/inspect/diff reports remain byte identical before and after diagnosis', async t => {
  const commands = [['minimal-proxy', 'test/fixtures/minimal-proxy/snapshot-v1.json'], ['inspect', 'examples/before.json'],
    ['diff', '--json', 'examples/before.json', 'examples/after.json']];
  const before = await Promise.all(commands.map(c => cli(c))), rpc = await server(t);
  assert.equal((await cli(args(rpc.url))).code, 0);
  assert.deepEqual(await Promise.all(commands.map(c => cli(c))), before);
});
