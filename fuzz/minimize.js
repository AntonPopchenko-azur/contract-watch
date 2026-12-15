import { isDeepStrictEqual } from 'node:util';
import { comparison, digest, probeCase } from './protocol-runner.js';
export const MAX_MINIMIZE_BYTES=4096, MAX_ATTEMPTS=256, MAX_PROBES=128, MAX_PROBED_BYTES=512*1024;
const parse=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function depth(value) {return value!==null&&typeof value==='object'?1+Math.max(0,...Object.values(value).map(depth)):0;}
export function preservesOracle(c,bytes) {
  if(c.guard==='same-bytes')return bytes.equals(c.bytes);
  if(c.guard==='invalid-utf8'){try{new TextDecoder('utf-8',{fatal:true}).decode(bytes);return false;}catch{return true;}}
  if(c.guard==='invalid-json'){
    let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{return false;}
    try{JSON.parse(text);return false;}catch{return true;}
  }
  let value;try{value=parse(bytes);}catch{return false;}
  if(c.guard==='deep')return depth(value)>6;
  if(c.guard?.duplicate)return bytes.includes(Buffer.from(c.guard.duplicate));
  if(c.guard?.missing)return object(value)&&!Object.hasOwn(value,c.guard.missing)&&(!c.guard.version||value.schemaVersion===c.guard.version);
  try{return isDeepStrictEqual(value,parse(c.bytes));}catch{return false;}
}
export function applyReduction(bytes,steps) {
  if(!Buffer.isBuffer(bytes)||bytes.length>MAX_MINIMIZE_BYTES||!Array.isArray(steps)||steps.length>MAX_ATTEMPTS)throw Error('CORPUS_REDUCTION');
  let result=Buffer.from(bytes);
  for(const step of steps) {
    let next;
    if(step.kind==='compact'&&Object.keys(step).length===1)next=Buffer.from(JSON.stringify(parse(result)));
    else if(step.kind==='drop-key'&&Object.keys(step).length===2&&Number.isInteger(step.index)) {
      const value=parse(result),keys=object(value)?Object.keys(value):[];
      if(step.index<0||step.index>=keys.length)throw Error('CORPUS_REDUCTION');delete value[keys[step.index]];next=Buffer.from(JSON.stringify(value));
    } else if(step.kind==='delete'&&Object.keys(step).length===3&&Number.isInteger(step.offset)&&Number.isInteger(step.length)&&
      step.offset>=0&&step.length>0&&step.offset+step.length<=result.length)next=Buffer.concat([result.subarray(0,step.offset),result.subarray(step.offset+step.length)]);
    else throw Error('CORPUS_REDUCTION');
    if(next.length>=result.length)throw Error('CORPUS_REDUCTION');result=next;
  }
  return result;
}
export async function minimizeCase(c,probe=probeCase) {
  const base={id:c.id,seed:c.seed,originalBytes:c.bytes.length,originalSha256:digest(c.bytes)};
  if(c.bytes.length>MAX_MINIMIZE_BYTES||['export-file','rpc-envelope'].includes(c.surface))return {...base,status:'ineligible',steps:[]};
  let current=Buffer.from(c.bytes),attempts=1,probes=1,probedBytes=current.length;
  const signature=comparison(c,await probe(c,current));
  if(!signature)return {...base,status:'not-needed',attempts,probes,probedBytes,steps:[]};
  if(!preservesOracle(c,current))throw Error('CORPUS_ORACLE');
  const steps=[];
  const room=()=>attempts<MAX_ATTEMPTS&&probes<MAX_PROBES&&probedBytes+current.length<=MAX_PROBED_BYTES;
  const tryStep=async step=>{
    if(!room())return false;attempts++;let candidate;
    try{candidate=applyReduction(current,[step]);}catch{return false;}
    if(!preservesOracle(c,candidate))return false;
    probes++;probedBytes+=candidate.length;
    if(comparison(c,await probe(c,candidate))!==signature)return false;
    current=candidate;steps.push(step);return true;
  };
  await tryStep({kind:'compact'});
  let index=0;
  while(room()) {
    let value;try{value=parse(current);}catch{break;}
    if(!object(value)||index>=Object.keys(value).length)break;
    if(!await tryStep({kind:'drop-key',index}))index++;
  }
  let divisions=2;
  while(current.length&&room()) {
    const width=Math.ceil(current.length/divisions);let reduced=false;
    for(let offset=0;offset<current.length&&room();offset+=width) {
      if(await tryStep({kind:'delete',offset,length:Math.min(width,current.length-offset)})){reduced=true;break;}
    }
    if(reduced)divisions=Math.max(2,divisions-1);
    else if(divisions>=current.length)break;
    else divisions=Math.min(current.length,divisions*2);
  }
  return {...base,status:steps.length?'reduced':'unchanged',signature,bytes:current.length,sha256:digest(current),attempts,probes,probedBytes,
    budgetExhausted:!room(),steps};
}
