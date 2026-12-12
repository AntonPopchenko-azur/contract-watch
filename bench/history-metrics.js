import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

// Instrument only this isolated measurement process, never the production CLI.
export function trackReads() {
  const original = { open:fs.open, opendir:fs.opendir };
  const counts = { openHandles:0, peakOpenHandles:0, opens:0, directoryScans:0, directoryNames:0,
    snapshotReads:0, indexReads:0, stageReads:0, readCalls:0, readBytes:0, maxReadBufferBytes:0 };
  const opened = () => { counts.opens++; counts.openHandles++; counts.peakOpenHandles = Math.max(counts.peakOpenHandles,counts.openHandles); };
  fs.open = async function(path,...args) {
    const handle = await original.open.call(this,path,...args); opened();
    const read = handle.read.bind(handle), close = handle.close.bind(handle), name = basename(String(path));
    if (name.startsWith('snapshot-')) counts.snapshotReads++;
    else if (name === 'index.json' || name.startsWith('entry-')) counts.indexReads++;
    else if (name.startsWith('.cw-stage-')) counts.stageReads++;
    handle.read = async function(...a) {
      const result = await read(...a); counts.readCalls++; counts.readBytes += result.bytesRead;
      counts.maxReadBufferBytes = Math.max(counts.maxReadBufferBytes,a[0]?.byteLength ?? 0); return result;
    };
    let closed = false;
    handle.close = async function() {
      try { return await close(); }
      finally { if (!closed && handle.fd === -1) { closed = true; counts.openHandles--; } }
    };
    return handle;
  };
  fs.opendir = async function(...args) {
    const dir = await original.opendir.apply(this,args); opened(); counts.directoryScans++;
    return { async *[Symbol.asyncIterator]() {
      try { for await (const entry of dir) { counts.directoryNames++; yield entry; } }
      finally { counts.openHandles--; }
    } };
  };
  syncBuiltinESMExports();
  return { counts, stop() { Object.assign(fs,original); syncBuiltinESMExports(); } };
}

export async function measure(action) {
  const before = process.memoryUsage(), sampledMax = { ...before };
  const sample = () => { const m = process.memoryUsage(); for (const k of Object.keys(m)) sampledMax[k] = Math.max(sampledMax[k],m[k]); };
  const timer = setInterval(sample,10); timer.unref();
  const cpu = process.cpuUsage(), start = process.hrtime.bigint();
  try {
    const value = await action(), elapsedMs = Number(process.hrtime.bigint()-start)/1e6;
    const cpuTime = process.cpuUsage(cpu); sample();
    return { value, elapsedMs, cpuMs:{ user:cpuTime.user/1000, system:cpuTime.system/1000 },
      peakRssBytes:process.resourceUsage().maxRSS*1024, memory:{ before, after:process.memoryUsage(), sampledMax, sampleIntervalMs:10 } };
  } finally { clearInterval(timer); }
}
