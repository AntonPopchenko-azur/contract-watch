import { address, chainId, blockHash, quantity, data, rpcUrl, timeout, deadline } from './validate.js';
import { configuredEndpoint } from './config.js';
import { createRpc, MAX_RESPONSE_BYTES } from './rpc.js';
import { createCapturePolicy } from './capture-policy.js';
import { checkCancellation } from './cancellation.js';
import { SLOTS, ZERO_WORD } from './snapshot.js';
import { codeDetails } from './report.js';
import { decodeBeaconResult, BEACON_SELECTOR, BEACON_GAS, MAX_BEACON_RESPONSE_BYTES, MAX_BEACON_TIMEOUT_MS } from './beacon.js';
import { PATH_LIMITS, ZERO_ADDRESS, visitLimit, pathSelection, pathBudget } from './proxy-path-policy.js';
import { fail } from './errors.js';

function options(input) {
  if (!input || Object.keys(input).some(key => !['address', 'chainId', 'genesisHash', 'blockHash',
    'maxVisits', 'rpc', 'rpcEnv', 'timeoutMs', 'deadlineMs'].includes(key))) fail('USAGE');
  if ((input.rpc === undefined) === (input.rpcEnv === undefined)) fail('USAGE');
  const target = address(input.address), expected = chainId(input.chainId);
  const hash = blockHash(input.blockHash), genesis = blockHash(input.genesisHash);
  if (hash === ZERO_WORD || genesis === ZERO_WORD) fail('BLOCK_HASH');
  const visits = visitLimit(input.maxVisits);
  if (input.rpcEnv !== undefined && (typeof input.rpcEnv !== 'string' || !/^[A-Z_][A-Z0-9_]{0,63}$/.test(input.rpcEnv))) fail('USAGE');
  if (input.rpc !== undefined) rpcUrl(input.rpc);
  const ms = input.timeoutMs ?? '10000';
  if (typeof ms !== 'string' || !/^[1-9][0-9]{2,4}$/.test(ms)) fail('TIMEOUT_OPTION');
  return { target, expected, hash, genesis, visits, timeoutMs: timeout(ms), deadlineMs: deadline(input.deadlineMs ?? '30000') };
}

function header(value) {
  if (value === null) fail('BLOCK_UNAVAILABLE');
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('RPC_DATA');
  const found = { number: quantity(value.number), hash: data(value.hash, 32),
    parentHash: data(value.parentHash, 32), timestamp: quantity(value.timestamp) };
  if (found.hash === ZERO_WORD || (found.number === '0x0') !== (found.parentHash === ZERO_WORD)) fail('RPC_DATA');
  return found;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function proxyPathJson(document) {
  const text = `${JSON.stringify(document, null, 2)}\n`;
  if (Buffer.byteLength(text) > PATH_LIMITS.reportBytes) fail('PATH_REPORT');
  return text;
}

export async function readProxyPath(input, environment = process.env, runtime = {}) {
  const config = options(input);
  checkCancellation(runtime.signal); runtime.check?.();
  const policy = createCapturePolicy({ retries: 0, deadlineMs: config.deadlineMs }, runtime);
  const budget = pathBudget(config.visits);
  return policy.guard(async () => {
    const endpoint = input.rpc ?? configuredEndpoint(input.rpcEnv, environment);
    const rpc = createRpc(endpoint, config.timeoutMs, policy, { strictJson: true, budget });
    const startedAt = new Date().toISOString();
    const chain = async () => {
      const actual = BigInt(quantity(await rpc('eth_chainId'))).toString();
      if (actual !== config.expected) fail('CHAIN_MISMATCH');
      return actual;
    };
    const byNumber = async number => {
      const found = header(await rpc('eth_getBlockByNumber', [number, false]));
      if (found.number !== number) fail('RPC_DATA');
      return found;
    };
    const initialChain = await chain(), initialGenesis = await byNumber('0x0');
    if (initialGenesis.hash !== config.genesis) fail('PATH_GENESIS');
    const block = header(await rpc('eth_getBlockByHash', [config.hash, false]));
    if (block.hash !== config.hash) fail('RPC_DATA');
    if ((block.number === '0x0') !== (block.hash === config.genesis) ||
        (block.number === '0x1') !== (block.parentHash === config.genesis) ||
        (block.number === '0x0' && !same(block, initialGenesis))) fail('PATH_BLOCK');
    const initialBlock = await byNumber(block.number);
    if (!same(initialBlock, block)) fail('BLOCK_NOT_CANONICAL');
    const selector = { blockHash: block.hash, requireCanonical: true };
    const nodes = [], edges = [], visited = new Map();
    let current = config.target, stop;
    for (;;) {
      policy.check();
      // Admission precedes every new address's network reads, including root.
      if (visited.has(current) || nodes.length >= config.visits) fail('INTERNAL');
      const index = nodes.length;
      visited.set(current, index);
      const code = data(await rpc('eth_getCode', [current, selector]));
      const fingerprint = codeDetails(code);
      budget.receiveCode(fingerprint.bytes);
      const rawSlots = {};
      for (const [name, position] of Object.entries(SLOTS)) {
        rawSlots[name] = data(await rpc('eth_getStorageAt', [current, position, selector]), 32);
      }
      const selection = pathSelection(code, current, rawSlots);
      const node = { index, address: current,
        context: { codeAddress: current, storageAddress: current, selector },
        code: { ...fingerprint, minimalPattern: selection.minimal.status,
          matchedRuntime: selection.minimal.status === 'matched' ? code : null },
        slots: selection.slots, sources: selection.sources, beaconCall: null };
      nodes.push(node);
      if (selection.reason) { stop = { reason: selection.reason, node: index, nextAddress: null, repeatedNode: null }; break; }
      const source = selection.sources[0];
      let next = source.address;
      if (source.kind === 'beacon-slot') {
        const decoded = decodeBeaconResult(await rpc.beaconImplementation(current, source.beacon, block.hash));
        node.beaconCall = { method: 'eth_call', from: current, to: source.beacon,
          input: BEACON_SELECTOR, gas: BEACON_GAS, value: '0x0', selector,
          raw: decoded.raw, address: decoded.implementation, callerIndependence: 'unverified' };
        next = decoded.implementation;
      }
      const repeatedNode = visited.get(next) ?? null;
      const reason = next === ZERO_ADDRESS ? 'zero-target' : next === current ? 'self-target'
        : repeatedNode !== null ? 'cycle' : nodes.length === config.visits ? 'visit-limit' : null;
      edges.push({ fromNode: index, fromAddress: current, toAddress: next,
        targetNode: repeatedNode ?? (reason ? null : nodes.length),
        source: source.kind, provenance: { evidenceNode: index, field: source.kind === 'beacon-slot' ? 'beaconCall' : 'sources', sourceIndex: 0 },
        zeroAddress: next === ZERO_ADDRESS, selfReference: next === current,
        disposition: reason ?? 'visited', execution: 'unverified' });
      if (reason) { stop = { reason, node: index, nextAddress: next, repeatedNode }; break; }
      current = next;
    }
    const finalBlock = await byNumber(block.number);
    if (!same(finalBlock, block)) fail('BLOCK_CHANGED');
    const finalGenesis = await byNumber('0x0');
    if (!same(finalGenesis, initialGenesis)) fail('GENESIS_CHANGED');
    const finalChain = await chain();
    const report = { kind: 'contract-watch-proxy-path', schemaVersion: 1, source: 'rpc',
      root: config.target, chainId: config.expected, genesis: { status: 'observed', hash: initialGenesis.hash },
      block, selector, mode: 'independent-address-observations',
      status: stop.reason === 'visit-limit' ? 'limited' : 'stopped', stop,
      executionPath: 'unverified', completeness: 'unverified', nodes, edges,
      verification: { startedAt, completedAt: new Date().toISOString(), ...budget.snapshot(),
        before: { chainId: initialChain, genesis: initialGenesis, block: initialBlock },
        after: { chainId: finalChain, genesis: finalGenesis, block: finalBlock } },
      limits: { maxVisits: config.visits, maxRequests: 7 + 5 * config.visits,
        responseBytes: PATH_LIMITS.responseBytes, codeBytesPerVisit: PATH_LIMITS.codeBytes,
        aggregateCodeBytes: config.visits * PATH_LIMITS.codeBytes, rpcResponseBytes: MAX_RESPONSE_BYTES,
        headerBytes: PATH_LIMITS.headerBytes, beaconResponseBytes: MAX_BEACON_RESPONSE_BYTES,
        beaconGas: 100000, beaconTimeoutMs: Math.min(config.timeoutMs, MAX_BEACON_TIMEOUT_MS),
        reportBytes: PATH_LIMITS.reportBytes, timeoutMs: config.timeoutMs, deadlineMs: config.deadlineMs },
      caveats: [
        'Each node reads code and storage at its own address. DELEGATECALL retains caller storage; this address walk does not model that execution context or establish an effective implementation.',
        'Only one exact EIP-1167 runtime and conservative EIP-1967 slot/beacon evidence are supported. Even agreeing multiple sources stop selection; no supported target does not mean not a proxy.',
        'Raw words, fingerprints and links are provider observations, not proof of behavior, safety, upgrades, provider honesty, ancestry or finality. SHA-256 fingerprints are not Ethereum code hashes.',
        'Visits include the root and exclude auxiliary beacon calls. Zero, self and previously visited targets are not read again. A visit limit leaves an explicitly unvisited target; no complete chain is claimed.',
        'Beacon results use one fixed simulated call from the current node at the shared hash. Caller independence and actual delegation are unverified. No transactions, files or automatic restart occur.'
      ] };
    // Include bounded serialization in the monotonic guard, before any stdout.
    return { report, stdout: proxyPathJson(report), exitCode: report.status === 'limited' ? 1 : 0 };
  });
}
