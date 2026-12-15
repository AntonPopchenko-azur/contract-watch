import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { syncBuiltinESMExports } from 'node:module';
import { corpusCases,control,seedGenerator,MAX_CASES,MAX_CASE_BYTES,MAX_TOTAL_BYTES } from '../fuzz/protocol-cases.js';
import { evaluateCase,probeCase,comparison,digest,oracleEncoding } from '../fuzz/protocol-runner.js';
import { minimizeCase,applyReduction,preservesOracle,MAX_ATTEMPTS,MAX_PROBES,MAX_PROBED_BYTES } from '../fuzz/minimize.js';
import { parseArguments,runCorpus } from '../fuzz/protocol-corpus.mjs';
import { temporaryDirectory,cli,fakeRpc,protocolResult,ADDRESS } from './helpers/fake-rpc.js';
import { preserved } from './helpers/history-fixture.js';
const manifests=JSON.parse(await fs.readFile(new URL('./fixtures/protocol-corpus/manifests.json',import.meta.url),'utf8'));
const get=id=>{for(const c of corpusCases())if(c.id===id)return c;throw Error('Missing case');};
const execute=promisify(execFile);

for(const seed of Object.keys(manifests))test(`bounded generated corpus seed ${seed}`,async t=>{
  let count=0,bytes=0,accepted=0,rejected=0;
  for(const c of corpusCases(seed)) {
    count++;bytes+=c.bytes.length;if(c.expected.status==='accept')accepted++;else rejected++;
    await t.test(c.id,async()=>{
      const result=await evaluateCase(c);
      assert.equal(result.matched,true,JSON.stringify(result));assert.ok(c.bytes.length<=MAX_CASE_BYTES);
    });
  }
  assert.equal(count,manifests[seed].count);assert.equal(bytes,manifests[seed].bytes);
  assert.equal(accepted,manifests[seed].accepted);assert.equal(rejected,manifests[seed].rejected);
  assert.ok(count<=MAX_CASES);assert.ok(bytes<=MAX_TOTAL_BYTES);
});

test('seeded generation and oracle fingerprints match reviewed manifests without clocks/randomness',async()=>{
  const random=Math.random,now=Date.now;Math.random=Date.now=()=>{throw Error('nondeterministic source');};
  try {
    for(const seed of Object.keys(manifests)) {
      const first=await runCorpus({seed,list:true}),second=await runCorpus({seed,list:true});
      assert.deepEqual(second,first);assert.equal(first.manifestSha256,manifests[seed].sha256);
      assert.equal(new Set(first.cases.map(c=>c.id)).size,360);
    }
    const a=seedGenerator('00000001');assert.deepEqual([a(),a(),a()],[1015568748,1586005467,2165703038]);
  }finally{Math.random=random;Date.now=now;}
  assert.notEqual(digest(oracleEncoding(-0)),digest(oracleEncoding(0)));
  assert.notEqual(digest(oracleEncoding(Infinity)),digest(oracleEncoding(null)));
  assert.notEqual(digest(oracleEncoding('1')),digest(oracleEncoding(1)));
});

test('independent snapshot controls retain raw state, large integers, provenance and absence',async()=>{
  const one=await probeCase(get('snapshot/v1/control'));assert.equal(one.status,'accept');
  assert.equal(one.value.chainId,'9007199254740993');assert.equal(one.value.block.number,'0x20000000000001');
  assert.equal(one.value.slots.implementation,'0x0100000000000000000000002222222222222222222222222222222222222222');
  assert.equal(one.value.code,'0x');assert.ok(!Object.hasOwn(one.value,'implementation'));
  assert.equal((await probeCase(get('snapshot/v2/empty-implementation'))).value.implementation.status,'no-code');
  assert.deepEqual((await probeCase(get('snapshot/v3/control'))).value.implementation,{status:'not-recorded'});
  const four=(await probeCase(get('snapshot/v4/control'))).value;
  assert.equal(four.implementation.via,'beacon');assert.equal(four.implementation.raw,'0x0000000000000000000000002222222222222222222222222222222222222222');
  assert.equal(four.genesis.hash,'0x'+'cd'.repeat(32));
  const unknown=(await probeCase(get('snapshot/v4/unknown-migrated'))).value;
  assert.deepEqual(unknown.genesis,{status:'not-recorded'});assert.deepEqual(unknown.migration,{fromVersion:1});
  const changed=control(1);changed.source='PRIVATE';assert.equal(control(1).source,'synthetic');
});

test('syntax, strict policy and protocol validity are different oracles',async()=>{
  const duplicate=await evaluateCase(get('json/duplicate-escaped'));assert.equal(duplicate.syntax,'valid');assert.equal(duplicate.actual.status,'reject');
  const badSnapshot=await evaluateCase(get('snapshot/v2/chain-number'));assert.equal(badSnapshot.syntax,'valid');assert.equal(badSnapshot.actual.code,'SNAPSHOT');
  assert.equal((await evaluateCase(get('json/escaped-lone-surrogate'))).actual.status,'accept');
  assert.equal((await evaluateCase(get('quantity/uppercase'))).actual.status,'accept');
  assert.equal((await evaluateCase(get('snapshot/v2/block-uppercase'))).actual.status,'reject');
  assert.equal((await evaluateCase(get('rpc/null-result'))).actual.status,'accept');
});

test('matching cases are not reported as discovered regressions or minimized',async()=>{
  const c=get('json/duplicate-escaped'),r=await minimizeCase(c);
  assert.equal(r.status,'not-needed');assert.equal(r.probes,1);assert.deepEqual(r.steps,[]);
  assert.equal((await minimizeCase(get('file/v4/over'))).status,'ineligible');
  assert.equal((await minimizeCase(get('rpc/wrong-id'))).status,'ineligible');
  assert.equal((await minimizeCase(get('data/max'))).status,'ineligible');
});

// These injected broken probes test the reducer; they are NOT product findings.
for(const [id,expectedHex]of [['json/utf8-ff','ff'],['json/truncated',''],['snapshot/v2/missing-code',null],['json/duplicate-nested',null],['json/depth-8',null]]) {
  test(`bounded reproducible reduction under an explicitly injected broken probe: ${id}`,async()=>{
    const c=get(id),broken=async()=>({status:'accept',value:null}),first=await minimizeCase(c,broken),second=await minimizeCase(c,broken);
    assert.deepEqual(second,first);assert.equal(first.status,'reduced');assert.ok(first.bytes<c.bytes.length);
    assert.ok(first.attempts<=MAX_ATTEMPTS);assert.ok(first.probes<=MAX_PROBES);assert.ok(first.probedBytes<=MAX_PROBED_BYTES);
    const reduced=applyReduction(c.bytes,first.steps);assert.equal(digest(reduced),first.sha256);assert.ok(preservesOracle(c,reduced));
    assert.equal(comparison(c,await broken(c,reduced)),first.signature);
    if(expectedHex!==null)assert.equal(reduced.toString('hex'),expectedHex);
  });
}

test('reduction preserves its oracle and failure signature, and never upgrades ordinary JSON to invalid UTF-8',async()=>{
  const missing=get('snapshot/v2/missing-implementation');
  assert.equal(preservesOracle(missing,Buffer.from('{"schemaVersion":1}')),false);
  assert.equal(preservesOracle(missing,Buffer.from('{"schemaVersion":2}')),true);
  assert.equal(preservesOracle(get('json/truncated'),Buffer.from([255])),false);
  assert.equal(preservesOracle(get('json/duplicate-escaped'),Buffer.from('{"a":1}')),false);
  assert.equal(preservesOracle(get('json/depth-8'),Buffer.from('[[[[[[0]]]]]]')),false);
  const c=get('json/utf8-ff'),probe=async(_c,bytes)=>bytes.length>1?{status:'accept',value:null}:{status:'unexpected-error'};
  const r=await minimizeCase(c,probe),reduced=applyReduction(c.bytes,r.steps);
  assert.ok(reduced.length>1);assert.equal(comparison(c,await probe(c,reduced)),'status:accept');
  const valid=get('json/brackets-in-string');
  const wrong=await minimizeCase(valid,async()=>({status:'accept',value:'wrong'}));
  assert.equal(wrong.signature,'value');assert.ok(preservesOracle(valid,applyReduction(valid.bytes,wrong.steps)));
});

test('minimizer limits and malformed recipes fail deterministically without evaluating arbitrary expressions',async()=>{
  const c={...get('json/truncated'),bytes:Buffer.from(' '.repeat(4000)+'{')};
  let calls=0;const r=await minimizeCase(c,async(_c,bytes)=>{calls++;return bytes.length===4001?{status:'accept',value:null}:{status:'reject',code:'HISTORY_CORRUPT'};});
  assert.ok(calls<=128);assert.ok(r.attempts<=256);assert.ok(r.probedBytes<=524288);assert.equal(r.status,'unchanged');assert.equal(r.bytes,4001);assert.equal(r.budgetExhausted,true);
  for(const steps of [[{kind:'delete',offset:-1,length:1}],[{kind:'delete',offset:0,length:9}],[{kind:'delete',offset:0,length:0}],
    [{kind:'drop-key',index:0}],[{kind:'expression',value:'PRIVATE'}],Array.from({length:257},()=>({kind:'compact'}))])assert.throws(()=>applyReduction(Buffer.from('[]'),steps));
});

test('temporary file probes close descriptors and remove only their own fresh roots on acceptance/rejection',async()=>{
  const original={mkdtemp:fs.mkdtemp,open:fs.open},roots=[],handles=new Set();
  fs.mkdtemp=async(...args)=>{const p=await original.mkdtemp(...args);roots.push(p);return p;};
  fs.open=async(...args)=>{const h=await original.open(...args);handles.add(h);return h;};syncBuiltinESMExports();
  try {
    for(const id of ['file/v1/limit','file/v1/over','file/v4/limit','file/v4/over'])assert.equal((await evaluateCase(get(id))).matched,true);
    assert.equal(roots.length,4);assert.ok([...handles].every(h=>h.fd===-1));
    for(const path of roots)await assert.rejects(fs.stat(path),{code:'ENOENT'});
  }finally{Object.assign(fs,original);syncBuiltinESMExports();}
});

test('strict RPC settles after client close and drains loopback servers on malformed/oversize responses',async()=>{
  const request=http.request,close=http.Server.prototype.close,requests=[];
  http.request=(...args)=>{const req=request(...args);requests.push(req);return req;};
  http.Server.prototype.close=function(...args){assert.ok(requests.every(req=>req.closed));return close.apply(this,args);};
  try {
    for(const id of ['rpc/control','rpc/duplicate','rpc/utf8','rpc/body-over','rpc/body-over-chunked'])assert.equal((await evaluateCase(get(id))).matched,true);
    assert.equal(requests.length,5);assert.ok(requests.every(req=>req.closed));
  }finally{http.request=request;http.Server.prototype.close=close;}
});

for(const id of ['json/utf8-ff','json/duplicate-escaped','json/depth-7','snapshot/v4/genesis-zero','snapshot/v3/from-two-missing-conflict','file/v1/over'])test(`export CLI safely rejects corpus ${id} with preserved source and empty stdout`,async t=>{
  const dir=await temporaryDirectory(t),path=join(dir,'PRIVATE_input.json');await fs.writeFile(path,get(id).bytes,{mode:0o400});
  const result=await preserved(dir,()=>cli(['export',path,'--format','html']));
  assert.equal(result.code,1);assert.equal(result.stdout,'');assert.match(result.stderr,/^Error \[EXPORT_INPUT\]: [^\n]+\n$/);assert.doesNotMatch(result.stderr,/PRIVATE|127\.0\.0\.1|at .*\.js/);
});

for(const [name,method,bad]of [['quantity','eth_chainId','0x00'],['code','eth_getCode','0x0'],['word','eth_getStorageAt','0x00'],['header','eth_getBlockByNumber',{number:'0x064',hash:'0x'+'ab'.repeat(32)}]])test(`malformed capture ${name} never saves a partial success`,async t=>{
  const dir=await temporaryDirectory(t),output=join(dir,'PRIVATE_output.json');
  const fake=await fakeRpc(t,request=>({result:request.method===method?bad:protocolResult(request)}));
  const result=await cli(['snapshot','--rpc',fake.url+'/PRIVATE','--address',ADDRESS,'--chain-id','1','--out',output]);
  assert.equal(result.code,1);assert.equal(result.stdout,'');assert.match(result.stderr,/^Error \[RPC_DATA\]: [^\n]+\n$/);assert.doesNotMatch(result.stderr,/PRIVATE|127\.0\.0\.1/);
  assert.deepEqual(await fs.readdir(dir),[]);
});

test('closed corpus CLI validates arguments and replays only the named case without raw data',async()=>{
  for(const args of [['--seed','xyz'],['--seed','C0FFEE42'],['--seed','c0ffee42','--seed','00000001'],['--case'],['--rpc','PRIVATE'],['--minimize'],['--list','--case','json/null']])assert.throws(()=>parseArguments(args));
  await assert.rejects(runCorpus({case:'missing/case'}));
  const replay=await execute(process.execPath,['fuzz/protocol-corpus.mjs','--seed','c0ffee42','--case','json/duplicate-escaped','--minimize']);
  assert.equal(replay.stderr,'');const r=JSON.parse(replay.stdout);assert.equal(r.count,1);assert.equal(r.status,'passed');assert.equal(r.reduction.status,'not-needed');
  assert.doesNotMatch(replay.stdout,/PRIVATE|\\u0061|127\.0\.0\.1|stack/);
  const bad=await execute(process.execPath,['fuzz/protocol-corpus.mjs','--case','PRIVATE']).catch(e=>e);
  assert.equal(bad.code,1);assert.equal(bad.stdout,'');assert.doesNotMatch(bad.stderr,/PRIVATE|at .*\.js/);
});
