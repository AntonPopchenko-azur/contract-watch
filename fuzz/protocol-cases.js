import { readFileSync } from 'node:fs';

export const DEFAULT_SEED = 'c0ffee42';
export const MAX_CASES = 512, MAX_CASE_BYTES = 1024*1024+1, MAX_TOTAL_BYTES = 32*1024*1024;
const controls = JSON.parse(readFileSync(new URL('../test/fixtures/protocol-corpus/controls.json',import.meta.url),'utf8'));
const clone = value => structuredClone(value), encoded = value => Buffer.from(JSON.stringify(value,null,2)+'\n');
const zero = '0x'+'00'.repeat(32), addr = '0x'+'22'.repeat(20), word = '0x'+'00'.repeat(12)+'22'.repeat(20);
const max = '115792089237316195423570985008687907853269984665640564039457584007913129639935';
const accept = value => ({status:'accept',value}), reject = code => ({status:'reject',code});
export function control(version) { return clone(controls['v'+version]); }
export function seedGenerator(seed) {
  if(typeof seed!=='string'||! /^[0-9a-f]{8}$/.test(seed))throw Error('CORPUS_SEED');
  let state=Number.parseInt(seed,16);
  return () => (state=(Math.imul(state,1664525)+1013904223)>>>0);
}
function item(id,surface,input,expected,syntax='valid',guard='same-value') {
  return {id,surface,bytes:Buffer.isBuffer(input)?input:Buffer.from(input),expected,syntax,guard};
}
function scalar(id,surface,value,expected) {return item(`${surface}/${id}`,surface,encoded(value),expected);}
function snapshot(id,value,valid=true) {return item('snapshot/'+id,'snapshot',encoded(value),valid?accept(clone(value)):reject('SNAPSHOT'));}

function* generate(seed) {
  const next=seedGenerator(seed);
  const jsonValid=[['null','null',null],['false','false',false],['zero','0',0],['negative-zero','-0',-0],
    ['fraction','-12.5e2',-1250],['overflow-number','1e400',Infinity],['escaped-control','"a\\tb"','a\tb'],
    ['surrogate-pair','"\\ud83d\\ude00"','😀'],['escaped-lone-surrogate','"\\ud800"','\ud800'],
    ['utf8','"Київ 東京"','Київ 東京'],['markup-string','"<script>&amp;`[]()"','<script>&amp;`[]()'],
    ['brackets-in-string','{"x":"[{}]\\\"\\\\"}',{x:'[{}]"\\'}],['same-key-separate-objects','[{"a":0},{"a":1}]',[{a:0},{a:1}]],
    ['prototype-key','{"__proto__":{"x":1}}',Object.fromEntries([['__proto__',{x:1}]])]];
  for(const [id,raw,value]of jsonValid)yield item('json/'+id,'json',raw,accept(value));
  for(const [id,raw]of [['empty',''],['truncated','{"x":'],['trailing','null true'],['trailing-comma','[1,]'],['comment','/*x*/null'],
    ['raw-control','"a\nb"'],['bad-escape','"\\x41"'],['short-escape','"\\u123"'],['plus','+1'],['leading-zero','01'],['nan','NaN'],['infinity','Infinity'],
    ['missing-fraction','1.'],['missing-exponent','1e'],['mismatched','{]'],['unclosed-string','"x'],['bom','\ufeffnull']]) {
    yield item('json/'+id,'json',raw,reject('HISTORY_CORRUPT'),'invalid','invalid-json');
  }
  for(const [id,bytes]of [['ff',[255]],['continuation',[128]],['overlong',[192,175]],['truncated-2',[194]],['truncated-3',[226,130]],
    ['surrogate',[237,160,128]],['above-unicode',[244,144,128,128]],['invalid-continuation',[226,40,161]]]) {
    yield item('json/utf8-'+id,'json',Buffer.from([32,34,...bytes,34,32]),reject('HISTORY_CORRUPT'),'invalid','invalid-utf8');
  }
  for(const n of [5,6,7,8]) {
    const raw='['.repeat(n)+'0'+']'.repeat(n);let value=0;for(let i=0;i<n;i++)value=[value];
    yield item('json/depth-'+n,'json',raw,n<=6?accept(value):reject('HISTORY_CORRUPT'),'valid',n<=6?'same-value':'deep');
  }
  for(const [id,raw]of [['plain','{"a":0,"a":1}'],['escaped','{"a":0,"\\u0061":1}'],['nested','{"outer":{"a":0,"\\u0061":1}}']]) {
    yield item('json/duplicate-'+id,'json',raw,reject('HISTORY_CORRUPT'),'valid',{duplicate:id==='plain'?'{"a":0,"a":1}':'{"a":0,"\\u0061":1}'});
  }
  for(let i=0;i<16;i++) {
    const key='k'+next().toString(16),raw=`{"${key}":0,"\\u006b${key.slice(1)}":1}`;
    yield item('json/seeded-duplicate-'+i,'json',raw,reject('HISTORY_CORRUPT'),'valid',{duplicate:raw});
  }
  for(const version of [1,2,3,4]) {
    const base=control(version);yield snapshot(`v${version}/control`,base);
    const changes=[['source',v=>v.source='PRIVATE'],['version-type',v=>v.schemaVersion=String(version)],['version-zero',v=>v.schemaVersion=0],['version-future',v=>v.schemaVersion=5],
      ['chain-zero',v=>v.chainId='0'],['chain-number',v=>v.chainId=9007199254740992],['chain-leading-zero',v=>v.chainId='01'],['chain-overflow',v=>v.chainId=(BigInt(max)+1n).toString()],
      ['block-leading-zero',v=>v.block.number='0x01'],['block-overflow',v=>v.block.number='0x1'+'0'.repeat(64)],['block-uppercase',v=>v.block.number='0xAB'],
      ['hash-short',v=>v.block.hash='0x00'],['hash-uppercase',v=>v.block.hash='0x'+'AB'.repeat(32)],['address-short',v=>v.address='0x11'],['address-uppercase',v=>v.address='0x'+'AB'.repeat(20)],
      ['date-invalid',v=>v.capturedAt='2026-02-30T00:00:00.000Z'],['date-offset',v=>v.capturedAt='2026-12-15T00:00:00+00:00'],['code-odd',v=>v.code='0x0'],
      ['code-uppercase',v=>v.code='0xAB'],['slot-short',v=>v.slots.admin='0x00'],['slot-uppercase',v=>v.slots.admin='0x'+'AB'.repeat(32)],
      ['extra-top',v=>v.PRIVATE='secret'],['extra-block',v=>v.block.PRIVATE=1],['extra-slots',v=>v.slots.PRIVATE=zero]];
    for(const [id,mutate]of changes){const v=clone(base);mutate(v);yield snapshot(`v${version}/${id}`,v,false);}
    for(const key of Object.keys(base)){
      const v=clone(base);delete v[key];const c=snapshot(`v${version}/missing-${key.toLowerCase()}`,v,false);
      c.guard={missing:key,...(['implementation','migration','genesis'].includes(key)?{version}: {})};yield c;
    }
    const large=clone(base);large.chainId=max;large.block.number='0x'+'f'.repeat(64);yield snapshot(`v${version}/uint256-max`,large);
    for(let i=0;i<4;i++) {
      const entries=Object.entries(base);for(let j=entries.length-1;j>0;j--){const k=next()%(j+1);[entries[k],entries[j]]=[entries[j],entries[k]];}
      const raw=' \t'+JSON.stringify(Object.fromEntries(entries),null,(next()%3)+1)+'\r\n';
      yield item(`snapshot/v${version}/seeded-layout-${i}`,'snapshot',raw,accept(clone(base)));
    }
    const raw=JSON.stringify(base),duplicate=raw.replace('{','{"source":"rpc",');
    yield item(`snapshot/v${version}/duplicate-source`,'snapshot',duplicate,reject('SNAPSHOT'),'valid','same-bytes');
  }
  // Cross-field mutations have explicit expectations, not "every mutation rejects".
  const variants=[];
  const add=(id,version,mutate,valid)=>{const v=control(version);mutate(v);variants.push([id,v,valid]);};
  add('v1/extra-implementation',1,v=>v.implementation={status:'not-recorded'},false);
  add('v2/rpc-label',2,v=>v.source='rpc',true);
  add('v2/empty-implementation',2,v=>{v.implementation.status='no-code';v.implementation.code='0x';},true);
  add('v2/status-code-conflict',2,v=>v.implementation.status='no-code',false);
  add('v2/address-conflict',2,v=>v.implementation.address=v.address,false);
  add('v2/wrong-provenance',2,v=>v.implementation.via='beacon',false);
  add('v2/not-recorded',2,v=>v.implementation={status:'not-recorded'},false);
  add('v3/from-two-retains-observation',3,v=>{v.implementation=control(2).implementation;v.slots=control(2).slots;v.code='0x60';v.migration.fromVersion=2;},true);
  add('v3/from-one-recorded-conflict',3,v=>{v.implementation=control(2).implementation;v.code='0x60';v.slots=control(2).slots;},false);
  add('v3/from-two-missing-conflict',3,v=>v.migration.fromVersion=2,false);
  add('v3/invalid-origin',3,v=>v.migration.fromVersion=3,false);
  add('v4/not-recorded-implementation',4,v=>v.implementation={status:'not-recorded'},true);
  add('v4/genesis-zero',4,v=>v.genesis.hash=zero,false);
  add('v4/block-zero-match',4,v=>{v.block.number='0x0';v.block.hash=v.genesis.hash;},true);
  add('v4/block-zero-conflict',4,v=>v.block.number='0x0',false);
  add('v4/observed-with-migration',4,v=>v.migration={fromVersion:2},false);
  add('v4/unknown-migrated',4,v=>{v.genesis={status:'not-recorded'};v.migration={fromVersion:1};v.implementation={status:'not-recorded'};},true);
  add('v4/unknown-no-migration',4,v=>v.genesis={status:'not-recorded'},false);
  add('v4/unknown-extra-hash',4,v=>{v.genesis.status='not-recorded';v.migration={fromVersion:2};},false);
  add('v4/beacon-raw-padding',4,v=>v.implementation.raw='0x01'+word.slice(4),false);
  add('v4/beacon-raw-address',4,v=>v.implementation.address=v.address,false);
  add('v4/beacon-conflict',4,v=>v.implementation.beacon=addr,false);
  add('v4/beacon-observed',4,v=>{v.implementation.status='observed';v.implementation.code='0x60';},true);
  for(const reason of ['NO_TARGET_CODE','NONCANONICAL_SLOT','AMBIGUOUS_SLOTS','EMPTY_SLOTS']) {
    add('v2/skip-'+reason.toLowerCase(),2,v=>{v.implementation={status:'skipped',reason};if(reason==='NO_TARGET_CODE')v.code='0x';if(reason==='NONCANONICAL_SLOT')v.slots.admin='0x01'+zero.slice(4);if(reason==='AMBIGUOUS_SLOTS')v.slots.beacon=word;if(reason==='EMPTY_SLOTS')v.slots.implementation=zero;},true);
    add('v2/false-skip-'+reason.toLowerCase(),2,v=>v.implementation={status:'skipped',reason},false);
  }
  for(const [id,value,valid]of variants)yield snapshot(id,value,valid);
  for(const version of [1,2,3,4]) {
    const v=control(version);v.code='0x'+'60'.repeat(131072);
    if(version>1){v.slots=control(2).slots;v.implementation={...control(2).implementation,code:'0x'+'61'.repeat(131072)};if(version===3)v.migration.fromVersion=2;}
    yield snapshot(`v${version}/code-limit`,v);
    const over=clone(v);over.code+='60';yield snapshot(`v${version}/target-code-over`,over,false);
    if(version>1){const over=clone(v);over.implementation.code+='61';yield snapshot(`v${version}/implementation-code-over`,over,false);}
    const raw=encoded(v),limit=version===1?524288:786432;
    yield item(`file/v${version}/limit`,'export-file',Buffer.concat([raw,Buffer.alloc(limit-raw.length,32)]),{status:'accept'});
    yield item(`file/v${version}/over`,'export-file',Buffer.concat([raw,Buffer.alloc(limit+1-raw.length,32)]),reject('EXPORT_INPUT'));
  }
  for(const [id,value,result]of [['zero','0x0','0x0'],['max','0x'+'f'.repeat(64),'0x'+'f'.repeat(64)],['uppercase','0xAB','0xab'],['above-safe','0x20000000000001','0x20000000000001']])yield scalar(id,'quantity',value,accept(result));
  for(const [id,value]of [['empty','0x'],['leading-zero','0x00'],['overflow','0x1'+'0'.repeat(64)],['prefix','0X1'],['sign','-0x1'],['space',' 0x1'],['number',1],['null',null]])yield scalar(id,'quantity',value,reject('RPC_DATA'));
  for(const [id,value,result]of [['one','1','1'],['max',max,max],['hex-padded','0x0001','1'],['hex-uppercase','0xAB','171']])yield scalar(id,'chain',value,accept(result));
  for(const [id,value]of [['zero','0'],['overflow',(BigInt(max)+1n).toString()],['leading-zero','01'],['exponent','1e3'],['number',1]])yield scalar(id,'chain',value,reject('CHAIN_ID'));
  for(const [id,value,result]of [['empty','0x','0x'],['uppercase','0xAB','0xab'],['max','0x'+'ff'.repeat(131072),'0x'+'ff'.repeat(131072)]])yield scalar(id,'data',value,accept(result));
  for(const [id,value]of [['odd','0x0'],['nonhex','0xgg'],['overflow','0x'+'ff'.repeat(131073)],['array',[]]])yield scalar(id,'data',value,reject('RPC_DATA'));
  for(const n of [0,31,32,33])yield scalar('bytes-'+n,'word','0x'+'ab'.repeat(n),n===32?accept('0x'+'ab'.repeat(32)):reject('RPC_DATA'));
  for(let i=0;i<8;i++) {
    const hex=Array.from({length:8},()=>next().toString(16).padStart(8,'0')).join(''),q=BigInt('0x'+hex).toString(16);
    yield scalar('seeded-'+i,'quantity','0x'+q.toUpperCase(),accept('0x'+q));
    yield scalar('seeded-leading-zero-'+i,'quantity','0x0'+q,reject('RPC_DATA'));
    yield scalar('seeded-'+i,'word','0x'+hex.toUpperCase(),accept('0x'+hex));
    yield scalar('seeded-odd-'+i,'data','0x'+hex+'f',reject('RPC_DATA'));
  }
  yield scalar('canonical','beacon',word,accept({raw:word,implementation:addr}));
  yield scalar('uppercase','beacon','0x'+'00'.repeat(12)+'AB'.repeat(20),accept({raw:'0x'+'00'.repeat(12)+'ab'.repeat(20),implementation:'0x'+'ab'.repeat(20)}));
  for(const [id,value]of [['zero',zero],['padding','0x01'+word.slice(4)],['short',word.slice(0,-2)],['trailing',word+'00'],['object',{}]])yield scalar(id,'beacon',value,reject('BEACON_RESULT'));
  const envelope=(extra={})=>({jsonrpc:'2.0',id:1,result:'0x1',...extra});
  for(const [id,body,expected]of [['control',envelope(),accept('0x1')],['null-result',envelope({result:null}),accept(null)],['extra-member',envelope({extra:1}),accept('0x1')],
    ['wrong-id',envelope({id:'1'}),reject('RPC_ENVELOPE')],['wrong-version',envelope({jsonrpc:'1.0'}),reject('RPC_ENVELOPE')],['both',envelope({error:{code:-32000,message:'PRIVATE'}}),reject('RPC_ENVELOPE')],
    ['neither',{jsonrpc:'2.0',id:1},reject('RPC_ENVELOPE')],['array',[envelope()],reject('RPC_ENVELOPE')],['remote',{jsonrpc:'2.0',id:1,error:{code:-32000,message:'PRIVATE'}},reject('RPC_REMOTE')]])yield item('rpc/'+id,'rpc-envelope',encoded(body),expected);
  for(const [id,raw,syntax]of [['duplicate','{"jsonrpc":"2.0","id":1,"\\u0069d":1,"result":"0x1"}','valid'],['malformed','{','invalid'],['deep',JSON.stringify(envelope({result:[[[[[[0]]]]]]})),'valid']])yield item('rpc/'+id,'rpc-envelope',raw,reject('RPC_ENVELOPE'),syntax,'same-bytes');
  const wire=encoded(envelope());
  for(const extra of [0,1])yield item('rpc/body-'+(extra?'over':'limit'),'rpc-envelope',Buffer.concat([wire,Buffer.alloc(1048576+extra-wire.length,32)]),extra?reject('RPC_SIZE'):accept('0x1'));
  yield item('rpc/utf8','rpc-envelope',Buffer.concat([Buffer.from('{"jsonrpc":"2.0","id":1,"result":"'),Buffer.from([255]),Buffer.from('"}')]),reject('RPC_ENVELOPE'),'invalid','same-bytes');
  yield {...item('rpc/body-over-chunked','rpc-envelope',Buffer.concat([wire,Buffer.alloc(1048577-wire.length,32)]),reject('RPC_SIZE')),chunked:true};
}

export function* corpusCases(seed=DEFAULT_SEED) {
  seedGenerator(seed);const ids=new Set();let total=0;
  for(const c of generate(seed)) {
    total+=c.bytes.length;
    if(ids.has(c.id)||ids.size>=MAX_CASES||c.bytes.length>MAX_CASE_BYTES||total>MAX_TOTAL_BYTES)throw Error('CORPUS_LIMIT');
    ids.add(c.id);yield {...c,seed};
  }
}
