#!/usr/bin/env node
import { capture, captureWithBeacon, captureWithImplementation, readSnapshot, saveSnapshot } from '../src/snapshot.js';
import { snapshotReport, diffReport, diffDocument } from '../src/report.js';
import { exportSnapshot } from '../src/snapshot-export.js';
import { readRulesDiff, rulesDiffJson, rulesDiffText, rulesDiffExitCode } from '../src/comparison-rules.js';
import { timeout, concurrency, retries, deadline, retryOptions } from '../src/validate.js';
import { fail, publicError } from '../src/errors.js';
import { historyOperation } from '../src/history.js';
import { historyTimeline, timelineReport } from '../src/timeline.js';
import { pruneHistory } from '../src/retention.js';
import { migrateFile } from '../src/migration.js';
import { configuredCapture, MAX_CONFIG_TARGETS } from '../src/config.js';
import { captureMany } from '../src/batch.js';
import { runLive } from '../src/cancellation.js';
import { startCapture, capturePolicy } from '../src/capture-policy.js';
import { runWatch } from '../src/watch.js';
import { revalidateHistory } from '../src/revalidation.js';
import { crossCheckEvents, eventCheckJson } from '../src/event-check.js';
import { readEventRange, eventRangeJson } from '../src/event-range.js';
import { correlateHistory, correlationJson } from '../src/correlation.js';
import { analyzeMinimalProxy, minimalProxyJson } from '../src/minimal-proxy.js';
import { readProxyPath } from '../src/proxy-path.js';
import { compareProviders } from '../src/provider-compare.js';
import { checkProvider } from '../src/provider-check.js';

const HELP = `Contract Watch 0.1.0 — read-only EIP-1967 snapshots (Node.js 22+)

Usage:
  contract-watch snapshot --address ADDRESS --chain-id ID --out FILE [options]
  contract-watch snapshot --config FILE --target NAME --out FILE [options]
  contract-watch snapshot-many --config FILE --target NAME [--target NAME ...] --out-dir NEW [options]
  contract-watch watch --address ADDRESS --chain-id ID --out-dir NEW --interval-ms MS [--count N] [--duration-ms MS] [options]
  contract-watch watch --config FILE --target NAME --out-dir NEW --interval-ms MS [--count N] [--duration-ms MS] [options]
  contract-watch history init SOURCE.json --dir NEW
  contract-watch history add SOURCE.json --dir TARGET_DIR
  contract-watch history verify --dir TARGET_DIR
  contract-watch history recover SOURCE.json --dir TARGET_DIR
  contract-watch history timeline --dir TARGET_DIR [--json]
  contract-watch history prune --dir TARGET_DIR --keep-last N
  contract-watch history prune --dir TARGET_DIR --keep-last N --apply PLAN_ID --out-dir NEW
  contract-watch history revalidate --dir TARGET_DIR --anchor HASH --max-blocks N (--rpc URL | --rpc-env ENV) [--timeout-ms MS] [--deadline-ms MS]
  contract-watch history correlate --dir TARGET_DIR --events RANGE_REPORT.json
  contract-watch events --address ADDRESS --chain-id ID --genesis-hash HASH --block-hash HASH (--rpc URL | --rpc-env ENV) [--timeout-ms MS] [--deadline-ms MS]
  contract-watch events-range --address ADDRESS --chain-id ID --genesis-hash HASH --from-block N --to-block N --to-hash HASH (--rpc URL | --rpc-env ENV) [--max-pages N] [--timeout-ms MS] [--deadline-ms MS]
  contract-watch export FILE --format markdown|html
  contract-watch inspect FILE
  contract-watch minimal-proxy FILE
  contract-watch proxy-path --address ADDRESS --chain-id ID --genesis-hash HASH --block-hash HASH --max-visits N (--rpc URL | --rpc-env ENV) [--timeout-ms MS] [--deadline-ms MS]
  contract-watch provider-compare --address ADDRESS --chain-id ID --genesis-hash HASH --block-hash HASH (--rpc-first URL | --rpc-first-env ENV) (--rpc-second URL | --rpc-second-env ENV) [--timeout-ms MS] [--deadline-ms MS]
  contract-watch provider-check --address ADDRESS --chain-id ID --genesis-hash HASH --block-hash HASH (--rpc URL | --rpc-env ENV) [--timeout-ms MS] [--deadline-ms MS]
  contract-watch diff [--json] [--exit-code] [--rules FILE] BEFORE.json AFTER.json
  contract-watch migrate SOURCE.json --to-version 3 --out NEW.json
  contract-watch migrate SOURCE.json --to-version 4 --out NEW.json

Offline history commands:
  init               Create a new private target directory; bind identity from SOURCE
  add                Copy one validated snapshot and append an immutable index entry
  verify             Validate all indexed/pending snapshots; no writes or network
  recover            Confirm only SOURCE's pending snapshot, or interrupted empty init
  timeline           Read committed observations in index order; text or --json v1/v2
  prune              JSON dry-run: keep first baseline plus last N index entries (0-128)
  prune --apply ID    Require the exact preview plan ID; copy to explicit --out-dir NEW
History keeps source bytes/timestamps; identical observations are idempotent.
One target/chain/source/snapshot-version/genesis identity per directory.
128 indexed observations, 512 directory entries; index files at most 4 KiB each.
Snapshot publishes before its index entry; only indexed observations are committed.
Concurrent writers never overwrite; on conflict verify and retry explicitly.
Timeline compares adjacent endpoints only; decreasing-height pairs are unavailable.
V4 comparisons require observed genesis; pending/stages are counted but excluded.
Retention never deletes the source or reclaims disk space; pending/stages stay there.
Copies use history v2 with explicit original ordinals; timeline emits v2 for these copies.
Changed source state invalidates the plan. No overwrite, automatic import or watch.
See docs/HISTORY.md for partial-copy recovery and compatibility limits.

Live history revalidation (explicit opt-in, read-only JSON report):
  revalidate         Check up to 1-128 parent-linked headers from explicit anchor
Requires RPC snapshot v4 history with observed genesis and one explicit endpoint.
Only covered, consistent observations enter rebuilt comparisons; others stay in
the report as displaced or unknown. No history writes, retries or implicit RPC.
Timeout defaults to 10000 ms; RPC deadline to 30000 ms (100-600000).
See docs/REVALIDATION.md for source-relative evidence and coverage limits.

Event cross-check (explicit live read, separate JSON v1 stdout):
  events             Compare the last returned Upgraded/AdminChanged/BeaconUpgraded
                     per slot with hash-pinned end-of-block raw storage
One block, at most 256 logs/4096 transactions, exactly 11 successful RPC requests.
Explicit expected chain/genesis/block and endpoint; no default RPC or latest.
No pagination, retry, saved files, or beacon implementation inference.
Timeout 100-60000 ms (default 10000); deadline 100-600000 (default 30000).
Agreement/disagreement/unavailable are per slot; absent events prove no absence
of changes. See docs/EVENTS.md for evidence, validation and delivery limits.

Event range (separate JSON v1, no state/history correlation):
  events-range       Bind 1-32 blocks to explicit upper hash; split only on -32005
Max 63 log attempts (lower with --max-pages), 258 total RPC requests, 16 MiB bodies.
Complete coverage exits 0; incomplete journal exits 1 and contains no partial logs.
SIGINT/SIGTERM retain empty stdout and 130/143. No files or resume checkpoint.
See docs/EVENT-RANGES.md; existing single-block events never falls back to ranges.

Offline event correlation (separate JSON v1):
  history correlate  Validate an explicit saved range report and RPC v4 history
Nearest matching-header snapshots: before height < event, after height >= event.
All ties retained; value comparisons are candidate-only, never proof of causation.
No RPC/env lookup or writes. See docs/CORRELATION.md for identity and source limits.

Minimal proxy evidence (separate offline JSON v1):
  minimal-proxy FILE  Match saved target code to the exact 45-byte EIP-1167 runtime
Empty code, matched and no-supported-match are distinct; unknown variants stay unknown.
Extract bytes 10-29 without target fetch or traversal. See docs/MINIMAL-PROXY.md.

Proxy path (separate live JSON v1):
  Explicit root, chain/genesis, block hash, endpoint and --max-visits 1-16 required.
Independent code/storage address observations, not a DELEGATECALL execution path.
One hash throughout; no retries/fallback. Ambiguity, zero/self/cycles stop the walk.
Visit-limit reports are incomplete and exit 1; other checked stops exit 0.
Read failures: empty stdout, safe stderr, exit 1. See docs/PROXY-PATH.md.

Provider check (separate live JSON v1, pinned-state-v1):
  At most 11 sequential reads for one explicit target, chain/genesis and block hash.
Checks headers/identity, hash-pinned code and three slots. No logs/beacon/archive claim.
Passed means this invocation only; failures never enable fallback or change capture.
JSON exits 0 only if all probes pass, otherwise 1; signals/deadline have empty stdout.
Defaults: 5000 ms attempt, 30000 ms deadline. See docs/PROVIDER-CHECK.md.

Snapshot options:
  --rpc URL           Explicit HTTP(S) endpoint (or CONTRACT_WATCH_RPC_URL)
  --config FILE       Explicit local JSON target configuration, at most 16 KiB
  --target NAME       Select exactly one named target; requires --config
                      No --address/--chain-id/--rpc overrides; selected rpcEnv only
  --block BLOCK       latest (default), safe, finalized, decimal or hex number
  --block-hash HASH   Exact 32-byte block hash
  --depth N           N blocks behind the initial latest head (0 means that head)
                      Decimal 0..2^256-1, at most 78 digits, no leading zeros
  --timeout-ms MS     Total timeout per attempt, 100–60000 (default 10000)
  --retries N         0–3 retries per read (default 0); positive N requires --deadline-ms
  --deadline-ms MS    Overall active capture budget, canonical decimal 100–600000 ms
                      Includes retries and 100/200/400 ms delays; excludes queue/file work
                      Shared leader resolution uses the same budget; no reset
  --strict-checksum   Require exact EIP-55 address casing before any RPC call
  --genesis          Save v4 with observed genesis identity; adds two block-0 reads
  --resolve-beacon    Read an eligible beacon's implementation(); live report only
                      One logical call, 100000 gas, min(timeout, 5000 ms), 4 KiB per attempt
  --implementation-code  Save v2 with separate implementation code and address provenance
                      Resolves an eligible beacon with the same call limits
                      Cannot combine with --resolve-beacon

Diff options:
  --json             Version 1, 2, 3 or 4 JSON report on stdout, matching the input pair
  --exit-code        Exit 2 for state changes, 0 without changes, 1 for errors

Watch options (one explicit target, no scheduler):
  --out-dir NEW      New private session directory; observation-001.json through 128
  --interval-ms MS   Required canonical decimal 100-60000; delay after capture/save/cleanup
  --count N          Canonical decimal 1-128 observation attempts, including failures
  --duration-ms MS   Canonical decimal 100-600000; monotonic session duration
  --stable-count N   Opt-in local matching-state threshold 1-16; session JSON v2
Count or duration is required; both stop at the first limit. Always at most 128 attempts.
First attempt is immediate after validation/directory creation; no overlap or catch-up.
Duration cancels active RPC/waits; drain file work and remove the unfinished observation.
Completed observations survive later failures and SIGINT/SIGTERM (exit 130/143).
Interrupt/global error: empty stdout, fixed safe stderr. Cleanup failure: WATCH_CLEANUP.
Normal end: session JSON v1; exit 0 with saved observations and no failed/stopped attempts,
otherwise 1. Retry requires a new directory; no history import/prune.
With --stable-count, only committed snapshots count; repeated blocks add no matches.
Gaps/order/provenance breaks rebase; unavailable implementation is not unchanged.
Identity/block conflicts invalidate policy decisions; they do not delete snapshots.
Stable is a local observation label, not safety, an upgrade, ancestry or finality.
Common single capture options apply; no --out, --concurrency or --shared-block.
See docs/WATCH.md for commit points, partial output, crash and filesystem limits.

Batch options:
  --target NAME      Repeat for 1-32 unique targets in explicit input/report order
  --out-dir NEW      New directory in an existing parent; no overwrite
  --shared-block     Opt in to one fixed block per expected-chain group; JSON report v2
  --concurrency N    Batch-wide maximum active captures/RPCs, integer 1-8 (default 1)
Batch accepts common capture flags; no --address/--chain-id/--rpc/--out overrides.
Default/1 is sequential; larger limits run ready targets concurrently, with ordered outcomes.
Report v1 (independent) or v2 (shared) and snapshot formats do not change with concurrency.
Shared followers wait without occupying workers; all started work finishes before the report.
Retries cover transport/timeouts, HTTP 502/503/504 and HTTP 429.
429 honors Retry-After seconds/HTTP-date up to 30s; excessive waits fail without retry.
Missing/invalid non-comma headers use 100/200/400 ms; ambiguous/oversized fields fail.
Default/zero retries still fail immediately on 429. No provider-wide queue.
SIGINT/SIGTERM before completion cancels and drains work, then removes owned output.
Cancellation: empty stdout, safe stderr, exit 130/143; first signal wins.
Cleanup failure preserves uncertain files and reports CANCEL_CLEANUP.
Use trusted directories; SIGKILL/crashes/hung filesystem I/O have no rollback guarantee.
Shared mode resolves from each group's first selection, then every RPC checks that anchor.
An unavailable anchor blocks its group without fallback; other groups continue.
Genesis checks each target against the group's observation. No simultaneous-set guarantee.
Reports use ordinal filenames and safe outcomes; saved snapshot formats are unchanged.
Exit 0 only when all files are saved, 1 for any failure; global errors have empty stdout.
Per-target env/RPC/write failures continue; earlier saved files remain. No --json/--exit-code.

All state reads use one block hash and require EIP-1898 support.
Choose at most one of --block, --block-hash or --depth. Depth is not finality.
Output files are never overwritten. Parent directory must already exist.
Config validates all 1-32 targets before reading the selected RPC environment value.
No config discovery, .env loading, interpolation or fallback endpoint.
Address validation defaults to 20-byte hex syntax; EIP-55 checking is opt-in.
Diff is offline. Default exit status: 0 success (including changes), 1 error.
Explicit --rules FILE selects local significance and emits a separate rules report.
Rules: incomplete exits 1 with a report; --exit-code gives 2 only for complete selected changes.
All factual changes/notices and excluded fields remain visible; no safety scores.
Diff requires matching snapshot versions; v2/v3/v4 compare available implementation observations.
V4 diff requires two equal recorded genesis hashes; unknown/different identities fail.
Skipped observations or changed provenance are shown without inferring code changes.
Export is offline: one strict snapshot, explicit markdown/html, stdout only (32 KiB).
Export preserves raw words, unavailable data and provenance; HTML has no scripts or external resources.
Inspect is offline and accepts one snapshot v1, v2, v3 or v4 file, no options; exit 0/1.
Migrate is offline: v1/v2 to v3 or v1/v2/v3 to v4; original retained as backup, no overwrite.
V1 migration marks implementation not-recorded; v2 observations are preserved.
Migration to v4 marks genesis not-recorded. Already-current inputs fail without output.
Capture writes v1/v2 unless --genesis is explicit. Genesis is not proof of network trust.
Beacon results are not saved in v1 files. No safety assessment or complete proxy detection.
`;

function parseSnapshot(args, many = false, watch = false) {
  const allowed = new Set([
    ...(many ? ['--out-dir', '--shared-block', '--concurrency']
      : ['--address', '--chain-id', '--rpc', ...(watch
        ? ['--out-dir', '--interval-ms', '--count', '--duration-ms', '--stable-count'] : ['--out'])]),
    '--block', '--block-hash', '--depth', '--timeout-ms', '--retries', '--deadline-ms',
    '--strict-checksum', '--resolve-beacon', '--implementation-code', '--genesis', '--config', '--target'
  ]);
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    if (!allowed.has(key) || (Object.hasOwn(options, key) && !(many && key === '--target'))) fail('USAGE');
    if (['--strict-checksum', '--resolve-beacon', '--implementation-code', '--genesis', '--shared-block'].includes(key)) {
      options[key] = true;
      continue;
    }
    const value = args[++index];
    if (!value || value.startsWith('--')) fail('USAGE');
    if (many && key === '--target') {
      const names = options[key] ??= [];
      if (names.length === MAX_CONFIG_TARGETS || names.includes(value)) fail('BATCH_TARGETS');
      names.push(value);
    } else options[key] = value;
  }
  if (many) {
    if (!options['--config'] || !options['--target'] || !options['--out-dir']) fail('USAGE');
  } else if (!options[watch ? '--out-dir' : '--out']) fail('USAGE');
  if (!many && (options['--config'] || options['--target'])) {
    if (!options['--config'] || !options['--target'] ||
        ['--address', '--chain-id', '--rpc'].some(key => Object.hasOwn(options, key))) fail('USAGE');
  } else if (!many && (!options['--address'] || !options['--chain-id'])) fail('USAGE');
  if (options['--resolve-beacon'] && options['--implementation-code']) fail('USAGE');
  if (['--block', '--block-hash', '--depth'].filter(key => Object.hasOwn(options, key)).length > 1) fail('USAGE');
  return options;
}

function captureFlags(options) {
  return {
    ...retryOptions({ retries: retries(options['--retries']),
      deadlineMs: options['--deadline-ms'] === undefined ? undefined : deadline(options['--deadline-ms']) }),
    block: options['--block'], blockHash: options['--block-hash'], depth: options['--depth'],
    timeoutMs: timeout(options['--timeout-ms']),
    strictChecksum: options['--strict-checksum'] ?? false,
    genesis: options['--genesis'] ?? false
  };
}

function parseDiff(args) {
  let json = false;
  let exitCode = false, rules;
  const files = [];
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (value === '--json') {
      if (json) fail('USAGE');
      json = true;
    } else if (value === '--exit-code') {
      if (exitCode) fail('USAGE');
      exitCode = true;
    } else if (value === '--rules') {
      if (rules !== undefined || !args[index + 1] || args[index + 1].startsWith('-')) fail('USAGE');
      rules = args[++index];
    } else {
      if (value.startsWith('--')) fail('USAGE');
      files.push(value);
    }
  }
  if (files.length !== 2) fail('USAGE');
  return { json, exitCode, files, rules };
}

function parseMigration(args) {
  const options = {};
  let input;
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    if (key === '--to-version' || key === '--out') {
      if (Object.hasOwn(options, key)) fail('USAGE');
      const value = args[++index];
      if (!value || value.startsWith('--')) fail('USAGE');
      options[key] = value;
    } else {
      if (!key || key.startsWith('-') || input !== undefined) fail('USAGE');
      input = key;
    }
  }
  if (!input || !options['--to-version'] || !options['--out']) fail('USAGE');
  return { input, output: options['--out'], toVersion: options['--to-version'] };
}

function parseHistory(args) {
  const [operation, ...rest] = args;
  if (!['init', 'add', 'verify', 'recover', 'timeline'].includes(operation)) fail('USAGE');
  let input, directory, json = false;
  for (let index = 0; index < rest.length; index++) {
    const token = rest[index];
    if (token === '--dir') {
      if (directory !== undefined) fail('USAGE');
      directory = rest[++index];
      if (!directory || directory.startsWith('-')) fail('USAGE');
    } else if (token === '--json' && operation === 'timeline' && !json) {
      json = true;
    } else {
      if (!token || token.startsWith('-') || input !== undefined) fail('USAGE');
      input = token;
    }
  }
  if (!directory || (['verify', 'timeline'].includes(operation) ? input !== undefined : !input)) fail('USAGE');
  return { operation, input, directory, json };
}

function parsePrune(args) {
  const options = {}, keys = { '--dir': 'directory', '--keep-last': 'keepLast', '--apply': 'apply', '--out-dir': 'output' };
  for (let index = 0; index < args.length; index += 2) {
    const key = Object.hasOwn(keys, args[index]) ? keys[args[index]] : undefined, value = args[index + 1];
    if (!key || Object.hasOwn(options, key) || !value || value.startsWith('-')) fail('USAGE');
    options[key] = value;
  }
  if (!options.directory || options.keepLast === undefined || (options.apply === undefined) !== (options.output === undefined)) fail('USAGE');
  return options;
}

function parseRevalidation(args) {
  const options = {}, keys = { '--dir': 'directory', '--anchor': 'anchor', '--max-blocks': 'maxBlocks',
    '--rpc': 'rpc', '--rpc-env': 'rpcEnv', '--timeout-ms': 'timeoutMs', '--deadline-ms': 'deadlineMs' };
  for (let index = 0; index < args.length; index += 2) {
    const key = Object.hasOwn(keys, args[index]) ? keys[args[index]] : undefined, value = args[index + 1];
    if (!key || Object.hasOwn(options, key) || !value || value.startsWith('-')) fail('USAGE');
    options[key] = value;
  }
  return options;
}

async function main(args) {
  if (args.length === 0 || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    process.stdout.write(HELP); return;
  }
  if (args.length === 1 && args[0] === '--version') {
    process.stdout.write('0.1.0\n'); return;
  }
  if (args[0] === 'provider-compare') {
    const options = {}, keys = { '--address': 'address', '--chain-id': 'chainId', '--genesis-hash': 'genesisHash',
      '--block-hash': 'blockHash', '--rpc-first': 'rpcFirst', '--rpc-first-env': 'rpcFirstEnv',
      '--rpc-second': 'rpcSecond', '--rpc-second-env': 'rpcSecondEnv', '--timeout-ms': 'timeoutMs', '--deadline-ms': 'deadlineMs' };
    for (let index = 1; index < args.length; index += 2) {
      const key = Object.hasOwn(keys, args[index]) ? keys[args[index]] : undefined, value = args[index + 1];
      if (!key || Object.hasOwn(options, key) || !value || value.startsWith('-')) fail('USAGE');
      options[key] = value;
    }
    await runLive(operation => compareProviders(options, process.env, operation));
    return;
  }
  if (args[0] === 'provider-check') {
    const options = {}, keys = { '--address': 'address', '--chain-id': 'chainId', '--genesis-hash': 'genesisHash',
      '--block-hash': 'blockHash', '--rpc': 'rpc', '--rpc-env': 'rpcEnv', '--timeout-ms': 'timeoutMs', '--deadline-ms': 'deadlineMs' };
    for (let index = 1; index < args.length; index += 2) {
      const key = Object.hasOwn(keys, args[index]) ? keys[args[index]] : undefined, value = args[index + 1];
      if (!key || Object.hasOwn(options, key) || !value || value.startsWith('-')) fail('USAGE');
      options[key] = value;
    }
    await runLive(operation => checkProvider(options, process.env, operation));
    return;
  }
  if (args[0] === 'proxy-path') {
    const options = {}, keys = { '--address': 'address', '--chain-id': 'chainId', '--genesis-hash': 'genesisHash',
      '--block-hash': 'blockHash', '--max-visits': 'maxVisits', '--rpc': 'rpc', '--rpc-env': 'rpcEnv',
      '--timeout-ms': 'timeoutMs', '--deadline-ms': 'deadlineMs' };
    for (let index = 1; index < args.length; index += 2) {
      const key = Object.hasOwn(keys, args[index]) ? keys[args[index]] : undefined, value = args[index + 1];
      if (!key || Object.hasOwn(options, key) || !value || value.startsWith('-')) fail('USAGE');
      options[key] = value;
    }
    await runLive(operation => readProxyPath(options, process.env, operation));
    return;
  }
  if (args[0] === 'events' || args[0] === 'events-range') {
    const range = args[0] === 'events-range';
    const options = {}, keys = { '--address': 'address', '--chain-id': 'chainId', '--genesis-hash': 'genesisHash',
      ...(range ? { '--from-block': 'fromBlock', '--to-block': 'toBlock', '--to-hash': 'toHash', '--max-pages': 'maxPages' } : { '--block-hash': 'blockHash' }),
      '--rpc': 'rpc', '--rpc-env': 'rpcEnv', '--timeout-ms': 'timeoutMs', '--deadline-ms': 'deadlineMs' };
    for (let index = 1; index < args.length; index += 2) {
      const key = Object.hasOwn(keys, args[index]) ? keys[args[index]] : undefined, value = args[index + 1];
      if (!key || Object.hasOwn(options, key) || !value || value.startsWith('-')) fail('USAGE');
      options[key] = value;
    }
    await runLive(async operation => {
      if (!range) return { stdout: eventCheckJson(await crossCheckEvents(options, process.env, operation)) };
      const result = await readEventRange(options, process.env, operation);
      return { stdout: eventRangeJson(result), exitCode: result.status === 'complete' ? 0 : 1 };
    });
    return;
  }
  if (args[0] === 'history') {
    if (args[1] === 'correlate') {
      const options = {}, keys = { '--dir': 'directory', '--events': 'events' };
      for (let i = 2; i < args.length; i += 2) {
        const key = Object.hasOwn(keys, args[i]) ? keys[args[i]] : undefined, value = args[i + 1];
        if (!key || Object.hasOwn(options, key) || !value || value.startsWith('-')) fail('USAGE');
        options[key] = value;
      }
      process.stdout.write(correlationJson(await correlateHistory(options)));
      return;
    }
    if (args[1] === 'revalidate') {
      const options = parseRevalidation(args.slice(2));
      await runLive(async operation => ({ stdout: `${JSON.stringify(await revalidateHistory(options, process.env, operation), null, 2)}\n` }));
      return;
    }
    if (args[1] === 'prune') {
      const result = await pruneHistory(parsePrune(args.slice(2)));
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    const options = parseHistory(args.slice(1));
    if (options.operation === 'timeline') {
      const result = await historyTimeline(options.directory);
      process.stdout.write(`${options.json ? JSON.stringify(result, null, 2) : timelineReport(result)}\n`);
      return;
    }
    const result = await historyOperation(options);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result.status === 'pending') process.exitCode = 1;
    return;
  }
  if (args[0] === 'migrate') {
    const migrated = await migrateFile(parseMigration(args.slice(1)));
    process.stdout.write(`Snapshot migrated to version ${migrated.schemaVersion}. Original preserved as backup.\n`);
    return;
  }
  if (args[0] === 'snapshot') {
    const options = parseSnapshot(args.slice(1));
    return runLive(async operation => {
      const selectedOptions = captureFlags(options);
      const captureOptions = startCapture(options['--config']
        ? await configuredCapture(options['--config'], options['--target'], selectedOptions, process.env, operation.check)
        : { ...selectedOptions, rpcUrl: options['--rpc'] ?? process.env.CONTRACT_WATCH_RPC_URL,
          address: options['--address'], chainId: options['--chain-id'] }, { signal: operation.signal });
      const { snapshot, beaconResolution } = options['--implementation-code']
        ? { snapshot: await captureWithImplementation(captureOptions) }
        : options['--resolve-beacon']
          ? await captureWithBeacon(captureOptions) : { snapshot: await capture(captureOptions) };
      const report = snapshotReport(snapshot, { beaconResolution });
      capturePolicy(captureOptions).check();
      await saveSnapshot(options['--out'], snapshot, operation.outputs);
      return { stdout: `${report}\nSnapshot saved.\n` };
    });
  }
  if (args[0] === 'watch') {
    const options = parseSnapshot(args.slice(1), false, true);
    if (options['--timeout-ms'] !== undefined && !/^[1-9][0-9]*$/.test(options['--timeout-ms'])) fail('TIMEOUT_OPTION');
    return runWatch({
      intervalMs: options['--interval-ms'], count: options['--count'], durationMs: options['--duration-ms'],
      stableCount: options['--stable-count'],
      outputDir: options['--out-dir'], configPath: options['--config'], name: options['--target'],
      options: { ...captureFlags(options), address: options['--address'], chainId: options['--chain-id'], rpcUrl: options['--rpc'] },
      includeBeacon: options['--resolve-beacon'] ?? false, includeImplementation: options['--implementation-code'] ?? false
    });
  }
  if (args[0] === 'snapshot-many') {
    const options = parseSnapshot(args.slice(1), true);
    return runLive(async operation => {
      const report = await captureMany({ configPath: options['--config'], names: options['--target'],
        concurrency: concurrency(options['--concurrency']),
        outputDir: options['--out-dir'], options: captureFlags(options),
        includeBeacon: options['--resolve-beacon'] ?? false,
        includeImplementation: options['--implementation-code'] ?? false,
        sharedBlock: options['--shared-block'] ?? false }, process.env, operation);
      return { stdout: `${JSON.stringify(report, null, 2)}\n`, exitCode: report.failed ? 1 : 0 };
    });
  }
  if (args[0] === 'diff') {
    const { json, exitCode, files, rules } = parseDiff(args.slice(1));
    if (rules !== undefined) {
      const document = await readRulesDiff(files[0], files[1], rules);
      const report = json ? rulesDiffJson(document) : rulesDiffText(document);
      process.stdout.write(report);
      process.exitCode = rulesDiffExitCode(document, exitCode);
      return;
    }
    const before = await readSnapshot(files[0]);
    const after = await readSnapshot(files[1]);
    const document = json || exitCode ? diffDocument(before, after) : null;
    const report = json ? JSON.stringify(document, null, 2) : diffReport(before, after);
    process.stdout.write(`${report}\n`);
    if (exitCode && document.changed) process.exitCode = 2;
    return;
  }
  if (args[0] === 'export') {
    let path, format;
    for (let index = 1; index < args.length; index++) {
      const value = args[index];
      if (value === '--format') {
        if (format !== undefined || !['markdown', 'html'].includes(args[index + 1])) fail('USAGE');
        format = args[++index];
      } else {
        if (!value || value.startsWith('-') || path !== undefined) fail('USAGE');
        path = value;
      }
    }
    if (!path || !format) fail('USAGE');
    process.stdout.write(await exportSnapshot(path, format));
    return;
  }
  if (args[0] === 'inspect') {
    if (args.length !== 2 || !args[1] || args[1].startsWith('-')) fail('USAGE');
    const snapshot = await readSnapshot(args[1]);
    process.stdout.write(`${snapshotReport(snapshot)}\n`);
    return;
  }
  if (args[0] === 'minimal-proxy') {
    if (args.length !== 2 || !args[1] || args[1].startsWith('-')) fail('USAGE');
    process.stdout.write(minimalProxyJson(await analyzeMinimalProxy(args[1])));
    return;
  }
  fail('USAGE');
}

// Broken pipes are normal when output is consumed by tools such as head.
process.stdout.on('error', error => { process.exitCode = error.code === 'EPIPE' ? 0 : 1; });
main(process.argv.slice(2)).catch(error => {
  process.stderr.write(`${publicError(error)}\n`);
  process.exitCode = 1;
});
