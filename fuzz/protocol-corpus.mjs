import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { corpusCases, DEFAULT_SEED, MAX_CASES, MAX_CASE_BYTES, MAX_TOTAL_BYTES } from './protocol-cases.js';
import { evaluateCase, digest, oracleEncoding } from './protocol-runner.js';
import { minimizeCase } from './minimize.js';
const usage='node fuzz/protocol-corpus.mjs [--seed HEX8] [--case ID] [--list | --minimize]';
export function parseArguments(args) {
  const o={seed:DEFAULT_SEED};const seen=new Set();
  for(let i=0;i<args.length;i++) {
    const key=args[i];if(!['--seed','--case','--list','--minimize'].includes(key)||seen.has(key))throw Error('CORPUS_USAGE');seen.add(key);
    if(key==='--list'||key==='--minimize')o[key.slice(2)]=true;
    else {const value=args[++i];if(!value||value.startsWith('-'))throw Error('CORPUS_USAGE');o[key.slice(2)]=value;}
  }
  if(!/^[0-9a-f]{8}$/.test(o.seed)||(o.case&&!/^[a-z0-9/-]{1,96}$/.test(o.case))||o.list&&(o.case||o.minimize)||o.minimize&&!o.case)throw Error('CORPUS_USAGE');return o;
}
export async function runCorpus(options={}) {
  const o=parseArguments(['--seed',options.seed??DEFAULT_SEED,...(options.case?['--case',options.case]:[]),...(options.list?['--list']:[]),...(options.minimize?['--minimize']:[])]);
  const manifest=createHash('sha256'),cases=[],failures=[],surfaces={};let count=0,bytes=0,accepted=0,rejected=0,mismatchCount=0,reduction;
  for(const c of corpusCases(o.seed)) {
    if(o.case&&c.id!==o.case)continue;
    const descriptor={id:c.id,surface:c.surface,bytes:c.bytes.length,sha256:digest(c.bytes),syntax:c.syntax,expected:c.expected.status,
      oracleSha256:digest(oracleEncoding(c.expected)),chunked:c.chunked??false};
    manifest.update(JSON.stringify(descriptor)+'\n');count++;bytes+=c.bytes.length;
    if(o.list){cases.push(descriptor);continue;}
    const result=await evaluateCase(c);surfaces[c.surface]=(surfaces[c.surface]??0)+1;
    if(c.expected.status==='accept')accepted++;else rejected++;
    if(!result.matched){mismatchCount++;if(failures.length<8)failures.push(result);}
    if(o.case)cases.push(result);
    if(o.minimize)reduction=await minimizeCase(c);
  }
  if(!count)throw Error('CORPUS_CASE');
  return {kind:'contract-watch-protocol-corpus',schemaVersion:1,seed:o.seed,count,bytes,manifestSha256:manifest.digest('hex'),
    limits:{cases:MAX_CASES,caseBytes:MAX_CASE_BYTES,totalBytes:MAX_TOTAL_BYTES},
    ...(o.list?{cases}:{status:mismatchCount?'failed':'passed',acceptedControls:accepted,expectedRejections:rejected,surfaces,mismatchCount,failures,
      omittedFailures:Math.max(0,mismatchCount-failures.length),...(o.case?{cases}:{}),...(reduction?{reduction}:{})})};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  process.stdout.on('error',()=>{process.exitCode=1;});
  try {
    const args=process.argv.slice(2);
    if(args.length===1&&args[0]==='--help')process.stdout.write(usage+'\nNo external inputs or endpoints. Generated temporary fixtures and loopback RPC only.\n');
    else {const result=await runCorpus(parseArguments(args)),text=JSON.stringify(result,null,2)+'\n';if(Buffer.byteLength(text)>256*1024)throw Error('CORPUS_OUTPUT');process.stdout.write(text);if(result.status==='failed')process.exitCode=1;}
  } catch {process.stderr.write('Error [CORPUS_FAILED]: Invalid corpus selection or failed harness operation. '+usage+'\n');process.exitCode=1;}
}
