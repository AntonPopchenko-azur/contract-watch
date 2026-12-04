import { providerOptions, providerBudget, runProviderProfile, PROVIDER_LIMITS } from './provider-check.js';
import { configuredEndpoint } from './config.js';
import { rpcUrl } from './validate.js';
import { createCapturePolicy } from './capture-policy.js';
import { checkCancellation } from './cancellation.js';
import { fail } from './errors.js';

export const COMPARISON_LIMITS = Object.freeze({ requests: 22, responseBytes: 8 * 1024 * 1024,
  reportBytes: 64 * 1024, codeBytes: 2 * PROVIDER_LIMITS.codeBytes });
const IDS = ['first', 'second'];
const FIELDS = ['code', 'implementation', 'admin', 'beacon'];

export function comparisonBudget() {
  let requests = 0, responseBytes = 0;
  return {
    beforeRequest() { if (requests >= COMPARISON_LIMITS.requests) fail('COMPARE_REQUESTS'); requests++; },
    receiveBytes(count) { responseBytes += count; if (responseBytes > COMPARISON_LIMITS.responseBytes) fail('COMPARE_BYTES'); },
    snapshot: () => ({ requests, responseBytes })
  };
}

export function providerCompareJson(report) {
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (Buffer.byteLength(text) > COMPARISON_LIMITS.reportBytes) fail('COMPARE_REPORT');
  return text;
}

function options(input) {
  if (!input || Object.keys(input).some(key => !['address', 'chainId', 'genesisHash', 'blockHash',
    'rpcFirst', 'rpcFirstEnv', 'rpcSecond', 'rpcSecondEnv', 'timeoutMs', 'deadlineMs'].includes(key))) fail('USAGE');
  // Validate both explicit definitions before resolving either environment value.
  const definitions = ['First', 'Second'].map(suffix => ({ address: input.address, chainId: input.chainId,
    genesisHash: input.genesisHash, blockHash: input.blockHash, timeoutMs: input.timeoutMs, deadlineMs: input.deadlineMs,
    rpc: input[`rpc${suffix}`], rpcEnv: input[`rpc${suffix}Env`] }));
  const configs = definitions.map(providerOptions);
  return { config: configs[0], definitions };
}

function compare(observed) {
  const sources = observed.map(({ report }, i) => ({ id: IDS[i], status: report.status, identity: report.identity,
    probes: report.probes, verification: report.verification }));
  const contradictions = [];
  // Retain independently validated headers even if a later source check failed.
  // Agreement of selected hashes alone cannot erase contradictory metadata.
  for (const [subject, id] of [['genesis', 'genesis-before'], ['selected-block', 'block-by-hash']]) {
    const pair = sources.map(s => s.probes.find(p => p.id === id));
    if (!pair.every(p => p.status === 'passed')) continue;
    const fields = ['number', 'hash', 'parentHash', 'timestamp'].filter(key => pair[0].result[key] !== pair[1].result[key]);
    if (fields.length) contradictions.push({ subject, fields, first: pair[0].result, second: pair[1].result });
  }
  const binding = contradictions.length ? 'contradictory'
    : sources.every(s => s.identity === 'verified') ? 'verified' : 'unavailable';
  const fields = Object.fromEntries(FIELDS.map(field => {
    const id = field === 'code' ? 'code' : `storage-${field}`;
    const pair = sources.map(s => s.probes.find(p => p.id === id));
    const observations = pair.map((p, i) => ({ sourceId: IDS[i], probeId: p.id,
      availability: p.status === 'not-tested' ? 'not-tested'
        : p.status === 'passed' && p.binding === 'verified' ? 'available' : 'unavailable',
      binding: p.binding, result: p.result }));
    let status, reason = null;
    if (pair.every(p => p.status === 'not-tested')) { status = 'not-tested'; reason = 'both-not-tested'; }
    else if (binding !== 'verified') { status = 'unavailable'; reason = binding === 'contradictory' ? 'header-contradiction' : 'source-binding-unavailable'; }
    else if (!observations.every(o => o.availability === 'available')) { status = 'unavailable'; reason = 'observation-unavailable'; }
    else {
      // Equality is exact normalized bytes, never just a digest or interpreted address.
      const values = field === 'code' ? observed.map(o => o.observedCode) : pair.map(p => p.result.raw);
      status = values[0] === values[1] ? 'agreement' : 'disagreement';
    }
    return [field, { status, reason, observations }];
  }));
  const statuses = Object.values(fields).map(f => f.status);
  const status = statuses.some(s => s === 'unavailable' || s === 'not-tested') ? 'incomplete'
    : statuses.includes('disagreement') ? 'disagreement' : 'agreement';
  return { sources, binding, contradictions, fields, status };
}

export async function compareProviders(input, environment = process.env, runtime = {}) {
  const { config, definitions } = options(input);
  checkCancellation(runtime.signal); runtime.check?.();
  const policy = createCapturePolicy({ retries: 0, deadlineMs: config.deadlineMs }, runtime), total = comparisonBudget();
  return policy.guard(async () => {
    const startedAt = new Date().toISOString();
    const endpoints = definitions.map(d => { policy.check(); return rpcUrl(d.rpc ?? configuredEndpoint(d.rpcEnv, environment)).href; });
    const observed = [];
    for (const endpoint of endpoints) {
      policy.check();
      const local = providerBudget();
      const budget = {
        beforeRequest() { total.beforeRequest(); local.beforeRequest(); },
        receiveBytes(count) { total.receiveBytes(count); local.receiveBytes(count); },
        snapshot: local.snapshot
      };
      observed.push(await runProviderProfile(config, endpoint, policy, budget, runtime));
    }
    policy.check();
    const result = compare(observed);
    const report = { kind: 'contract-watch-provider-compare', schemaVersion: 1, profile: 'pinned-state-v1', source: 'rpc',
      address: config.target, chainId: config.expected, expectedGenesisHash: config.genesis, blockHash: config.hash,
      selector: { blockHash: config.hash, requireCanonical: true },
      endpointEquality: endpoints[0] === endpoints[1] ? 'identical' : 'different', ...result,
      verification: { startedAt, completedAt: new Date().toISOString(), ...total.snapshot() },
      limits: { ...COMPARISON_LIMITS, perProvider: { requests: PROVIDER_LIMITS.requests, responseBytes: PROVIDER_LIMITS.responseBytes,
        codeBytes: PROVIDER_LIMITS.codeBytes }, rpcResponseBytes: 1024 * 1024, headerBytes: PROVIDER_LIMITS.headerBytes,
        concurrency: 1, retries: 0, timeoutMs: config.timeoutMs, deadlineMs: config.deadlineMs, deadlineScope: 'whole-invocation' },
      notTested: observed[0].report.notTested,
      caveats: [
        'First and second identify invocation order only; neither source is selected as truth, ranked or preferred.',
        'Reads are sequential and non-simultaneous. Verified binding means only that checked provider-relative chain/genesis/header observations agreed in this invocation.',
        'Equal hashes do not override contradictory checked header metadata. Failed, skipped, unverified or invalidated observations never establish agreement.',
        'Code comparison uses exact normalized bytes; code output contains length and SHA-256 fingerprints only. Slot comparison uses the complete raw words, including noncanonical padding.',
        'Identical or different URL strings do not establish provider independence. Agreement is not a quorum, authentication or proof of honest selector enforcement, ancestry, finality, upgrades or safety.',
        'No retries, fallback, logs, beacon calls, traversal, files, cache, configuration discovery, transactions or background work occur.'
      ] };
    return { report, stdout: providerCompareJson(report), exitCode: result.status === 'incomplete' ? 1 : result.status === 'disagreement' ? 2 : 0 };
  });
}
