import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIMITS = Object.freeze({ treeEntries: 512, files: 256, fileBytes: 512 * 1024,
  sourceBytes: 8 * 1024 * 1024, metadataBytes: 128 * 1024, archiveBytes: 9 * 1024 * 1024 });
const root = fileURLToPath(new URL('../', import.meta.url));
const prefix = 'contract-watch/';
const failure = () => { throw Error('SOURCE_ARCHIVE'); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const required = ['LICENSE', 'README.md', 'package.json', 'package-lock.json', 'bin/contract-watch.js',
  'packaging/files.json', 'packaging/source-archive.mjs', 'docs/PACKAGING.md', 'test/packaging.test.js'];
const forbidden = name => name.split('/').some(part => part.startsWith('.') ||
  /^(node_modules|snapshots|history|outputs?|coverage|logs|generated|coordination|credentials|secrets)$/i.test(part)) || /\.(log|tmp|tar|gz|zip)$/i.test(name);
function eligible(name) {
  if (name === '.github/workflows/ci.yml') return true; // Shipped documentation links to this source file.
  if (forbidden(name)) return false;
  return ['LICENSE', 'README.md', 'package.json', 'package-lock.json'].includes(name) ||
    /^(bin|src|bench|fuzz|packaging)\/[a-zA-Z0-9_.-]+\.(m?js|json)$/.test(name) ||
    /^docs\/[a-zA-Z0-9_.-]+\.(md|json)$/.test(name) ||
    /^examples\/[a-zA-Z0-9_.-]+\.json$/.test(name) ||
    /^test\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(js|json|txt|md)$/.test(name);
}
export function validateList(value) {
  if (!value || Object.keys(value).sort().join() !== 'files,schemaVersion' || value.schemaVersion !== 1 ||
      !Array.isArray(value.files) || !value.files.length || value.files.length > LIMITS.files) failure();
  for (const [i, name] of value.files.entries()) {
    if (typeof name !== 'string' || !eligible(name) || Buffer.byteLength(prefix + name) > 100 ||
        (i && value.files[i - 1] >= name)) failure();
  }
  if (required.some(name => !value.files.includes(name))) failure();
  return value.files;
}
export function parseArguments(args) {
  if (args.length !== 4 || !['--commit', '--tree'].includes(args[0]) ||
      !/^[a-f0-9]{40}$/.test(args[1]) || args[2] !== '--out' || !args[3] || args[3].startsWith('-')) failure();
  return { kind: args[0].slice(2), object: args[1], output: args[3] };
}
function git(cwd, args, options = {}) {
  // Raw objects only: no attributes/filters, replacements, lazy fetching or caller Git overrides.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' });
  return execFileSync('git', args, { cwd, env, timeout: 20000, maxBuffer: LIMITS.metadataBytes,
    stdio: ['pipe', 'pipe', 'pipe'], ...options });
}
export function collectSource(cwd, kind, object) {
  if (!['commit', 'tree'].includes(kind) || !/^[a-f0-9]{40}$/.test(object)) failure();
  if (git(cwd, ['cat-file', '-t', object]).toString().trim() !== kind) failure();
  const tree = kind === 'tree' ? object : git(cwd, ['rev-parse', object + '^{tree}']).toString().trim();
  if (!/^[a-f0-9]{40}$/.test(tree)) failure();
  const raw = git(cwd, ['ls-tree', '-rz', '--full-tree', tree]);
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(raw).split('\0');
  if (lines.pop() !== '' || lines.length > LIMITS.treeEntries) failure();
  const entries = new Map();
  for (const line of lines) {
    const m = /^([0-7]{6}) (blob|commit) ([a-f0-9]{40})\t(.+)$/.exec(line);
    if (!m || entries.has(m[4])) failure();
    entries.set(m[4], { path: m[4], gitMode: m[1], gitBlob: m[3], type: m[2] });
  }
  const listEntry = entries.get('packaging/files.json');
  if (!listEntry || listEntry.gitMode !== '100644' || listEntry.type !== 'blob') failure();
  const files = validateList(JSON.parse(git(cwd, ['cat-file', 'blob', listEntry.gitBlob], { maxBuffer: 32 * 1024 })));
  if ([...entries.keys()].some(name => eligible(name) && !files.includes(name))) failure();
  const selected = files.map(name => {
    const entry = entries.get(name);
    if (!entry || entry.type !== 'blob' || !['100644', '100755'].includes(entry.gitMode)) failure();
    return entry;
  });
  if (entries.get('bin/contract-watch.js').gitMode !== '100755') failure();
  const input = selected.map(e => e.gitBlob + '\n').join('');
  const sizes = git(cwd, ['cat-file', '--batch-check'], { input }).toString().trimEnd().split('\n');
  if (sizes.length !== selected.length) failure();
  let total = 0;
  for (const [i, entry] of selected.entries()) {
    const match = /^([a-f0-9]{40}) blob ([0-9]+)$/.exec(sizes[i]);
    if (!match || match[1] !== entry.gitBlob) failure();
    entry.size = Number(match[2]); total += entry.size;
    if (!Number.isSafeInteger(entry.size) || entry.size > LIMITS.fileBytes || total > LIMITS.sourceBytes) failure();
  }
  const batch = git(cwd, ['cat-file', '--batch'], { input,
    maxBuffer: LIMITS.sourceBytes + LIMITS.metadataBytes });
  let offset = 0;
  for (const entry of selected) {
    const end = batch.indexOf(10, offset);
    if (end < offset || batch.subarray(offset, end).toString() !== `${entry.gitBlob} blob ${entry.size}`) failure();
    offset = end + 1; entry.bytes = batch.subarray(offset, offset + entry.size); offset += entry.size;
    if (entry.bytes.length !== entry.size || batch[offset++] !== 10) failure();
  }
  if (offset !== batch.length) failure();
  const read = name => JSON.parse(selected.find(e => e.path === name).bytes);
  const pkg = read('package.json'), lock = read('package-lock.json');
  if (pkg.name !== 'contract-watch' || pkg.private !== true || pkg.type !== 'module' ||
      pkg.bin?.['contract-watch'] !== 'bin/contract-watch.js' || lock.name !== pkg.name ||
      lock.version !== pkg.version || lock.lockfileVersion !== 3 || Object.keys(lock.packages ?? {}).join() !== '') failure();
  for (const value of [pkg, lock.packages['']]) {
    if (!value || ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'workspaces']
      .some(key => Object.hasOwn(value, key))) failure();
  }
  if (Object.hasOwn(lock, 'dependencies')) failure();
  const source = { kind, object, tree, commit: kind === 'commit' ? object : null };
  const manifest = json({ kind: 'contract-watch-source-manifest', schemaVersion: 1, source,
    sourceBytes: total, files: selected.map(({ path, gitMode, gitBlob, size, bytes }) =>
      ({ path, gitMode, gitBlob, size, sha256: hash(bytes) })) });
  if (manifest.length > LIMITS.metadataBytes) failure();
  return { source, selected, manifest };
}
// Deliberately only regular-file POSIX ustar records, ASCII paths <=100 bytes.
// No extractor, compression, extensions, symlinks, hard-link records or user metadata.
function record(name, bytes, mode) {
  const header = Buffer.alloc(512);
  const field = (offset, width, number) => header.write(number.toString(8).padStart(width - 1, '0') + '\0', offset, width, 'ascii');
  header.write(prefix + name, 0, 100, 'ascii');
  field(100, 8, mode); field(108, 8, 0); field(116, 8, 0); field(124, 12, bytes.length); field(136, 12, 0);
  header.fill(32, 148, 156); header[156] = 48; header.write('ustar\0', 257, 6, 'ascii'); header.write('00', 263, 2);
  const sum = header.reduce((a, b) => a + b, 0);
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return [header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)];
}
export function buildArchive(collected) {
  const chunks = [];
  for (const e of collected.selected) chunks.push(...record(e.path, e.bytes, Number.parseInt(e.gitMode.slice(3), 8)));
  chunks.push(...record('SOURCE-MANIFEST.json', collected.manifest, 0o644), Buffer.alloc(1024));
  const size = chunks.reduce((n, b) => n + b.length, 0);
  if (size > LIMITS.archiveBytes) failure();
  return Buffer.concat(chunks, size);
}
export async function createArchive({ kind, object, output }, cwd = root) {
  const collected = collectSource(cwd, kind, object), archive = buildArchive(collected);
  const result = { kind: 'contract-watch-source-archive', schemaVersion: 1, source: collected.source,
    files: collected.selected.length, archiveBytes: archive.length, archiveSha256: hash(archive),
    manifestSha256: hash(collected.manifest) };
  const destination = resolve(output), parent = await realpath(dirname(destination));
  const parentIdentity = await lstat(parent, { bigint: true });
  const target = join(parent, destination.slice(destination.lastIndexOf('/') + 1));
  const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.mode === b.mode;
  await mkdir(target, { mode: 0o700 }); // No reuse, no recursive parent creation, no overwrite.
  const identity = await lstat(target, { bigint: true });
  if (!identity.isDirectory()) failure();
  for (const [name, bytes] of [['source.tar', archive], ['manifest.json', collected.manifest], ['archive.json', json(result)]]) {
    if (!same(await lstat(parent, { bigint: true }), parentIdentity) || !same(await lstat(target, { bigint: true }), identity)) failure();
    const file = await open(join(target, name), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await file.writeFile(bytes); } finally { await file.close(); }
    if (!same(await lstat(target, { bigint: true }), identity)) failure();
  }
  return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.on('error', () => { process.exitCode = 1; });
  try {
    if (process.argv.length === 3 && process.argv[2] === '--help') {
      process.stdout.write('node packaging/source-archive.mjs (--commit SHA40 | --tree SHA40) --out NEW_DIRECTORY\nLocal source objects only; no publication.\n');
    } else process.stdout.write(json(await createArchive(parseArguments(process.argv.slice(2)))));
  } catch { process.stderr.write('Error [SOURCE_ARCHIVE]: Unable to create the reviewed local source archive.\n'); process.exitCode = 1; }
}
