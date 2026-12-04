import { address, chainId, blockHash, quantity, data, rpcUrl, timeout, deadline, MAX_CODE_BYTES } from './validate.js';
import { configuredEndpoint } from './config.js';
import { createRpc, MAX_RESPONSE_BYTES } from './rpc.js';
import { createCapturePolicy } from './capture-policy.js';
import { checkCancellation } from './cancellation.js';
import { SLOTS, ZERO_WORD } from './snapshot.js';
import { codeDetails, slotDetails } from './report.js';
import { WatchError, errorDetails, fail } from './errors.js';

export const PROVIDER_LIMITS = Object.freeze({ requests: 11, responseBytes: 4 * 1024 * 1024,
  headerBytes: 16 * 1024, reportBytes: 32 * 1024, codeBytes: MAX_CODE_BYTES });
const CONTINUE = new Set(['DIAG_METHOD_NOT_FOUND', 'DIAG_RESOURCE_NOT_FOUND', 'DIAG_INVALID_PARAMS', 'DIAG_REJECTED']);
const IDENTITY = new Set(['DIAG_IDENTITY', 'CHAIN_MISMATCH', 'BLOCK_NOT_CANONICAL', 'BLOCK_CHANGED', 'GENESIS_CHANGED']);
const OUTCOMES = Object.freeze({
  DIAG_METHOD_NOT_FOUND: 'method-not-found', DIAG_RESOURCE_NOT_FOUND: 'data-unavailable', BLOCK_UNAVAILABLE: 'data-unavailable',
  DIAG_INVALID_PARAMS: 'request-rejected', DIAG_REJECTED: 'request-rejected',
  DIAG_AUTH: 'authentication-failed', DIAG_FORBIDDEN: 'access-denied', DIAG_RATE_LIMIT: 'rate-limited', DIAG_SERVER: 'server-failure',
  RPC_NETWORK: 'transport-failure', RPC_TIMEOUT: 'timeout', RPC_HTTP: 'http-failure',
  RPC_ENVELOPE: 'validation-error', RPC_DATA: 'validation-error', RPC_ENCODING: 'validation-error',
  RPC_SIZE: 'budget-exceeded', DIAG_BYTES: 'budget-exceeded', DIAG_REQUESTS: 'budget-exceeded'
});

export function providerBudget() {
  let requests = 0, responseBytes = 0;
  return {
    beforeRequest() { if (requests >= PROVIDER_LIMITS.requests) fail('DIAG_REQUESTS'); requests++; },
    receiveBytes(count) { responseBytes += count; if (responseBytes > PROVIDER_LIMITS.responseBytes) fail('DIAG_BYTES'); },
    snapshot: () => ({ requests, responseBytes })
  };
}

export function providerOptions(input) {
  if (!input || Object.keys(input).some(key => !['address', 'chainId', 'genesisHash', 'blockHash',
    'rpc', 'rpcEnv', 'timeoutMs', 'deadlineMs'].includes(key))) fail('USAGE');
  if ((input.rpc === undefined) === (input.rpcEnv === undefined)) fail('USAGE');
  const target = address(input.address), expected = chainId(input.chainId);
  const hash = blockHash(input.blockHash), genesis = blockHash(input.genesisHash);
  if (hash === ZERO_WORD || genesis === ZERO_WORD) fail('BLOCK_HASH');
  if (input.rpcEnv !== undefined && (typeof input.rpcEnv !== 'string' || !/^[A-Z_][A-Z0-9_]{0,63}$/.test(input.rpcEnv))) fail('USAGE');
  if (input.rpc !== undefined) rpcUrl(input.rpc);
  const ms = input.timeoutMs ?? '5000', total = input.deadlineMs ?? '30000';
  if (typeof ms !== 'string' || !/^[1-9][0-9]{2,4}$/.test(ms) || Number(ms) > 10000) fail('DIAG_TIMEOUT_OPTION');
  if (typeof total !== 'string' || !/^[1-9][0-9]{2,4}$/.test(total) || Number(total) > 60000) fail('DIAG_DEADLINE_OPTION');
  return { target, expected, hash, genesis, timeoutMs: timeout(ms), deadlineMs: deadline(total) };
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
export function providerCheckJson(report) {
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (Buffer.byteLength(text) > PROVIDER_LIMITS.reportBytes) fail('DIAG_REPORT');
  return text;
}

export async function checkProvider(input, environment = process.env, runtime = {}) {
  const config = providerOptions(input);
  checkCancellation(runtime.signal); runtime.check?.();
  const policy = createCapturePolicy({ retries: 0, deadlineMs: config.deadlineMs }, runtime), budget = providerBudget();
  return policy.guard(async () => {
    const endpoint = input.rpc ?? configuredEndpoint(input.rpcEnv, environment);
    const { report } = await runProviderProfile(config, endpoint, policy, budget, runtime);
    return { report, stdout: providerCheckJson(report), exitCode: report.status === 'passed' ? 0 : 1 };
  });
}

// Internal fixed profile shared by the two explicit commands. Exact code is kept
// only for byte comparison and never added to the provider-check v1 report.
export async function runProviderProfile(config, endpoint, policy, budget, runtime = {}) {
  const rpc = createRpc(endpoint, config.timeoutMs, policy, { diagnosticErrors: true, budget });
  let observedCode = null;
  const startedAt = new Date().toISOString(), selector = { blockHash: config.hash, requireCanonical: true };
  let genesis, block, haltedBy = null, invalidated = false;
  const blockedMethods = new Map();
  const chain = result => {
    const actual = BigInt(quantity(result)).toString();
    if (actual !== config.expected) fail('CHAIN_MISMATCH');
    return { chainId: actual };
  };
  const canonical = (value, code) => { const found = header(value); if (!same(found, block)) fail(code); return found; };
  const plan = [
    { id: 'chain-before', phase: 'before', method: 'eth_chainId', params: () => [], validate: chain },
    { id: 'genesis-before', phase: 'before', method: 'eth_getBlockByNumber', params: () => ['0x0', false], validate: value => {
      const found = header(value);
      if (found.number !== '0x0' || found.hash !== config.genesis) fail('DIAG_IDENTITY');
      genesis = found; return found;
    } },
    { id: 'block-by-hash', phase: 'before', method: 'eth_getBlockByHash', params: () => [config.hash, false], validate: value => {
      const found = header(value);
      if (found.hash !== config.hash || (found.number === '0x0') !== (found.hash === config.genesis) ||
          (found.number === '0x1') !== (found.parentHash === config.genesis) ||
          (found.number === '0x0' && !same(found, genesis))) fail('DIAG_IDENTITY');
      block = found; return found;
    } },
    { id: 'canonical-before', phase: 'before', method: 'eth_getBlockByNumber', params: () => [block.number, false],
      validate: value => canonical(value, 'BLOCK_NOT_CANONICAL') },
    { id: 'code', phase: 'state', method: 'eth_getCode', params: () => [config.target, selector], validate: value => {
      const code = data(value); observedCode = code; return { state: code === '0x' ? 'empty-code' : 'nonempty-code', ...codeDetails(code) };
    } },
    ...Object.entries(SLOTS).map(([name, position]) => ({ id: `storage-${name}`, phase: 'state', method: 'eth_getStorageAt',
      params: () => [config.target, position, selector], validate: value => ({ position, ...slotDetails(data(value, 32)) }) })),
    { id: 'canonical-after', phase: 'after', method: 'eth_getBlockByNumber', params: () => [block.number, false],
      validate: value => canonical(value, 'BLOCK_CHANGED') },
    { id: 'genesis-after', phase: 'after', method: 'eth_getBlockByNumber', params: () => ['0x0', false], validate: value => {
      const found = header(value); if (!same(found, genesis)) fail('GENESIS_CHANGED'); return found;
    } },
    { id: 'chain-after', phase: 'after', method: 'eth_chainId', params: () => [], validate: chain }
  ];
  const probes = [];
  for (const step of plan) {
    policy.check();
    const blockedBy = haltedBy ?? (step.phase === 'state' ? blockedMethods.get(step.method) : null) ?? null;
    const probe = { id: step.id, phase: step.phase, method: step.method, status: 'not-tested',
      outcome: blockedBy ? (haltedBy ? 'critical-failure' : 'earlier-method-not-found') : null,
      blockedBy, binding: 'not-applicable', result: null, error: null };
    probes.push(probe);
    if (blockedBy) continue;
    try {
      probe.result = step.validate(await rpc(step.method, step.params()));
      policy.check(); probe.status = 'passed'; probe.outcome = 'validated-response';
    } catch (error) {
      // Never turn cancellation, deadline exhaustion or unexpected bugs into
      // a partial diagnostic report. runLive retains its safe empty stdout.
      checkCancellation(runtime.signal); policy.check();
      if (!(error instanceof WatchError)) throw error;
      const identity = IDENTITY.has(error.code), outcome = identity ? 'identity-error' : OUTCOMES[error.code];
      if (!outcome) throw error;
      probe.result = null; probe.status = 'failed'; probe.outcome = outcome; probe.error = errorDetails(error);
      if (identity) invalidated = true;
      if (step.phase !== 'state' || !CONTINUE.has(error.code)) haltedBy = step.id;
      else if (error.code === 'DIAG_METHOD_NOT_FOUND') blockedMethods.set(step.method, step.id);
    }
  }
  const identity = invalidated ? 'invalidated'
    : probes.filter(p => p.phase !== 'state').every(p => p.status === 'passed') ? 'verified' : 'unverified';
  for (const probe of probes) if (probe.status === 'passed') probe.binding = identity;
  const passed = probes.every(p => p.status === 'passed');
  const report = { kind: 'contract-watch-provider-check', schemaVersion: 1, profile: 'pinned-state-v1', source: 'rpc',
    address: config.target, chainId: config.expected, expectedGenesisHash: config.genesis, blockHash: config.hash, selector,
    status: passed ? 'passed' : 'failed', identity, probes,
    notTested: ['logs', 'beacon-call', 'retries', 'archive-ranges', 'block-tags', 'other-targets', 'other-blocks', 'future-support'],
    verification: { startedAt, completedAt: new Date().toISOString(), ...budget.snapshot(),
      passed: probes.filter(p => p.status === 'passed').length, failed: probes.filter(p => p.status === 'failed').length,
      notTested: probes.filter(p => p.status === 'not-tested').length },
    limits: { ...PROVIDER_LIMITS, rpcResponseBytes: MAX_RESPONSE_BYTES, concurrency: 1, retries: 0,
      timeoutMs: config.timeoutMs, deadlineMs: config.deadlineMs },
    caveats: [
      'A passed probe records one accepted request and a validated response in this invocation, not general method support or authenticated provider behavior.',
      'Success cannot prove honest blockHash or requireCanonical enforcement, archive coverage, availability at another address/block or future support.',
      'Only a well-formed -32601 response is method-not-found for that request. Missing data, parameter rejection, reverts, HTTP errors and timeouts do not prove unsupported EIP-1898.',
      'Earlier passed probes are invalidated by a chain/genesis/block identity contradiction; missing final checks leave their binding unverified. No failure becomes an empty code or zero slot observation.',
      'This base profile does not test logs, beacon calls, retries, tags or archive ranges. It changes no capture behavior, selects no fallback, writes no cache/files and sends no transactions.'
    ] };
  return { report, observedCode };
}
