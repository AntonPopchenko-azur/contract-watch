import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStrictJson } from '../src/strict-json.js';
import { validateSnapshot } from '../src/snapshot.js';
import { quantity, chainId, data } from '../src/validate.js';
import { decodeBeaconResult } from '../src/beacon.js';
import { exportSnapshot } from '../src/snapshot-export.js';
import { createRpc } from '../src/rpc.js';
import { WatchError } from '../src/errors.js';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
// Tag primitives so -0 / Infinity cannot collide with ordinary JSON values.
export const oracleEncoding = value => value===null?'null':Array.isArray(value)?'array['+value.map(oracleEncoding).join(',')+']'
  :typeof value==='object'?'object{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+oracleEncoding(value[k])).join(',')+'}'
    :typeof value+':'+(typeof value==='number'?(Object.is(value,-0)?'-0':String(value)):JSON.stringify(value));
export function jsonSyntax(bytes) {
  try { JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));return 'valid'; }
  catch {return 'invalid';}
}
async function exportInput(bytes) {
  const directory=await mkdtemp(join(tmpdir(),'contract-watch-corpus-')),path=join(directory,'input.json');let created=false;
  try {await writeFile(path,bytes,{flag:'wx',mode:0o600});created=true;return await exportSnapshot(path,'markdown');}
  finally {if(created)await unlink(path);await rmdir(directory);}
}
async function rpcInput(bytes,chunked) {
  const sockets=new Set(),server=createServer((request,response)=>{
    request.on('error',()=>{});request.resume();
    if(chunked){response.setHeader('transfer-encoding','chunked');response.write(bytes.subarray(0,65536));response.end(bytes.subarray(65536));}
    else response.end(bytes);
  });
  server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
  server.on('clientError',(_error,socket)=>socket.destroy());
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    return await createRpc(`http://127.0.0.1:${server.address().port}`,10000,undefined,{strictJson:true})('eth_chainId');
  } finally {
    if(server.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    for(const socket of sockets)socket.destroy();
  }
}
export async function probeCase(c,bytes=c.bytes) {
  try {
    let value;
    if(c.surface==='json')value=parseStrictJson(bytes,'HISTORY_CORRUPT');
    else if(c.surface==='snapshot')value=validateSnapshot(parseStrictJson(bytes,'SNAPSHOT'));
    else if(c.surface==='export-file')value=await exportInput(bytes);
    else if(c.surface==='rpc-envelope')value=await rpcInput(bytes,c.chunked);
    else {
      const input=JSON.parse(bytes.toString('utf8'));
      const targets={quantity,chain:chainId,data,word:v=>data(v,32),beacon:decodeBeaconResult};
      if(!Object.hasOwn(targets,c.surface))throw Error('CORPUS_SURFACE');value=targets[c.surface](input);
    }
    return {status:'accept',value};
  } catch(error) {
    return error instanceof WatchError?{status:'reject',code:error.code}:{status:'unexpected-error'};
  }
}
export function comparison(c,actual) {
  if(actual.status!==c.expected.status)return 'status:'+actual.status;
  if(actual.status==='reject')return actual.code===c.expected.code?null:'code:'+actual.code;
  return Object.hasOwn(c.expected,'value')&&!isDeepStrictEqual(actual.value,c.expected.value)?'value':null;
}
export async function evaluateCase(c) {
  const syntax=jsonSyntax(c.bytes),actual=await probeCase(c),mismatch=comparison(c,actual);
  return {id:c.id,surface:c.surface,bytes:c.bytes.length,sha256:digest(c.bytes),syntax,expectedSyntax:c.syntax,
    expected:{status:c.expected.status,...(c.expected.code?{code:c.expected.code}:{})},
    actual:{status:actual.status,...(actual.code?{code:actual.code}:{})},
    matched:syntax===c.syntax&&mismatch===null,mismatch:syntax!==c.syntax?'syntax-oracle':mismatch};
}
