import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { generateHistory, syntheticSnapshot, fixtureOptions, fingerprintHistory, SCENARIOS } from '../bench/history-fixture.js';
import { analyze, parseArguments, runBenchmark } from '../bench/history-performance.mjs';
import { trackReads, measure } from '../bench/history-metrics.js';
import { historyOperation, loadHistory } from '../src/history.js';
import { openHistoryRoot } from '../src/history-files.js';
import { historyTimeline, timelineReport } from '../src/timeline.js';
import { temporaryDirectory, cli } from './helpers/fake-rpc.js';

const execute = promisify(execFile), sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(t,options={}) {
  const parent = await temporaryDirectory(t), directory = join(parent,'PRIVATE_generated');
  const generated = await generateHistory(directory,options); return {parent,directory,generated};
}
async function unchanged(p,action) {
  const before = await fingerprintHistory(p.directory), result = await action();
  assert.deepEqual(await fingerprintHistory(p.directory),before); return result;
}
const verify = directory => historyOperation({operation:'verify',directory});

test('generated v4 data has independent literal values and exact adjacent-code expectations',async t => {
  const p=await fixture(t,{count:2,codeBytes:1}), d=await unchanged(p,()=>historyTimeline(p.directory));
  assert.equal(d.identity.chainId,'115792089237316195423570985008687907853269984665640564039457584007913129639935');
  assert.equal(d.identity.source,'synthetic'); assert.equal(d.identity.snapshotVersion,4);
  assert.deepEqual(d.observations.map(o=>({ordinal:o.ordinal,time:o.capturedAt,number:o.block.number,hash:o.block.hash,code:o.code})),[
    {ordinal:1,time:'2026-12-12T00:00:01.000Z',number:'0x20000000000001',hash:'0x'+'0'.repeat(63)+'1',code:{bytes:1,sha256:'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb'}},
    {ordinal:2,time:'2026-12-12T00:00:02.000Z',number:'0x20000000000002',hash:'0x'+'0'.repeat(63)+'2',code:{bytes:1,sha256:'3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d'}}
  ]);
  assert.deepEqual(d.notices,[]); assert.equal(d.transitions[0].changed,true);
  assert.deepEqual(d.transitions[0].changes.map(c=>c.field),['code']);
  assert.equal(d.transitions[0].implementation.comparison,'comparable'); assert.deepEqual(d.transitions[0].implementation.changes,[]);
  assert.equal(d.observations[0].implementation.code.sha256,'2e7d2c03a9507ae265ecf5b5356885a53393a2029d241394997265a1a25aefc6');
  assert.match(timelineReport(d),/9007199254740993/);
  for (const command of [['history','verify','--dir',p.directory],['history','timeline','--dir',p.directory,'--json']]) {
    const result=await cli(command); assert.equal(result.code,0,result.stderr);
    if (command.includes('timeline')) assert.deepEqual(JSON.parse(result.stdout),d);
  }
});

for(const version of [1,2,3,4]) for(const codeBytes of [0,1]) test(`generated v${version} with ${codeBytes} bytes retains code availability`,async t=>{
  const p=await fixture(t,{version,codeBytes,count:3}), d=await unchanged(p,()=>historyTimeline(p.directory));
  assert.equal(d.committed,3); assert.equal(d.transitions.length,2);
  assert.deepEqual(d.observations.map(o=>o.code.bytes),[codeBytes,codeBytes,codeBytes]);
  assert.ok(d.transitions.every(pair=>pair.changed===(codeBytes!==0)));
  if(version===1) assert.equal(d.observations[0].implementation,null);
  else if(codeBytes===0) { assert.deepEqual(d.observations[0].implementation,{status:'skipped',reason:'NO_TARGET_CODE'}); assert.equal(d.transitions[0].implementation.comparison,'unavailable'); }
  else assert.equal(d.observations[0].implementation.via,'implementation-slot');
});

for(const count of [0,1,2]) test(`generated unknown genesis ${count} retains strict comparison policy`,async t=>{
  const p=await fixture(t,{count,unknownGenesis:true});
  assert.equal((await verify(p.directory)).committed,count);
  await unchanged(p,async()=>{
    if(count===2) await assert.rejects(historyTimeline(p.directory),{code:'GENESIS_UNAVAILABLE'});
    else {const d=await historyTimeline(p.directory);assert.equal(d.identity.genesis.status,'not-recorded');assert.equal(d.transitions.length,0);}
  });
});

test('generated retained header binds original ordinal gaps and index order',async t=>{
  const p=await fixture(t,{count:3,keepLast:2,codeBytes:1}), d=await unchanged(p,()=>historyTimeline(p.directory));
  assert.equal(d.schemaVersion,2); assert.deepEqual(d.retention.ordinals,[1,127,128]);
  assert.deepEqual(d.observations.map(o=>o.ordinal),[1,2,3]);
  assert.deepEqual(d.observations.map(o=>o.block.number),['0x20000000000001','0x2000000000007f','0x20000000000080']);
  assert.equal(d.transitions[0].changed,false); assert.equal(d.transitions[1].changed,true);
  assert.match(timelineReport(d),/Original ordinals for retained prefix: 1, 127, 128/);
  assert.equal((await verify(p.directory)).status,'verified');
});

test('deterministic bytes, private publication and independent no-overwrite source preservation',async t=>{
  const a=await fixture(t,{count:3,pending:2,staged:2}),b=await fixture(t,{count:3,pending:2,staged:2});
  assert.equal(a.generated.contentSha256,b.generated.contentSha256);
  assert.equal((await fs.stat(a.directory)).mode&0o077,0);
  for(const name of await fs.readdir(a.directory)) assert.equal((await fs.stat(join(a.directory,name))).mode&0o077,0);
  await unchanged(a,async()=>{await assert.rejects(generateHistory(a.directory,{}),{code:'EEXIST'});});
  const link=join(a.parent,'link'); await fs.symlink(a.directory,link);
  await unchanged(a,async()=>{await assert.rejects(generateHistory(link,{}),{code:'EEXIST'});});
});

for(const [name,options] of Object.entries({negative:{count:-1},fraction:{count:1.5},tooManyEntries:{count:129},tooManyNames:{count:128,pending:255,staged:1},
  tooMuchCode:{codeBytes:131073},v1Oversize:{version:1,padTo:524289},v4Oversize:{padTo:786433},tooSmallPadding:{padTo:1},unknownOption:{rpc:'PRIVATE'},invalidRetention:{count:2,keepLast:2},invalidVersion:{version:5}})) {
  test(`reject ${name} before generating any directory`,async t=>{
    const parent=await temporaryDirectory(t),directory=join(parent,'PRIVATE_invalid');
    await assert.rejects(generateHistory(directory,options)); assert.deepEqual(await fs.readdir(parent),[]);
  });
}

for(const version of [1,4]) test(`generated v${version} exact snapshot/code limits then one byte over`,async t=>{
  const p=await fixture(t,{version,count:1,codeBytes:131072,padTo:version===1?524288:786432});
  const result=await unchanged(p,()=>analyze(p.directory,'timeline'));
  assert.equal(result.value.observations,1); assert.equal(result.io.maxReadBufferBytes,786433); assert.equal(result.io.openHandles,0);
  const name=(await fs.readdir(p.directory)).find(n=>n.startsWith('snapshot-'));
  assert.equal((await fs.stat(join(p.directory,name))).size,version===1?524288:786432);
  await fs.appendFile(join(p.directory,name),' ');
  await assert.rejects(verify(p.directory),{code:'HISTORY_CORRUPT'});
});

test('128 entries and 512 names bound passes/bytes/handles, excluding pending and stages from pairs',async t=>{
  const p=await fixture(t,{count:128,pending:254,staged:1,codeBytes:1});
  assert.equal(p.generated.names,512);
  const root=await openHistoryRoot(p.directory);
  try {const state=await loadHistory(root);for(const o of state.snapshots.values()) for(const field of ['bytes','canonical','value','code','implementation']) assert.ok(!(field in o));}
  finally {await root.file.close();}
  const verified=await unchanged(p,()=>analyze(p.directory,'verify')),timeline=await unchanged(p,()=>analyze(p.directory,'timeline'));
  assert.equal(verified.value.commandExitCode,1); assert.equal(timeline.value.commandExitCode,0);
  assert.equal(timeline.value.observations,128); assert.equal(timeline.value.transitions,127);
  assert.equal(verified.io.snapshotReads,382); assert.equal(timeline.io.snapshotReads,892);
  assert.equal(verified.io.indexReads,129); assert.equal(timeline.io.indexReads,258);
  assert.equal(verified.io.readBytes,p.generated.snapshotBytes+p.generated.indexBytes);
  const names=(await fs.readdir(p.directory)).filter(n=>n.startsWith('entry-'));
  let committedBytes=0;for(const name of names) committedBytes+=JSON.parse(await fs.readFile(join(p.directory,name),'utf8')).bytes;
  assert.equal(timeline.io.readBytes,2*(p.generated.snapshotBytes+p.generated.indexBytes)+committedBytes);
  for(const r of [verified,timeline]) {assert.equal(r.io.stageReads,0);assert.equal(r.io.openHandles,0);assert.equal(r.io.peakOpenHandles,2);assert.equal(r.io.maxReadBufferBytes,786433);}
  await fs.writeFile(join(p.directory,'.cw-stage-ffffffff-0000-4000-8000-000000000000.tmp'),'');
  await assert.rejects(historyTimeline(p.directory),{code:'HISTORY_LIMIT'});
});

test('corrupt generated pending data fails with closed resources and preserved bytes',async t=>{
  const p=await fixture(t,{count:1,pending:1});
  const entry=JSON.parse(await fs.readFile(join(p.directory,'entry-0001.json'),'utf8'));
  const pending=(await fs.readdir(p.directory)).find(n=>n.startsWith('snapshot-')&&n!==entry.snapshot);
  await fs.writeFile(join(p.directory,pending),'PRIVATE invalid JSON');
  const io=trackReads();
  try {await unchanged(p,async()=>{await assert.rejects(historyTimeline(p.directory),{code:'HISTORY_CORRUPT'});});assert.equal(io.counts.openHandles,0);assert.ok(io.counts.peakOpenHandles<=2);}
  finally{io.stop();}
});

test('fixture audit refuses replacement symlinks without following them',async t=>{
  const p=await fixture(t),path=join(p.directory,'index.json'),backup=join(p.parent,'PRIVATE_backup');
  await fs.rename(path,backup);await fs.symlink(backup,path);
  await assert.rejects(fingerprintHistory(p.directory),{code:'HISTORY_CORRUPT'});
  assert.ok((await fs.readFile(backup,'utf8')).includes('contract-watch-history'));
});

test('measurement records real quantities without portable timing or heap thresholds',async()=>{
  const r=await measure(async()=>42);assert.equal(r.value,42);assert.ok(r.elapsedMs>=0);assert.ok(r.peakRssBytes>0);
  for(const k of ['rss','heapTotal','heapUsed','external','arrayBuffers']) assert.ok(r.memory.sampledMax[k]>=r.memory.before[k]);
  await assert.rejects(measure(async()=>{throw Error('controlled');}),/controlled/);
});

test('closed harness arguments enforce finite scenarios and at most three repetitions',()=>{
  for(const name of Object.keys(SCENARIOS)) assert.equal(parseArguments(['--scenario',name,'--out-dir','./new','--runs','3']).runs,3);
  for(const args of [[],['--scenario','PRIVATE'],['--scenario','small-1','--out-dir','x','--runs','0'],['--scenario','small-1','--out-dir','x','--runs','4'],
    ['--scenario','small-1','--out-dir','x','--runs','01'],['--scenario','small-1','--out-dir','x','--rpc','PRIVATE'],['--scenario','small-1','--out-dir','x','--scenario','small-16']]) assert.throws(()=>parseArguments(args));
  assert.throws(()=>fixtureOptions({count:Infinity}));assert.throws(()=>syntheticSnapshot(640,{}));
  assert.throws(()=>fixtureOptions(JSON.parse('{"__proto__":{}}')));assert.throws(()=>fixtureOptions({toString:1}));
});

test('isolated end-to-end harness records command status, matching CLI digest and source audit',async t=>{
  const parent=await temporaryDirectory(t),directory=join(parent,'PRIVATE_run');
  const r=await runBenchmark({scenario:'small-1',directory,runs:1});
  assert.equal(r.status,'success');assert.equal(r.sourcePreserved,true);assert.deepEqual(r.phases.map(p=>p.operation),['generate','verify','timeline','audit']);
  assert.equal(r.resultsChecked,true);
  assert.ok(!JSON.stringify(r).includes('PRIVATE'));
  const cliResult=await cli(['history','timeline','--dir',directory,'--json']);
  assert.equal(sha(cliResult.stdout),r.phases[2].value.outputSha256);
  const failed=await runBenchmark({scenario:'small-1',directory,runs:1});
  assert.equal(failed.status,'failed');assert.deepEqual(failed.phases,[{operation:'generate',error:'BENCH_PHASE_FAILED'}]);
  await unchanged({directory},async()=>{
    const result=await execute(process.execPath,['bench/history-performance.mjs','--scenario','small-1','--out-dir',directory]).catch(e=>e);
    assert.equal(result.code,1);assert.equal(JSON.parse(result.stdout).status,'failed');assert.equal(result.stderr,'');
  });
});

test('cancelled benchmark starts no phase and leaves caller directories untouched',async t=>{
  const parent=await temporaryDirectory(t),directory=join(parent,'PRIVATE_cancelled'),controller=new AbortController();controller.abort();
  const result=await runBenchmark({scenario:'small-1',directory,signal:controller.signal});
  assert.equal(result.status,'failed');assert.deepEqual(result.phases,[{operation:'generate',error:'BENCH_PHASE_FAILED'}]);
  assert.deepEqual(await fs.readdir(parent),[]);
});

test('analysis uses no network, RPC/env discovery or writes',async t=>{
  const p=await fixture(t,{count:2}),http=await import('node:http'),https=await import('node:https'),net=await import('node:net');
  const {syncBuiltinESMExports}=await import('node:module'),saved={fetch:globalThis.fetch,env:process.env,http:http.default.request,https:https.default.request,connect:net.Socket.prototype.connect};
  const writes=['writeFile','appendFile','mkdir','rename','unlink','chmod','utimes','link','symlink','truncate','rm'];
  const original=Object.fromEntries(writes.map(k=>[k,fs[k]])); const no=()=>{throw Error('PRIVATE forbidden');};
  try {
    globalThis.fetch=http.default.request=https.default.request=net.Socket.prototype.connect=no;
    process.env=new Proxy(saved.env,{get(target,key){if(/RPC|SECRET|API_KEY/.test(String(key)))no();return Reflect.get(target,key);}});
    for(const k of writes)fs[k]=no;syncBuiltinESMExports();
    for(const op of ['verify','timeline'])assert.equal((await analyze(p.directory,op)).io.openHandles,0);
  } finally {globalThis.fetch=saved.fetch;process.env=saved.env;http.default.request=saved.http;https.default.request=saved.https;net.Socket.prototype.connect=saved.connect;Object.assign(fs,original);syncBuiltinESMExports();}
  assert.deepEqual(await fingerprintHistory(p.directory),Object.fromEntries(Object.entries(p.generated).filter(([key])=>key!=='options')));
});

for(const fault of ['read','close'])test(`analysis ${fault} failure closes handles, restores instrumentation and preserves sources`,async t=>{
  const p=await fixture(t),open=fs.open,{syncBuiltinESMExports}=await import('node:module'),active=new Set();
  const before=await fingerprintHistory(p.directory);
  fs.open=async function(path,...args){
    const f=await open.call(this,path,...args);active.add(f);const close=f.close.bind(f),target=String(path).includes('/snapshot-');
    if(target&&fault==='read')f.read=async()=>{throw Error('PRIVATE read failure');};
    f.close=async()=>{try{await close();if(target&&fault==='close')throw Error('PRIVATE close failure');}finally{if(f.fd===-1)active.delete(f);}};
    return f;
  };syncBuiltinESMExports();
  try {await assert.rejects(analyze(p.directory,'timeline'),{code:'HISTORY_CORRUPT'});assert.equal(active.size,0);}
  finally {fs.open=open;syncBuiltinESMExports();}
  assert.deepEqual(await fingerprintHistory(p.directory),before);
});
