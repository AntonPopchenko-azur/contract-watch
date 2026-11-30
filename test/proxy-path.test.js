import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { readProxyPath, proxyPathJson } from '../src/proxy-path.js';
import { pathSelection, visitLimit, pathBudget, PATH_LIMITS, ZERO_ADDRESS } from '../src/proxy-path-policy.js';
import { fakeRpc, cli, EMPTY, word, temporaryDirectory } from './helpers/fake-rpc.js';
import { watchChild, watchPreload } from './helpers/watch-child.js';

const f = JSON.parse(await fs.readFile(new URL('fixtures/proxy-path/mixed.json', import.meta.url), 'utf8'));
const vectors = JSON.parse(await fs.readFile(new URL('fixtures/minimal-proxy/vectors.json', import.meta.url), 'utf8'));
const clone = () => structuredClone(f);
const addr = n => `0x${BigInt(n).toString(16).padStart(40, '0')}`;
const q = n => `0x${BigInt(n).toString(16)}`;
const emptySlots = () => Object.fromEntries(Object.keys(f.positions).map(k => [k, EMPTY]));
const minimal = target => `0x363d3d373d3d3d363d73${target.slice(2)}5af43d82803e903d91602b57fd5bf3`;
const options = (rpc, value = f, extra = {}) => ({ rpc, address: value.root, chainId: value.chainId,
  genesisHash: value.genesis.hash, blockHash: value.block.hash, maxVisits: '16', ...extra });
const args = (rpc, visits = '16', extra = []) => ['proxy-path', '--rpc', rpc, '--address', f.root,
  '--chain-id', f.chainId, '--genesis-hash', f.genesis.hash, '--block-hash', f.block.hash, '--max-visits', visits, ...extra];
function answer(r, value = f) {
  if (r.method === 'eth_chainId') return q(value.chainId);
  if (r.method === 'eth_getBlockByHash') return value.block;
  if (r.method === 'eth_getBlockByNumber') return r.params[0] === '0x0' ? value.genesis : value.block;
  if (r.method === 'eth_call') {
    const beacon = (value.beacons ?? [value.beacon]).find(b => b.from === r.params[0].from && b.to === r.params[0].to);
    assert.ok(beacon, 'unexpected beacon caller/target'); return beacon.result;
  }
  const node = value.nodes.find(n => n.address === r.params[0]);
  assert.ok(node, 'read of unvisited or unobserved target');
  if (r.method === 'eth_getCode') return node.code;
  if (r.method === 'eth_getStorageAt') return node.slots[Object.keys(value.positions).find(k => value.positions[k] === r.params[1])];
  assert.fail('unexpected method');
}
const server = (t, value = f) => fakeRpc(t, r => ({ result: answer(r, value) }));
function failure(result, code) {
  assert.equal(result.code, 1); assert.equal(result.stdout, '');
  assert.match(result.stderr, new RegExp(`^Error \\[${code}\\]: [^\\n]+\\n$`));
  assert.doesNotMatch(result.stderr, /PRIVATE|secret|127\.0\.0\.1|stack|\.json/);
}
function linear(count, kind = 'implementation-slot') {
  const value = clone(); value.root = addr(1); value.beacons = [];
  value.nodes = Array.from({ length: count }, (_, i) => {
    const address = addr(i + 1), next = addr(i + 2), slots = emptySlots();
    if (kind === 'implementation-slot') slots.implementation = word(next);
    if (kind === 'beacon-slot') {
      slots.beacon = word(addr(100)); value.beacons.push({ from: address, to: addr(100), result: word(next) });
    }
    return { address, code: kind === 'minimal-runtime' ? minimal(next) : '0x6000', slots };
  });
  return value;
}

test('independent mixed fixture: full provenance, exact request trace, hashes and contexts', async t => {
  const rpc = await server(t), result = await readProxyPath(options(rpc.url + '/PRIVATE?secret=PRIVATE'));
  const d = result.report;
  assert.equal(result.exitCode, 0); assert.deepEqual(JSON.parse(result.stdout), d);
  assert.equal(d.kind, 'contract-watch-proxy-path'); assert.equal(d.schemaVersion, 1);
  assert.equal(d.mode, 'independent-address-observations'); assert.equal(d.executionPath, 'unverified');
  assert.equal(d.completeness, 'unverified'); assert.equal(d.status, 'stopped');
  assert.equal(d.stop.reason, f.expected.stop); assert.equal(d.verification.requests, f.expected.requests);
  assert.deepEqual(d.nodes.map(n => n.address), f.expected.order);
  assert.deepEqual(d.nodes.map(n => n.code.sha256), f.expected.codeSha256);
  assert.deepEqual(d.edges.map(e => e.source), f.expected.edgeKinds);
  assert.deepEqual(d.edges.map(e => e.toAddress), f.expected.targets);
  assert.deepEqual(d.edges.map(e => e.targetNode), [1, 2, 3]);
  assert.deepEqual(d.verification.before, d.verification.after);
  assert.ok(Date.parse(d.verification.completedAt) >= Date.parse(d.verification.startedAt));
  const selector = { blockHash: f.block.hash, requireCanonical: true };
  const body = [];
  for (const [index, n] of f.nodes.entries()) {
    assert.deepEqual(d.nodes[index].context, { codeAddress: n.address, storageAddress: n.address, selector });
    assert.deepEqual(Object.values(d.nodes[index].slots).map(s => s.raw), Object.values(n.slots));
    body.push(['eth_getCode', [n.address, selector]], ...Object.values(f.positions).map(p => ['eth_getStorageAt', [n.address, p, selector]]));
    if (index === 2) body.push(['eth_call', [{ from: n.address, to: f.beacon.to, gas: '0x186a0', value: '0x0', input: '0x5c60da1b' }, selector]]);
  }
  assert.deepEqual(rpc.calls.map(r => [r.method, r.params]), [
    ['eth_chainId', []], ['eth_getBlockByNumber', ['0x0', false]], ['eth_getBlockByHash', [f.block.hash, false]],
    ['eth_getBlockByNumber', [f.block.number, false]], ...body,
    ['eth_getBlockByNumber', [f.block.number, false]], ['eth_getBlockByNumber', ['0x0', false]], ['eth_chainId', []]
  ]);
  assert.deepEqual(rpc.calls.map(r => r.id), Array.from({ length: 24 }, (_, i) => i + 1));
  assert.equal(d.nodes[2].beaconCall.raw, f.beacon.result);
  assert.equal(d.nodes[2].beaconCall.callerIndependence, 'unverified');
  assert.doesNotMatch(result.stdout, /PRIVATE|secret|127\.0\.0\.1/);
});

for (const v of vectors) test(`independent runtime vector ${v.name}: no substring matching`, () => {
  const result = pathSelection(v.code, f.root, emptySlots());
  assert.equal(result.minimal.status, v.status);
  if (v.status === 'matched') assert.equal(result.sources[0].address, v.target);
  else assert.equal(result.reason, v.status === 'empty-code' ? 'empty-code' : 'no-supported-target');
});

for (const kind of ['implementation-slot', 'minimal-runtime', 'beacon-slot']) {
  for (const end of ['empty-code', 'no-supported-target', 'self-target', 'cycle', 'visit-limit']) {
    test(`${kind} walk ends at ${end} without rereading a visited target`, async t => {
      const value = linear(3, kind), last = value.nodes[2];
      if (['empty-code', 'no-supported-target'].includes(end)) { last.code = end === 'empty-code' ? '0x' : '0x00'; last.slots = emptySlots(); }
      if (['self-target', 'cycle'].includes(end)) {
        const next = end === 'self-target' ? last.address : value.root;
        if (kind === 'implementation-slot') last.slots.implementation = word(next);
        if (kind === 'minimal-runtime') last.code = minimal(next);
        if (kind === 'beacon-slot') value.beacons[2].result = word(next);
      }
      const rpc = await server(t, value), result = await readProxyPath(options(rpc.url, value, { maxVisits: '3' }));
      assert.equal(result.report.stop.reason, end); assert.equal(result.report.nodes.length, 3);
      assert.equal(result.exitCode, end === 'visit-limit' ? 1 : 0);
      assert.deepEqual(rpc.calls.filter(r => r.method === 'eth_getCode').map(r => r.params[0]), value.nodes.map(n => n.address));
      if (end === 'cycle') assert.equal(result.report.stop.repeatedNode, 0);
      if (end === 'self-target') assert.equal(result.report.stop.repeatedNode, 2);
      if (end === 'visit-limit') { assert.equal(result.report.status, 'limited'); assert.equal(result.report.edges.at(-1).targetNode, null); }
    });
  }
}

for (let visits = 1; visits <= 16; visits++) test(`mandatory visit bound ${visits}: exact worst-case RPC count and one active read`, async t => {
  const value = linear(visits, 'beacon-slot'), rpc = await server(t, value);
  const { report: d, exitCode } = await readProxyPath(options(rpc.url, value, { maxVisits: String(visits) }));
  assert.equal(d.nodes.length, visits); assert.equal(d.stop.reason, 'visit-limit'); assert.equal(exitCode, 1);
  assert.equal(d.verification.requests, 7 + 5 * visits); assert.equal(rpc.calls.length, 7 + 5 * visits);
  assert.equal(d.limits.maxRequests, 7 + 5 * visits); assert.equal(d.edges.at(-1).toAddress, addr(visits + 1));
});

for (const target of [ZERO_ADDRESS, f.root, addr(1)]) test(`root minimal target ${target}: exact leading zeros and self/zero flags`, async t => {
  const value = clone(); value.nodes[0].code = minimal(target); value.nodes[0].slots = emptySlots();
  const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value, { maxVisits: '1' }));
  assert.equal(d.edges[0].toAddress, target);
  assert.equal(d.edges[0].zeroAddress, target === ZERO_ADDRESS); assert.equal(d.edges[0].selfReference, target === f.root);
  assert.equal(d.stop.reason, target === ZERO_ADDRESS ? 'zero-target' : target === f.root ? 'self-target' : 'visit-limit');
  assert.equal(rpc.calls.length, 11);
});

test('zero root and zero embedded target retain both flags without another read', async t => {
  const value = linear(1, 'minimal-runtime'); value.root = ZERO_ADDRESS;
  value.nodes[0].address = ZERO_ADDRESS; value.nodes[0].code = minimal(ZERO_ADDRESS);
  const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value));
  assert.equal(d.stop.reason, 'zero-target'); assert.equal(d.edges[0].zeroAddress, true); assert.equal(d.edges[0].selfReference, true);
  assert.equal(rpc.calls.length, 11);
});

for (const conflict of ['direct+beacon', 'minimal+direct-agree', 'minimal+direct-disagree', 'minimal+beacon', 'all']) {
  test(`ambiguous ${conflict}: retain all source evidence, never choose or call beacon`, async t => {
    const value = clone(), node = value.nodes[0]; node.slots = emptySlots();
    if (conflict !== 'direct+beacon') node.code = minimal(f.nodes[1].address);
    if (conflict !== 'minimal+beacon') node.slots.implementation = word(conflict.endsWith('disagree') ? f.nodes[2].address : f.nodes[1].address);
    if (['direct+beacon', 'minimal+beacon', 'all'].includes(conflict)) node.slots.beacon = word(f.beacon.to);
    const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value));
    assert.equal(d.stop.reason, 'ambiguous-sources'); assert.equal(d.edges.length, 0);
    assert.equal(d.nodes[0].sources.length, conflict === 'all' ? 3 : 2); assert.equal(rpc.calls.length, 11);
    assert.equal(d.nodes[0].beaconCall, null);
  });
}

for (const field of Object.keys(f.positions)) test(`noncanonical ${field} blocks even an exact minimal candidate`, async t => {
  const value = clone(), node = value.nodes[0]; node.code = minimal(f.nodes[1].address); node.slots = emptySlots();
  node.slots[field] = '0x01' + '00'.repeat(31);
  const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value));
  assert.equal(d.stop.reason, 'noncanonical-slot'); assert.equal(d.nodes[0].slots[field].raw, node.slots[field]);
  assert.equal(d.nodes[0].slots[field].address, null); assert.equal(d.edges.length, 0); assert.equal(rpc.calls.length, 11);
});

test('empty code wins over populated slots; admin-only is not a target', async t => {
  for (const code of ['0x', '0x00']) {
    const value = clone(), node = value.nodes[0]; node.code = code;
    if (code !== '0x') { node.slots = emptySlots(); node.slots.admin = word(f.nodes[1].address); }
    const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value));
    assert.equal(d.stop.reason, code === '0x' ? 'empty-code' : 'no-supported-target'); assert.equal(d.edges.length, 0);
    assert.equal(d.nodes[0].sources.length, code === '0x' ? 1 : 0); assert.equal(rpc.calls.length, 11);
  }
});

const abi = JSON.parse(await fs.readFile(new URL('fixtures/beacon/abi.json', import.meta.url), 'utf8'));
for (const v of abi.invalid) test(`beacon ABI ${v.name}: no partial mixed walk on invalid return`, async t => {
  const value = clone(); value.beacon.result = v.result;
  const rpc = await server(t, value);
  failure(await cli(args(rpc.url)), 'BEACON_RESULT'); assert.equal(rpc.calls.length, 17);
});
for (const v of abi.valid) test(`beacon ABI ${v.name}: all target bytes retained at visit boundary`, async t => {
  const value = clone(); value.beacon.result = v.result;
  const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value, { maxVisits: '3' }));
  assert.equal(d.edges.at(-1).toAddress, v.implementation); assert.equal(d.nodes[2].beaconCall.raw, v.result.toLowerCase());
  assert.equal(d.stop.reason, 'visit-limit'); assert.equal(rpc.calls.length, 20);
});

for (let at = 1; at <= 24; at++) test(`RPC failure at mixed request ${at}: fail closed, no retry or later target`, async t => {
  let count = 0;
  const rpc = await fakeRpc(t, r => ++count === at ? { error: { code: -32000, message: 'PRIVATE secret stack' } } : { result: answer(r) });
  failure(await cli(args(rpc.url + '/PRIVATE')), 'RPC_REMOTE'); assert.equal(count, at);
});

for (const [name, at, mutate, code] of [
  ['initial chain', 1, () => '0x2', 'CHAIN_MISMATCH'], ['final chain', 24, () => '0x2', 'CHAIN_MISMATCH'],
  ['expected genesis', 2, v => ({ ...v, hash: f.block.hash }), 'PATH_GENESIS'],
  ['changed genesis', 23, v => ({ ...v, hash: f.block.hash }), 'GENESIS_CHANGED'],
  ['changed genesis timestamp', 23, v => ({ ...v, timestamp: '0x1' }), 'GENESIS_CHANGED'],
  ['hash lookup mismatch', 3, v => ({ ...v, hash: f.genesis.hash }), 'RPC_DATA'],
  ['initial canonical hash', 4, v => ({ ...v, hash: f.genesis.hash }), 'BLOCK_NOT_CANONICAL'],
  ['final canonical hash', 22, v => ({ ...v, hash: f.genesis.hash }), 'BLOCK_CHANGED'],
  ['initial canonical parent', 4, v => ({ ...v, parentHash: f.block.hash }), 'BLOCK_NOT_CANONICAL'],
  ['final canonical timestamp', 22, v => ({ ...v, timestamp: '0x1' }), 'BLOCK_CHANGED'],
  ['wrong number', 4, v => ({ ...v, number: '0x65' }), 'RPC_DATA'],
  ['null block', 3, () => null, 'BLOCK_UNAVAILABLE'],
  ['missing parent', 3, v => ({ ...v, parentHash: undefined }), 'RPC_DATA'],
  ['zero hash', 3, v => ({ ...v, hash: EMPTY }), 'RPC_DATA'],
  ['zero parent', 3, v => ({ ...v, parentHash: EMPTY }), 'RPC_DATA'],
  ['nonminimal quantity', 3, v => ({ ...v, number: '0x00' }), 'RPC_DATA'],
  ['oversized number', 3, v => ({ ...v, number: '0x1' + '0'.repeat(64) }), 'RPC_DATA'],
  ['negative timestamp', 3, v => ({ ...v, timestamp: '-1' }), 'RPC_DATA'],
  ['height-one wrong parent', 3, v => ({ ...v, number: '0x1' }), 'PATH_BLOCK'],
  ['genesis hash at nonzero height', 3, v => ({ ...v, parentHash: f.genesis.hash }), 'PATH_BLOCK']
]) test(`identity/header refusal: ${name}`, async t => {
  let count = 0;
  const rpc = await fakeRpc(t, r => ({ result: ++count === at ? mutate(answer(r)) : answer(r) }));
  failure(await cli(args(rpc.url)), code); assert.equal(count, at);
});

test('uint256 chain/heights/timestamps and selected genesis keep exact strings', async t => {
  const value = clone(), max = (1n << 256n) - 1n;
  value.chainId = max.toString(); value.block.number = q(max); value.block.timestamp = q(max);
  const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value));
  assert.equal(d.chainId, max.toString()); assert.equal(d.block.number, q(max)); assert.equal(d.block.timestamp, q(max));
  value.block = structuredClone(value.genesis);
  const genesisRpc = await server(t, value), result = await readProxyPath(options(genesisRpc.url, value));
  assert.equal(result.report.block.number, '0x0'); assert.equal(result.report.verification.requests, 24);
});

for (const method of ['eth_getCode', 'eth_getStorageAt']) for (const value of [null, 1, {}, '0x0', '0X00', '0xgg']) {
  test(`invalid ${method} data ${JSON.stringify(value)} never becomes empty evidence`, async t => {
    let hit = false;
    const rpc = await fakeRpc(t, r => {
      if (!hit && r.method === method) { hit = true; return { result: value }; }
      return { result: answer(r) };
    });
    failure(await cli(args(rpc.url)), 'RPC_DATA');
  });
}

for (const [key, values, code] of [
  ['address', [undefined, '', 'PRIVATE', null], 'ADDRESS'],
  ['chainId', [undefined, '0', '01', q(1n << 256n)], 'CHAIN_ID'],
  ['genesisHash', [undefined, EMPTY, 'latest'], 'BLOCK_HASH'], ['blockHash', [undefined, EMPTY, 'latest'], 'BLOCK_HASH'],
  ['maxVisits', [undefined, '0', '17', '01', '+1', '1e1', '1.0', '0x1', 1, null, '1\n'], 'PATH_VISITS'],
  ['rpcEnv', ['lower', 'A'.repeat(65), 'PRIVATE-X'], 'USAGE'],
  ['timeoutMs', ['99', '60001', '0100', 100], 'TIMEOUT_OPTION'], ['deadlineMs', ['99', '600001', '0100', 100], 'DEADLINE_OPTION'],
  ['retries', ['0'], 'USAGE']
]) for (const value of values) test(`input ${key} refused before env: ${String(value).slice(0, 10)}`, async () => {
  await assert.rejects(readProxyPath(options(undefined, f, { rpcEnv: 'PRIVATE', [key]: value }),
    { get PRIVATE() { assert.fail('env before validation'); } }), { code });
});

test('explicit env read once, direct endpoint never reads env, cancellation precedes env', async t => {
  const rpc = await server(t); let reads = 0;
  const env = { get PRIVATE() { reads++; return rpc.url; }, get CONTRACT_WATCH_RPC_URL() { assert.fail('implicit env'); } };
  await readProxyPath(options(undefined, f, { rpcEnv: 'PRIVATE' }), env); assert.equal(reads, 1);
  await readProxyPath(options(rpc.url), new Proxy({}, { get() { assert.fail('unselected env'); } }));
  await assert.rejects(readProxyPath(options(undefined, f, { rpcEnv: 'PRIVATE' }), Object.create({ PRIVATE: rpc.url })), { code: 'CONFIG_ENV' });
  await assert.rejects(readProxyPath(options(undefined), env), { code: 'USAGE' });
  await assert.rejects(readProxyPath(options(rpc.url, f, { rpcEnv: 'PRIVATE' }), env), { code: 'USAGE' });
  const controller = new AbortController(); controller.abort('PRIVATE');
  await assert.rejects(readProxyPath(options(undefined, f, { rpcEnv: 'PRIVATE' }), env, { signal: controller.signal }), { code: 'CAPTURE_CANCELLED' });
  assert.equal(reads, 1); assert.equal(rpc.calls.length, 48);
});

for (const extra of [['--json'], ['--out', 'PRIVATE'], ['--block', 'latest'], ['--depth', '1'], ['--retries', '0'],
  ['--config', 'PRIVATE'], ['--dir', 'PRIVATE'], ['--rpc-env', 'PRIVATE'], ['--block-hash', f.block.hash],
  ['--max-visits', '1'], ['--resolve-beacon'], ['--implementation-code'], ['--call', 'PRIVATE'], ['--address']]) {
  test(`closed CLI rejects ${extra[0]} before network`, async t => {
    const rpc = await server(t); failure(await cli(args(rpc.url, '1', extra)), 'USAGE'); assert.equal(rpc.calls.length, 0);
  });
}

test('CLI visit limit emits checked incomplete JSON with exit 1, terminal emits exit 0', async t => {
  const rpc = await server(t), limited = await cli(args(rpc.url, '1'));
  assert.equal(limited.code, 1); assert.equal(limited.stderr, '');
  const d = JSON.parse(limited.stdout); assert.equal(d.status, 'limited'); assert.equal(d.stop.reason, 'visit-limit');
  assert.equal(d.nodes.length, 1); assert.equal(d.edges[0].targetNode, null); assert.equal(d.completeness, 'unverified');
  const completed = await cli(args(rpc.url)); assert.equal(completed.code, 0); assert.equal(completed.stderr, '');
});

test('request, aggregate body/code and serialized output caps accept boundary and refuse one extra', () => {
  for (let visits = 1; visits <= 16; visits++) {
    assert.equal(visitLimit(String(visits)), visits);
    const b = pathBudget(visits);
    for (let i = 0; i < 7 + 5 * visits; i++) b.beforeRequest();
    assert.throws(() => b.beforeRequest(), { code: 'PATH_REQUESTS' });
    for (let i = 0; i < visits; i++) b.receiveCode(128 * 1024);
    assert.equal(b.snapshot().codeBytes, visits * 128 * 1024);
    assert.throws(() => b.receiveCode(1), { code: 'PATH_CODE' });
  }
  const b = pathBudget(1); b.receiveBytes(8 * 1024 * 1024);
  assert.throws(() => b.receiveBytes(1), { code: 'PATH_BYTES' });
  assert.throws(() => pathBudget(1).receiveCode(128 * 1024 + 1), { code: 'PATH_CODE' });
  const overhead = Buffer.byteLength(proxyPathJson({ padding: '' }));
  const exact = { padding: 'x'.repeat(PATH_LIMITS.reportBytes - overhead) };
  assert.equal(Buffer.byteLength(proxyPathJson(exact)), 128 * 1024);
  assert.throws(() => proxyPathJson({ padding: exact.padding + 'x' }), { code: 'PATH_REPORT' });
});

for (const excess of [0, 1]) test(`live aggregate response bytes: 8 MiB + ${excess}`, async t => {
  let total = 0, count = 0;
  const rpc = await fakeRpc(t, (r, res) => {
    count++;
    const raw = JSON.stringify({ jsonrpc: '2.0', id: r.id, result: answer(r) });
    const size = count <= 7 ? 1024 * 1024 : count === 24 ? 8 * 1024 * 1024 - total + excess : raw.length;
    assert.ok(size >= raw.length && size <= 1024 * 1024);
    total += size; res.end(raw + ' '.repeat(size - raw.length));
  });
  if (excess) await assert.rejects(readProxyPath(options(rpc.url)), { code: 'PATH_BYTES' });
  else assert.equal((await readProxyPath(options(rpc.url))).report.verification.responseBytes, 8 * 1024 * 1024);
  assert.equal(count, 24);
});

test('16 maximum code blobs remain bounded fingerprints; one oversized intermediate blob fails', async t => {
  const value = linear(16); for (const n of value.nodes) n.code = '0x' + '00'.repeat(128 * 1024);
  const rpc = await server(t, value), result = await readProxyPath(options(rpc.url, value));
  assert.equal(result.report.verification.codeBytes, 2 * 1024 * 1024);
  assert.ok(Buffer.byteLength(result.stdout) < 128 * 1024);
  assert.ok(result.report.nodes.every(n => n.code.bytes === 128 * 1024 && n.code.matchedRuntime === null));
  value.nodes[1].code += '00'; const oversized = await server(t, value);
  await assert.rejects(readProxyPath(options(oversized.url, value)), { code: 'RPC_DATA' }); assert.equal(oversized.calls.length, 9);
});

for (const at of [9, 17]) for (const kind of ['declared-size', 'stream-size', 'headers', 'timeout', 'disconnect', 'http', 'redirect', 'encoding',
  'duplicate-key', 'invalid-utf8', 'bom', 'nesting', 'invalid-json', 'wrong-id', 'two-results', 'array', 'version']) {
  test(`transport ${kind} at ${at}: drain and no partial stdout`, async t => {
    let count = 0, closed;
    const close = new Promise(resolve => { closed = resolve; });
    const rpc = await fakeRpc(t, (r, res) => {
      if (++count !== at) return { result: answer(r) };
      res.once('close', closed);
      const max = at === 17 ? 4096 : 1024 * 1024;
      if (kind === 'timeout') return;
      if (kind === 'disconnect') { res.destroy(); return; }
      if (kind === 'http' || kind === 'redirect') { res.writeHead(kind === 'http' ? 503 : 302, { Location: '/PRIVATE' }); res.end('PRIVATE'); return; }
      if (kind === 'declared-size') { res.writeHead(200, { 'content-length': max + 1 }); res.end(); return; }
      if (kind === 'stream-size') { res.write(' '.repeat(max)); res.end(' '); return; }
      if (kind === 'headers') { res.setHeader('X-Private', 'PRIVATE'.repeat(3000)); res.end('{}'); return; }
      if (kind === 'encoding') { res.setHeader('content-encoding', 'gzip'); res.end('PRIVATE'); return; }
      if (kind === 'duplicate-key') { res.end(`{"jsonrpc":"2.0","id":${r.id},"result":null,"resu\\u006ct":"0x"}`); return; }
      if (kind === 'invalid-utf8') { res.end(Buffer.from([0xff])); return; }
      const envelope = { jsonrpc: '2.0', id: r.id, result: answer(r) };
      if (kind === 'bom') { res.end('\uFEFF' + JSON.stringify(envelope)); return; }
      if (kind === 'nesting') { res.end('{"a":'.repeat(7) + '0' + '}'.repeat(7)); return; }
      if (kind === 'invalid-json') { res.end('PRIVATE{'); return; }
      if (kind === 'wrong-id') envelope.id++;
      if (kind === 'two-results') envelope.error = { code: -32000, message: 'PRIVATE' };
      if (kind === 'version') envelope.jsonrpc = '1.0';
      res.end(JSON.stringify(kind === 'array' ? [envelope] : envelope));
    });
    const code = kind.includes('size') ? (at === 17 ? 'BEACON_SIZE' : 'RPC_SIZE')
      : ['headers', 'disconnect'].includes(kind) ? 'RPC_NETWORK' : kind === 'timeout' ? 'RPC_TIMEOUT'
      : ['http', 'redirect'].includes(kind) ? 'RPC_HTTP' : kind === 'encoding' ? 'RPC_ENCODING' : 'RPC_ENVELOPE';
    failure(await cli(args(rpc.url, '16', ['--timeout-ms', '100'])), code);
    await close; assert.equal(count, at);
  });
}

test('exact ordinary and beacon HTTP body limits accept valid padded JSON', async t => {
  const rpc = await fakeRpc(t, (r, res) => {
    const raw = JSON.stringify({ jsonrpc: '2.0', id: r.id, result: answer(r) });
    if (r.id === 9 || r.id === 17) {
      const limit = r.id === 17 ? 4096 : 1024 * 1024;
      res.end(raw + ' '.repeat(limit - raw.length)); return;
    }
    return { result: answer(r) };
  });
  assert.equal((await readProxyPath(options(rpc.url))).exitCode, 0);
});

for (const at of [1, 8, 9, 17, 24]) test(`monotonic deadline exhausted at request ${at}: no next read or success`, async t => {
  let now = 0, count = 0;
  const rpc = await fakeRpc(t, r => { if (++count === at) now = 100; return { result: answer(r) }; });
  await assert.rejects(readProxyPath(options(rpc.url, f, { deadlineMs: '100' }), {}, { now: () => now }), { code: 'CAPTURE_DEADLINE' });
  assert.equal(count, at);
});

test('deadline expires after report construction and serialization, before return', async t => {
  let now = 0, finalChain = false;
  const rpc = await fakeRpc(t, r => { if (r.id === 24) finalChain = true; return { result: answer(r) }; });
  // The 24th response invokes policy.read's post-read check, then the guard's
  // final check after serialization. No production test hook needed.
  let checks = 0;
  await assert.rejects(readProxyPath(options(rpc.url, f, { deadlineMs: '100' }), {}, {
    now: () => { if (finalChain && ++checks === 2) now = 100; return now; }
  }), { code: 'CAPTURE_DEADLINE' });
  assert.equal(rpc.calls.length, 24);
});

test('deadline timer aborts a stalled intermediate read and closes transport', async t => {
  let closed, count = 0;
  const close = new Promise(resolve => { closed = resolve; });
  const rpc = await fakeRpc(t, (r, res) => {
    if (++count === 9) { res.once('close', closed); res.write('{"jsonrpc":'); return; }
    return { result: answer(r) };
  });
  failure(await cli(args(rpc.url, '16', ['--deadline-ms', '1000'])), 'CAPTURE_DEADLINE');
  await close; assert.equal(count, 9);
});

for (const signal of ['SIGINT', 'SIGTERM']) for (const at of [1, 9, 17, 24]) {
  test(`${signal} at request ${at} drains without partial report`, { timeout: 10000 }, async t => {
    let ready, closed, count = 0;
    const requested = new Promise(resolve => { ready = resolve; }), close = new Promise(resolve => { closed = resolve; });
    const rpc = await fakeRpc(t, (r, res) => {
      if (++count === at) { res.once('close', closed); if (at !== 1) res.write('{"jsonrpc":'); ready(); return; }
      return { result: answer(r) };
    });
    const child = watchChild(t, args(rpc.url)); await requested;
    child.p.kill(signal); const result = await child.result; await close;
    assert.equal(result.code, signal === 'SIGINT' ? 130 : 143); assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Error \[CAPTURE_CANCELLED\]: [^\n]+\n$/); assert.equal(count, at);
  });
}

test('first signal wins after all RPCs but before complete stdout submission', { timeout: 10000 }, async t => {
  const dir = await temporaryDirectory(t), rpc = await server(t);
  const preload = await watchPreload(dir, 'none', 1, `
let pathTurns=0;
timers.setImmediate=async(...a)=>{if(++pathTurns===2){process.send({point:'path-report'});await new Promise(r=>process.once('message',r));}return immediate(...a);};
`);
  const child = watchChild(t, args(rpc.url), { NODE_OPTIONS: `--import=${preload}` });
  await child.message(m => m.point === 'path-report'); child.p.kill('SIGTERM'); await child.message(m => m.signal === 'SIGTERM');
  child.p.kill('SIGINT'); await child.message(m => m.signal === 'SIGINT'); child.p.send('resume');
  const result = await child.result;
  assert.equal(result.code, 143); assert.equal(result.stdout, ''); assert.equal(rpc.calls.length, 24);
});

test('no file discovery/writes, implicit RPC env or overlapping/open transport at stdout', async t => {
  const dir = await temporaryDirectory(t), rpc = await server(t), preload = join(dir, 'forbid.mjs');
  await fs.writeFile(join(dir, '.env'), 'PRIVATE');
  await fs.writeFile(preload, `
import fs from 'node:fs/promises'; import http from 'node:http'; import {syncBuiltinESMExports} from 'node:module';
for(const key of ['open','writeFile','appendFile','mkdir','unlink','rm','rmdir','rename','link','symlink','chmod','truncate','readdir']) fs[key]=async()=>{throw Error('PRIVATE forbidden file operation');};
const env=process.env;process.env=new Proxy(env,{get(t,k){if(k==='CONTRACT_WATCH_RPC_URL')throw Error('PRIVATE implicit env');return t[k];}});
const request=http.request;let active=0,peak=0,closed=0;
http.request=function(...a){active++;peak=Math.max(peak,active);if(active>1)throw Error('PRIVATE overlap');const r=request.apply(this,a);r.once('close',()=>{active--;closed++;});return r;};
const write=process.stdout.write.bind(process.stdout);process.stdout.write=(s,...a)=>{if(active!==0||peak!==1||closed!==24)throw Error('PRIVATE transport not drained');return write(s,...a);};
syncBuiltinESMExports();
`);
  const before = await fs.readFile(join(dir, '.env')), result = await cli(args(rpc.url), { NODE_OPTIONS: `--import=${preload}`, CONTRACT_WATCH_RPC_URL: 'PRIVATE' });
  assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, '');
  assert.deepEqual(await fs.readFile(join(dir, '.env')), before);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['.env', 'forbid.mjs']);
});

test('existing offline minimal/inspect/diff outputs are byte identical across a live walk', async t => {
  const commands = [['minimal-proxy', 'test/fixtures/minimal-proxy/snapshot-v1.json'],
    ['inspect', 'examples/before.json'], ['diff', '--json', 'examples/before.json', 'examples/after.json']];
  const before = await Promise.all(commands.map(command => cli(command)));
  const rpc = await server(t); assert.equal((await cli(args(rpc.url))).code, 0);
  const after = await Promise.all(commands.map(command => cli(command)));
  assert.deepEqual(after, before);
});

for (const kind of ['implementation-slot', 'minimal-runtime', 'beacon-slot']) for (const [count, repeated] of [[1, 0], [2, 0], [3, 1]]) {
  test(`${kind}: ${count} nodes then repeat index ${repeated}, checked before limit admission`, async t => {
    const value = linear(count, kind), last = value.nodes.at(-1), next = value.nodes[repeated].address;
    if (kind === 'implementation-slot') last.slots.implementation = word(next);
    if (kind === 'minimal-runtime') last.code = minimal(next);
    if (kind === 'beacon-slot') value.beacons.at(-1).result = word(next);
    const rpc = await server(t, value), { report: d } = await readProxyPath(options(rpc.url, value, { maxVisits: String(count) }));
    assert.equal(d.stop.reason, count === 1 ? 'self-target' : 'cycle'); assert.equal(d.stop.repeatedNode, repeated);
    assert.equal(d.edges.at(-1).targetNode, repeated); assert.equal(d.nodes.length, count);
    assert.equal(rpc.calls.filter(r => r.method === 'eth_getCode').length, count);
  });
}

test('explicit minimum/maximum timeout and deadline options retain fixed beacon ceiling', async t => {
  for (const [timeoutMs, deadlineMs] of [['100', '600000'], ['60000', '600000']]) {
    const rpc = await server(t), { report: d } = await readProxyPath(options(rpc.url, f, { timeoutMs, deadlineMs }));
    assert.equal(d.limits.timeoutMs, Number(timeoutMs)); assert.equal(d.limits.deadlineMs, Number(deadlineMs));
    assert.equal(d.limits.beaconTimeoutMs, Math.min(Number(timeoutMs), 5000));
  }
});
