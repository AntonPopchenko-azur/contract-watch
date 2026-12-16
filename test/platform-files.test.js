import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { release } from 'node:os';
import { saveSnapshot, readSnapshot } from '../src/snapshot.js';
import { OwnedOutputs } from '../src/owned-outputs.js';
import { fixture, temporaryDirectory, ROOT } from './helpers/fake-rpc.js';

// Observe the actual temporary filesystem; never infer its name/semantics from
// process.platform. Diagnostics contain no hostnames, paths or environment data.
test('native case aliases preserve no-overwrite publication on this filesystem', async t => {
  const dir = await temporaryDirectory(t);
  const probe = join(dir, 'CaseProbe');
  await fs.writeFile(probe, 'probe', { flag: 'wx', mode: 0o600 });
  const identity = await fs.stat(probe, { bigint: true });
  let alias;
  try { alias = await fs.stat(join(dir, 'caseprobe'), { bigint: true }); }
  catch (error) { assert.equal(error.code, 'ENOENT'); }
  const caseAliases = alias !== undefined;
  if (alias) {
    assert.equal(alias.dev, identity.dev);
    assert.equal(alias.ino, identity.ino);
  }
  const temporaryFs = await fs.statfs(dir, { bigint: true });
  const checkoutFs = await fs.statfs(ROOT, { bigint: true });
  const describe = value => ({ type: String(value.type), blockSize: String(value.bsize) });
  t.diagnostic('platform-evidence ' + JSON.stringify({
    schemaVersion: 1, node: process.version, platform: process.platform,
    architecture: process.arch, kernelRelease: release(),
    effectiveRoot: process.geteuid?.() === 0, umask: process.umask().toString(8),
    temporaryFs: describe(temporaryFs), checkoutFs: describe(checkoutFs), caseAliases
  }));

  const target = join(dir, 'Snapshot.json'), alternate = join(dir, 'snapshot.json');
  const original = fixture(), different = fixture(); different.code = '0x60016000';
  await saveSnapshot(target, original);
  const before = await fs.stat(target, { bigint: true }), bytes = await fs.readFile(target);
  if (caseAliases) {
    await assert.rejects(saveSnapshot(alternate, different), { code: 'FILE_EXISTS' });
    assert.deepEqual(await readSnapshot(alternate), original);
  } else {
    await saveSnapshot(alternate, different);
    assert.deepEqual(await readSnapshot(alternate), different);
    assert.notEqual((await fs.stat(alternate, { bigint: true })).ino, before.ino);
  }
  assert.deepEqual(await fs.readFile(target), bytes);
  const after = await fs.stat(target, { bigint: true });
  for (const key of ['dev', 'ino', 'size', 'mode', 'mtimeNs']) assert.equal(after[key], before[key]);
  assert.deepEqual((await fs.readdir(dir)).sort(), caseAliases
    ? ['CaseProbe', 'Snapshot.json'] : ['CaseProbe', 'Snapshot.json', 'snapshot.json']);
});

test('native same-size hard-link edits survive owned-output rollback with closed handles', async t => {
  const dir = await temporaryDirectory(t), controller = new AbortController();
  const outputs = new OwnedOutputs(controller.signal);
  try {
    const destination = await outputs.mkdir(join(dir, 'outputs'));
    const path = join(destination, 'snapshot.json'), alias = join(dir, 'alias.json');
    await saveSnapshot(path, fixture(), outputs);
    const before = await fs.stat(path, { bigint: true }), original = await fs.readFile(path);
    await fs.link(path, alias);
    const linked = await fs.stat(alias, { bigint: true });
    assert.equal(linked.dev, before.dev); assert.equal(linked.ino, before.ino);
    assert.equal(linked.nlink, 2n);
    const edited = Buffer.from(original.toString('utf8').replace('0x60006000', '0x60016000'));
    assert.equal(edited.length, original.length); assert.notDeepEqual(edited, original);
    await fs.writeFile(alias, edited);
    // Make the metadata distinction reproducible even on coarse timestamp FSs.
    // This is a disposable fixture timestamp, not an artificial commit date.
    await fs.utimes(alias, 946684800, 946684800);
    const modified = await fs.stat(path, { bigint: true });
    assert.equal(modified.ino, before.ino); assert.equal(modified.size, before.size);
    assert.notEqual(modified.mtimeNs, before.mtimeNs);
    controller.abort();
    assert.equal(await outputs.rollback(), false);
    assert.equal(outputs.handles.size, 0);
    assert.deepEqual(await fs.readFile(path), edited);
    assert.deepEqual(await fs.readFile(alias), edited);
    const after = await fs.stat(path, { bigint: true });
    for (const key of ['dev', 'ino', 'size', 'mode', 'mtimeNs', 'nlink']) assert.equal(after[key], modified[key]);
    assert.deepEqual(await fs.readdir(destination), ['snapshot.json']);
    assert.deepEqual((await fs.readdir(dir)).sort(), ['alias.json', 'outputs']);
  } finally { assert.equal(await outputs.close(), true); }
});
