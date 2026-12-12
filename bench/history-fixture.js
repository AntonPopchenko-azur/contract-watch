import { mkdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openHistoryRoot, checkRoot, historyNames, readBounded, publishHistoryFile } from '../src/history-files.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
// Independent implementation of the documented canonical history encoding.
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
const canonical = value => JSON.stringify(sorted(value));
const word = '0x' + '00'.repeat(12) + '22'.repeat(20), zero = '0x' + '00'.repeat(32);
const defaults = { version: 4, count: 1, pending: 0, staged: 0, codeBytes: 32, padTo: 0, keepLast: null, unknownGenesis: false };
export const SCENARIOS = Object.freeze(Object.fromEntries(Object.entries({
  'small-1': {}, 'small-16': { count: 16 }, 'small-64': { count: 64 }, 'small-128': { count: 128 },
  'large-v1': { version: 1, count: 128, codeBytes: 131072, padTo: 524288 },
  'large-v4': { count: 128, codeBytes: 131072, padTo: 786432 },
  'pending-v4': { count: 128, pending: 254, staged: 1, codeBytes: 131072, padTo: 786432 },
  'retained-v4': { count: 16, codeBytes: 131072, padTo: 786432, keepLast: 15 }
}).map(([name, options]) => [name, Object.freeze({ ...defaults, ...options })])));

export function fixtureOptions(options) {
  const bad = () => { throw Error('BENCH_OPTIONS'); };
  if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(k => !Object.hasOwn(defaults,k))) bad();
  const o = { ...defaults, ...options }, integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  if (!integer(o.version,1,4) || !integer(o.count,0,128) || !integer(o.pending,0,511) || !integer(o.staged,0,511) ||
      1 + 2 * o.count + o.pending + o.staged > 512 || !integer(o.codeBytes,0,131072) ||
      !integer(o.padTo,0,o.version === 1 ? 524288 : 786432) || typeof o.unknownGenesis !== 'boolean' ||
      (o.unknownGenesis && o.version !== 4) || (o.keepLast !== null && (!integer(o.keepLast,0,127) || o.count !== o.keepLast + 1))) bad();
  return o;
}

export function syntheticSnapshot(ordinal, options) {
  const o = fixtureOptions(options);
  if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 639) throw Error('BENCH_OPTIONS');
  const code = byte => '0x' + (o.codeBytes ? '60'.repeat(o.codeBytes - 1) + byte : '');
  const value = { schemaVersion: o.version, source: 'synthetic',
    capturedAt: new Date(Date.UTC(2026,11,12,0,0,ordinal)).toISOString(),
    chainId: '115792089237316195423570985008687907853269984665640564039457584007913129639935',
    address: '0x' + '11'.repeat(20), block: { number: '0x' + (9007199254740992n + BigInt(ordinal)).toString(16), hash: '0x' + ordinal.toString(16).padStart(64,'0') },
    code: code(ordinal % 2 ? '61' : '62'), slots: { implementation: word, admin: zero, beacon: zero } };
  if (o.version > 1) value.implementation = o.unknownGenesis ? { status: 'not-recorded' } : o.codeBytes
    ? { status: 'observed', via: 'implementation-slot', address: '0x' + '22'.repeat(20), code: code(ordinal % 3 ? '63' : '64') }
    : { status: 'skipped', reason: 'NO_TARGET_CODE' };
  if (o.version === 3 || o.unknownGenesis) value.migration = { fromVersion: o.unknownGenesis ? 1 : 2 };
  if (o.version === 4) value.genesis = o.unknownGenesis ? { status: 'not-recorded' } : { status: 'observed', hash: '0x' + 'ab'.repeat(32) };
  return value;
}
const metadata = s => Object.fromEntries(['dev','ino','mode','size','mtimeNs','ctimeNs'].map(k => [k,s[k].toString()]));

// Separate from timed analysis. Bounded, sequential, no traversal outside this root.
export async function fingerprintHistory(directory) {
  const root = await openHistoryRoot(directory);
  try {
    const before = metadata(await checkRoot(root)), names = await historyNames(root), files = [], saved = [];
    for (const name of names) {
      if (!/^(?:index\.json|entry-\d{4}\.json|snapshot-[a-f0-9]{64}\.json|\.cw-stage-[a-f0-9-]{36}\.tmp)$/.test(name)) throw Error('BENCH_CONTENT');
      const path = join(root.path,name), first = metadata(await lstat(path,{bigint:true}));
      const bytes = await readBounded(path,name === 'index.json' || name.startsWith('entry-') ? 4096 : 786432);
      const last = metadata(await lstat(path,{bigint:true}));
      if (canonical(first) !== canonical(last)) throw Error('BENCH_CHANGED');
      const f = { name, bytes: bytes.length, sha256: hash(bytes) }; files.push(f); saved.push({ ...f, metadata: last });
    }
    for (const f of saved) if (canonical(metadata(await lstat(join(root.path,f.name),{bigint:true}))) !== canonical(f.metadata)) throw Error('BENCH_CHANGED');
    if (canonical(before) !== canonical(metadata(await checkRoot(root))) || canonical(names) !== canonical(await historyNames(root))) throw Error('BENCH_CHANGED');
    return { names: names.length, bytes: files.reduce((n,f) => n + f.bytes,0),
      snapshotBytes: files.filter(f => f.name.startsWith('snapshot-')).reduce((n,f) => n + f.bytes,0),
      indexBytes: files.filter(f => f.name === 'index.json' || f.name.startsWith('entry-')).reduce((n,f) => n + f.bytes,0),
      stageBytes: files.filter(f => f.name.startsWith('.cw-stage-')).reduce((n,f) => n + f.bytes,0),
      contentSha256: hash(canonical(files)), preservationSha256: hash(canonical({ root: before, files: saved })) };
  } finally { await root.file.close(); }
}

export async function generateHistory(directory, options) {
  const o = fixtureOptions(options);
  if (typeof directory !== 'string' || !directory) throw Error('BENCH_OPTIONS');
  // Validate padding before creating anything. No input histories are accepted.
  if (o.padTo && json(syntheticSnapshot(639,o)).length > o.padTo) throw Error('BENCH_OPTIONS');
  await mkdir(directory,{ mode: 0o700 }); // Exclusive; never reuse or recursively clean a directory.
  const root = await openHistoryRoot(directory);
  try {
    const seed = syntheticSnapshot(1,o), ids = [], records = [];
    const identity = { address: seed.address, chainId: seed.chainId, source: seed.source,
      snapshotVersion: o.version, genesis: seed.genesis ?? { status: 'not-recorded' } };
    const ordinals = o.keepLast === null ? Array.from({length:o.count},(_,i) => i+1)
      : [1,...Array.from({length:o.keepLast},(_,i) => 129-o.keepLast+i)];
    for (let i=0;i<o.count+o.pending;i++) {
      const value = syntheticSnapshot(i < o.count ? ordinals[i] : 129+i-o.count,o);
      const id = hash(canonical(value)), raw = json(value);
      const bytes = o.padTo ? Buffer.concat([raw,Buffer.alloc(o.padTo-raw.length,0x20)]) : raw;
      if (!await publishHistoryFile(root,`snapshot-${id}.json`,bytes)) throw Error('BENCH_COLLISION');
      if (i < o.count) { ids.push(id); records.push({ observationId:id, snapshot:`snapshot-${id}.json`,
        sha256:hash(bytes), bytes:bytes.length, capturedAt:value.capturedAt, block:value.block }); }
    }
    const header = { kind:'contract-watch-history', schemaVersion:o.keepLast === null ? 1 : 2, identity };
    if (o.keepLast !== null) header.retention = { policy:'baseline-and-last', keepLast:o.keepLast,
      sourceState:hash('synthetic performance source; no real source binding'), sourceCommitted:128, sourcePending:0, sourceStaged:0,
      ordinals, observationsSha256:hash(canonical(ids)), planId:hash('synthetic performance plan; no real retention apply') };
    const headerBytes = json(header);
    if (!await publishHistoryFile(root,'index.json',headerBytes)) throw Error('BENCH_COLLISION');
    let previous = hash(headerBytes);
    for (const [i,record] of records.entries()) {
      const bytes = json({ kind:'contract-watch-history-entry', schemaVersion:1, ordinal:i+1, previous, ...record });
      if (!await publishHistoryFile(root,`entry-${String(i+1).padStart(4,'0')}.json`,bytes)) throw Error('BENCH_COLLISION');
      previous = hash(bytes);
    }
    for (let i=0;i<o.staged;i++) {
      const name = `.cw-stage-${String(i).padStart(8,'0')}-0000-4000-8000-000000000000.tmp`;
      if (!await publishHistoryFile(root,name,Buffer.alloc(o.padTo || 17,0x78))) throw Error('BENCH_COLLISION');
    }
  } finally { await root.file.close(); }
  return { options:o, ...await fingerprintHistory(directory) };
}
