import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createArchive, collectSource, validateList, parseArguments, LIMITS } from '../packaging/source-archive.mjs';
import { temporaryDirectory, ROOT } from './helpers/fake-rpc.js';

const list = JSON.parse(await fs.readFile(new URL('../packaging/files.json', import.meta.url), 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const marker = ['EXCLUDED', 'test-only', 'payload'].join('|') + '!'.repeat(73);
const environment = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' });
const git = (cwd, args, input) => execFileSync('git', args, { cwd, input, env: environment(),
  maxBuffer: 16 * 1024 * 1024, timeout: 20000, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
const absent = path => assert.rejects(fs.lstat(path), { code: 'ENOENT' });
async function fixture(t) {
  const parent = await temporaryDirectory(t), cwd = join(parent, 'source'); await fs.mkdir(cwd, { mode: 0o700 });
  // Exact reviewed files only; no checkout traversal, .git copy or credential read.
  for (const name of list.files) {
    const path = join(cwd, name); await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, await fs.readFile(join(ROOT, name)), { mode: name === 'bin/contract-watch.js' ? 0o755 : 0o644 });
  }
  git(cwd, ['init', '-q', '--template=', '--initial-branch=main']);
  git(cwd, ['add', '--', ...list.files]);
  const tree = git(cwd, ['write-tree']);
  return { parent, cwd, tree, pack: (output, object = tree, kind = 'tree') => createArchive({ kind, object, output }, cwd) };
}
async function change(p, name, bytes) {
  await fs.writeFile(join(p.cwd, name), bytes); git(p.cwd, ['add', '--', name]); return git(p.cwd, ['write-tree']);
}

test('archive inventory, source hashes and native extraction are independent of checkout files', async t => {
  const p = await fixture(t), output = join(p.parent, 'archive');
  const result = await p.pack(output), second = await p.pack(join(p.parent, 'repeat'));
  assert.deepEqual(second, result); assert.equal(result.files, list.files.length);
  assert.deepEqual(result.source, { kind: 'tree', object: p.tree, tree: p.tree, commit: null });
  const archive = await fs.readFile(join(output, 'source.tar')), manifestBytes = await fs.readFile(join(output, 'manifest.json'));
  assert.equal(digest(archive), result.archiveSha256); assert.equal(digest(manifestBytes), result.manifestSha256);
  assert.ok(archive.length <= LIMITS.archiveBytes);
  const inventory = execFileSync('tar', ['-tf', join(output, 'source.tar')], { cwd: p.cwd, encoding: 'utf8' }).trimEnd().split('\n');
  assert.deepEqual(inventory, [...list.files, 'SOURCE-MANIFEST.json'].map(n => 'contract-watch/' + n));
  assert.equal((await fs.stat(output)).mode & 0o777, 0o700);
  for (const name of ['source.tar', 'manifest.json', 'archive.json']) assert.equal((await fs.stat(join(output, name))).mode & 0o777, 0o600);
  const unpack = join(p.parent, 'unpack'); await fs.mkdir(unpack, { mode: 0o700 });
  execFileSync('tar', ['-xf', join(output, 'source.tar'), '-C', unpack], { cwd: p.cwd });
  const extracted = join(unpack, 'contract-watch'), manifest = JSON.parse(manifestBytes);
  assert.deepEqual(await fs.readFile(join(extracted, 'SOURCE-MANIFEST.json')), manifestBytes);
  for (const entry of manifest.files) {
    const bytes = await fs.readFile(join(extracted, entry.path));
    assert.equal(bytes.length, entry.size); assert.equal(digest(bytes), entry.sha256);
    assert.equal((await fs.lstat(join(extracted, entry.path))).isFile(), true);
    assert.equal((await fs.stat(join(extracted, entry.path))).mode & 0o777, Number.parseInt(entry.gitMode.slice(3), 8));
  }
  await absent(join(extracted, '.git')); await absent(join(extracted, 'node_modules'));
  // Remove the entire isolated source copy before running the delivered CLI/tests.
  await fs.rm(p.cwd, { recursive: true });
  const childEnv = { ...process.env }; delete childEnv.NODE_TEST_CONTEXT;
  const run = args => execFileSync(process.execPath, args, { cwd: extracted, env: childEnv, encoding: 'utf8', timeout: 20000 });
  assert.match(run(['bin/contract-watch.js', '--help']), /Usage:/);
  assert.match(execFileSync('./bin/contract-watch.js', ['--help'], { cwd: extracted, encoding: 'utf8' }), /Usage:/);
  assert.match(run(['bin/contract-watch.js', 'diff', 'examples/before.json', 'examples/after.json']), /Source: synthetic/);
  assert.match(run(['--test', '--test-reporter=tap', 'test/files-diff.test.js']), /# fail 0\n/);
  assert.equal(JSON.parse(await fs.readFile(join(extracted, 'package.json'))).private, true);
  assert.match(await fs.readFile(join(extracted, 'LICENSE'), 'utf8'), /MIT License/);
});

test('ignored tracked/untracked sentinel data, caller Git overrides and checkout edits never enter the archive', async t => {
  const p = await fixture(t), baseline = collectSource(p.cwd, 'tree', p.tree);
  const excluded = ['.env', '.env.local', '.npmrc', 'credentials/key', 'snapshots/user.json', 'history/index.json',
    'outputs/result.json', 'node_modules/private/index.js', 'logs/run.log', 'docs/generated/result.json',
    'coordination/projects.json', 'sibling/private.json', 'local-recovery/private.json', '.gitattributes'];
  for (const name of excluded) { const path = join(p.cwd, name); await fs.mkdir(dirname(path), { recursive: true }); await fs.writeFile(path, marker); }
  await fs.writeFile(join(p.cwd, '.gitattributes'), '* export-subst\nREADME.md export-ignore\n' + marker);
  git(p.cwd, ['add', '--', ...excluded]); const tree = git(p.cwd, ['write-tree']);
  await fs.writeFile(join(p.cwd, 'LICENSE'), marker); // Tracked but unstaged data is also excluded.
  await fs.writeFile(join(p.cwd, 'untracked.json'), marker);
  const outside = join(p.parent, 'outside'); await fs.writeFile(outside, marker);
  await fs.unlink(join(p.cwd, 'README.md')); await fs.symlink(outside, join(p.cwd, 'README.md'));
  const saved = process.env.GIT_DIR; process.env.GIT_DIR = '/PRIVATE-do-not-use';
  let result;
  try { result = await p.pack(join(p.parent, 'archive'), tree); }
  finally { if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved; }
  const bytes = await fs.readFile(join(p.parent, 'archive', 'source.tar'));
  assert.equal(bytes.includes(Buffer.from(marker)), false);
  assert.deepEqual(JSON.parse(await fs.readFile(join(p.parent, 'archive', 'manifest.json'))).files, JSON.parse(baseline.manifest).files);
  assert.equal(result.source.tree, tree);
  // A missing excluded blob proves even its size/content is not read.
  git(p.cwd, ['update-index', '--add', '--cacheinfo', '100644', '1'.repeat(40), '.env']);
  const missingExcluded = git(p.cwd, ['write-tree', '--missing-ok']);
  await p.pack(join(p.parent, 'missing-excluded'), missingExcluded);
  assert.equal(await fs.readFile(outside, 'utf8'), marker);
});

test('missing required files, unreviewed source additions, symlinks and wrong executable mode fail before output', async t => {
  const p = await fixture(t);
  for (const name of ['LICENSE', 'bin/contract-watch.js', 'src/report.js', 'docs/HISTORY.md', 'test/fixtures/timeline/inputs.json']) {
    git(p.cwd, ['read-tree', p.tree]); git(p.cwd, ['update-index', '--force-remove', name]);
    await assert.rejects(p.pack(join(p.parent, 'missing'), git(p.cwd, ['write-tree']))); await absent(join(p.parent, 'missing'));
  }
  git(p.cwd, ['read-tree', p.tree]);
  const added = await change(p, 'src/unreviewed.js', marker);
  await assert.rejects(p.pack(join(p.parent, 'added'), added)); await absent(join(p.parent, 'added'));
  git(p.cwd, ['read-tree', p.tree]);
  const blob = git(p.cwd, ['hash-object', '-w', '--stdin'], '../../PRIVATE-external');
  git(p.cwd, ['update-index', '--cacheinfo', '120000', blob, 'LICENSE']);
  await assert.rejects(p.pack(join(p.parent, 'symlink'), git(p.cwd, ['write-tree']))); await absent(join(p.parent, 'symlink'));
  git(p.cwd, ['read-tree', p.tree]); git(p.cwd, ['update-index', '--chmod=-x', 'bin/contract-watch.js']);
  await assert.rejects(p.pack(join(p.parent, 'mode'), git(p.cwd, ['write-tree']))); await absent(join(p.parent, 'mode'));
});

test('allowlist paths, ordering, count and CLI selectors are closed', () => {
  assert.deepEqual(validateList(list), list.files);
  for (const name of ['../LICENSE', '/LICENSE', '.git/config', '.env', 'test/fixtures/.npmrc', 'snapshots/user.json',
    'test/fixtures/history/user.json', 'docs/generated/output.json', 'src/' + 'x'.repeat(100) + '.js', 'src/line\nbreak.js']) {
    assert.throws(() => validateList({ schemaVersion: 1, files: [...list.files, name].sort() }));
  }
  for (const value of [{ ...list, extra: true }, { ...list, schemaVersion: 2 }, { ...list, files: [...list.files].reverse() },
    { ...list, files: [...list.files, list.files.at(-1)] }, { ...list, files: list.files.filter(n => n !== 'LICENSE') },
    { ...list, files: Array(257).fill('LICENSE') }, { ...list, files: null }]) assert.throws(() => validateList(value));
  const maximum = [...list.files, ...Array.from({ length: 256 - list.files.length }, (_, i) => `docs/addition-${i}.md`)].sort();
  assert.equal(validateList({ schemaVersion: 1, files: maximum }).length, 256);
  assert.throws(() => validateList({ schemaVersion: 1, files: [...maximum, 'docs/extra.md'].sort() }));
  for (const args of [[], ['--commit', 'HEAD', '--out', 'x'], ['--tree', 'A'.repeat(40), '--out', 'x'],
    ['--tree', 'a'.repeat(40), '--out', ''], ['--tree', 'a'.repeat(40), '--out', 'x', '--force'],
    ['--commit', 'a'.repeat(40), '--tree', 'b'.repeat(40)], ['--out', 'x', '--tree', 'a'.repeat(40)]]) assert.throws(() => parseArguments(args));
});

test('private metadata and dependency-free lock requirements cannot silently expand packaging', async t => {
  const p = await fixture(t), pkg = JSON.parse(await fs.readFile(join(p.cwd, 'package.json')));
  for (const edit of [v => v.private = false, v => v.dependencies = { private: '1' }, v => v.workspaces = ['../private'],
    v => v.bin['contract-watch'] = '../private']) {
    git(p.cwd, ['read-tree', p.tree]); const value = structuredClone(pkg); edit(value);
    const tree = await change(p, 'package.json', JSON.stringify(value));
    await assert.rejects(p.pack(join(p.parent, 'bad'), tree)); await absent(join(p.parent, 'bad'));
  }
  git(p.cwd, ['read-tree', p.tree]);
  const lock = JSON.parse(await fs.readFile(join(p.cwd, 'package-lock.json'))); lock.packages['node_modules/private'] = {};
  await assert.rejects(p.pack(join(p.parent, 'bad-lock'), await change(p, 'package-lock.json', JSON.stringify(lock))));
  await absent(join(p.parent, 'bad-lock'));
});

test('per-blob and aggregate bytes and tree-entry counts are bounded before output', async t => {
  const p = await fixture(t);
  const exact = await change(p, 'LICENSE', Buffer.alloc(LIMITS.fileBytes, 32));
  await p.pack(join(p.parent, 'exact'), exact);
  const over = await change(p, 'LICENSE', Buffer.alloc(LIMITS.fileBytes + 1, 32));
  await assert.rejects(p.pack(join(p.parent, 'over'), over)); await absent(join(p.parent, 'over'));
  git(p.cwd, ['read-tree', p.tree]);
  const blob = git(p.cwd, ['hash-object', '-w', '--stdin'], Buffer.alloc(LIMITS.fileBytes, 32));
  for (const name of list.files.filter(n => n.startsWith('src/')).slice(0, 17)) git(p.cwd, ['update-index', '--cacheinfo', '100644', blob, name]);
  await assert.rejects(p.pack(join(p.parent, 'total'), git(p.cwd, ['write-tree']))); await absent(join(p.parent, 'total'));
  git(p.cwd, ['read-tree', p.tree]);
  for (let i = list.files.length; i < LIMITS.treeEntries; i++) git(p.cwd, ['update-index', '--add', '--cacheinfo', '100644', blob, 'excluded/' + i]);
  await p.pack(join(p.parent, 'count-exact'), git(p.cwd, ['write-tree']));
  git(p.cwd, ['update-index', '--add', '--cacheinfo', '100644', blob, 'excluded/overflow']);
  await assert.rejects(p.pack(join(p.parent, 'count'), git(p.cwd, ['write-tree']))); await absent(join(p.parent, 'count'));
});

test('output file/directory/symlink collisions preserve existing data and permissions', async t => {
  const p = await fixture(t), file = join(p.parent, 'keep'); await fs.writeFile(file, marker, { mode: 0o400 });
  const directory = join(p.parent, 'existing'); await fs.mkdir(directory); await fs.writeFile(join(directory, 'keep'), marker);
  const alias = join(p.parent, 'alias'); await fs.symlink(directory, alias);
  const before = await fs.stat(file, { bigint: true });
  for (const output of [file, directory, alias]) await assert.rejects(p.pack(output));
  assert.equal(await fs.readFile(file, 'utf8'), marker);
  const after = await fs.stat(file, { bigint: true });
  for (const key of ['dev', 'ino', 'size', 'mode', 'mtimeNs']) assert.equal(after[key], before[key]);
  assert.deepEqual(await fs.readdir(directory), ['keep']); assert.equal(await fs.readFile(join(directory, 'keep'), 'utf8'), marker);
  await assert.rejects(p.pack(join(p.parent, 'missing', 'out'))); await absent(join(p.parent, 'missing'));
});

test('commit selector binds its tree; CLI failures have empty stdout and fixed stderr', async t => {
  const p = await fixture(t);
  // A single synthetic non-published fixture commit, never the project's history.
  const commit = git(p.cwd, ['-c', 'user.name=AntonPopchenko-azur', '-c', 'user.email=popchenkoanton@gmail.com',
    'commit-tree', p.tree, '-m', 'Synthetic packaging test fixture']);
  const result = await p.pack(join(p.parent, 'commit'), commit, 'commit');
  assert.deepEqual(result.source, { kind: 'commit', object: commit, tree: p.tree, commit });
  const cliResult = execFileSync(process.execPath, ['packaging/source-archive.mjs', '--commit', commit,
    '--out', join(p.parent, 'cli-commit')], { cwd: p.cwd, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(cliResult), result);
  const script = fileURLToPath(new URL('../packaging/source-archive.mjs', import.meta.url));
  for (const args of [['--commit', 'PRIVATE', '--out', 'PRIVATE'], ['--tree', 'f'.repeat(40), '--out', join(p.parent, 'none')]]) {
    try { execFileSync(process.execPath, [script, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }); assert.fail('must fail'); }
    catch (e) { assert.equal(e.status, 1); assert.equal(String(e.stdout), ''); assert.equal(String(e.stderr), 'Error [SOURCE_ARCHIVE]: Unable to create the reviewed local source archive.\n'); }
  }
  await absent(join(p.parent, 'none'));
});

test('write failure closes its handle, emits no success and leaves only private owned partial output', async t => {
  const p = await fixture(t), output = join(p.parent, 'partial'), preload = join(p.parent, 'fault.mjs');
  await fs.writeFile(preload, `import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
let opened=0,closed=0;const open=fs.open;fs.open=async(...a)=>{const f=await open(...a);if(String(a[0]).endsWith('/source.tar')){
opened++;const close=f.close.bind(f),write=f.writeFile.bind(f);f.close=async()=>{await close();closed++;};
f.writeFile=async bytes=>{await write(bytes.subarray(0,64));throw Error('PRIVATE_IO');};}return f;};syncBuiltinESMExports();
process.on('exit',()=>{if(opened!==1||closed!==1)throw Error('PRIVATE_HANDLE');});`);
  try { execFileSync(process.execPath, ['--import', preload, 'packaging/source-archive.mjs', '--tree', p.tree, '--out', output],
    { cwd: p.cwd, stdio: ['ignore', 'pipe', 'pipe'] }); assert.fail('must fail'); }
  catch (e) { assert.equal(e.status, 1); assert.equal(String(e.stdout), ''); assert.equal(String(e.stderr), 'Error [SOURCE_ARCHIVE]: Unable to create the reviewed local source archive.\n'); }
  assert.deepEqual(await fs.readdir(output), ['source.tar']);
  const partial = await fs.readFile(join(output, 'source.tar')); assert.equal(partial.length, 64);
  assert.equal((await fs.stat(join(output, 'source.tar'))).mode & 0o777, 0o600);
  await assert.rejects(p.pack(output)); assert.deepEqual(await fs.readFile(join(output, 'source.tar')), partial);
});
