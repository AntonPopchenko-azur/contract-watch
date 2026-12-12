import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { platform, release, arch, cpus } from 'node:os';
import { SCENARIOS, generateHistory, fingerprintHistory } from './history-fixture.js';
import { measure, trackReads } from './history-metrics.js';

const execute = promisify(execFile), script = fileURLToPath(import.meta.url);
const usage = 'Usage: node bench/history-performance.mjs --scenario NAME --out-dir NEW_DIRECTORY [--runs 1|2|3]';
const encode = value => JSON.stringify(value,null,2)+'\n';
function writeReport(value) {
  const text=encode(value); if(Buffer.byteLength(text)>65536) throw Error('BENCH_OUTPUT'); process.stdout.write(text);
}
export function parseArguments(args) {
  const options = {};
  for (let i=0;i<args.length;i+=2) {
    const flag = args[i], value = args[i+1];
    if (!['--scenario','--out-dir','--runs'].includes(flag) || options[flag] !== undefined || !value || value.startsWith('-')) throw Error('BENCH_USAGE');
    options[flag] = value;
  }
  if (!Object.hasOwn(SCENARIOS,options['--scenario']) || !options['--out-dir'] || (options['--runs'] !== undefined && !/^[123]$/.test(options['--runs']))) throw Error('BENCH_USAGE');
  return { scenario:options['--scenario'], directory:resolve(options['--out-dir']), runs:Number(options['--runs'] ?? 1) };
}
export async function analyze(directory, operation) {
  if (!['verify','timeline'].includes(operation)) throw Error('BENCH_OPERATION');
  const io = trackReads();
  try {
    const { historyOperation } = await import('../src/history.js');
    const { historyTimeline } = await import('../src/timeline.js');
    const result = await measure(async () => {
      const document = operation === 'verify' ? await historyOperation({operation:'verify',directory}) : await historyTimeline(directory);
      const output = encode(document);
      return { kind:document.kind, schemaVersion:document.schemaVersion, committed:document.committed, pending:document.pending, staged:document.staged,
        commandExitCode:operation === 'verify' && document.pending ? 1 : 0,
        observations:document.observations?.length ?? null, transitions:document.transitions?.length ?? null,
        outputBytes:Buffer.byteLength(output), outputSha256:createHash('sha256').update(output).digest('hex') };
    });
    if (io.counts.openHandles !== 0) throw Error('BENCH_HANDLES');
    return { ...result, io:{ ...io.counts } };
  } finally { io.stop(); }
}

async function worker(args) {
  const [operation,scenario,directory] = args;
  if (args.length !== 3 || !['generate','verify','timeline','audit'].includes(operation) || !Object.hasOwn(SCENARIOS,scenario) || !directory) throw Error('BENCH_USAGE');
  const result = ['verify','timeline'].includes(operation) ? await analyze(directory,operation)
    : await measure(() => operation === 'generate' ? generateHistory(directory,SCENARIOS[scenario]) : fingerprintHistory(directory));
  writeReport(result);
}

export async function runBenchmark(options) {
  const { scenario,directory,runs } = parseArguments(['--scenario',options.scenario,'--out-dir',options.directory,'--runs',String(options.runs ?? 1)]);
  const report = { kind:'contract-watch-history-performance', schemaVersion:1, status:'running', measuredAt:new Date().toISOString(), scenario, runs,
    runtime:{ node:process.version, v8:process.versions.v8, platform:platform(), release:release(), arch:arch(), cpu:cpus()[0]?.model ?? 'unavailable' },
    phases:[], sourcePreserved:false };
  for (const operation of ['generate',...Array.from({length:runs},() => ['verify','timeline']).flat(),'audit']) {
    try {
      if (options.signal?.aborted) throw Error('BENCH_INTERRUPTED');
      const { stdout,stderr } = await execute(process.execPath,[script,'--worker',operation,scenario,directory],{
        cwd:resolve(fileURLToPath(new URL('..',import.meta.url))), env:{}, signal:options.signal, timeout:120000, killSignal:'SIGKILL', maxBuffer:65536 });
      if (stderr) throw Error('BENCH_CHILD');
      report.phases.push({ operation,...JSON.parse(stdout) });
    } catch {
      report.phases.push({operation,error:'BENCH_PHASE_FAILED'}); report.status='failed'; return report;
    }
  }
  const first = report.phases[0].value, last = report.phases.at(-1).value;
  report.sourcePreserved = first.preservationSha256 === last.preservationSha256;
  const expected = SCENARIOS[scenario], analyses = report.phases.filter(p => ['verify','timeline'].includes(p.operation));
  report.resultsChecked = analyses.every(p => p.value.committed === expected.count && p.value.pending === expected.pending &&
    p.value.staged === expected.staged && p.value.commandExitCode === (p.operation === 'verify' && expected.pending ? 1 : 0) &&
    p.io.openHandles === 0 && p.io.peakOpenHandles <= 2 && (p.operation === 'verify' ||
      p.value.observations === expected.count && p.value.transitions === Math.max(0,expected.count-1))) &&
    ['verify','timeline'].every(op => new Set(analyses.filter(p => p.operation === op).map(p => p.value.outputSha256)).size === 1);
  report.status = report.sourcePreserved && report.resultsChecked ? 'success' : 'failed';
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  process.stdout.on('error',()=>{process.exitCode=1;});
  try {
    const args = process.argv.slice(2);
    if (args[0] === '--worker') await worker(args.slice(1));
    else if (args.length === 1 && args[0] === '--help') process.stdout.write(usage+'\nScenarios: '+Object.keys(SCENARIOS).join(', ')+'\n');
    else {
      const options = parseArguments(args), controller = new AbortController(); let interrupted = 0;
      const interrupt = code => { if (!interrupted) { interrupted=code; controller.abort(); } };
      const onInt = () => interrupt(130), onTerm = () => interrupt(143);
      process.on('SIGINT',onInt); process.on('SIGTERM',onTerm);
      try {
        const report = await runBenchmark({ ...options,signal:controller.signal }); writeReport(report);
        process.exitCode = interrupted || (report.status === 'success' ? 0 : 1);
      } finally { process.off('SIGINT',onInt); process.off('SIGTERM',onTerm); }
    }
  } catch { process.stderr.write('Error [BENCH_FAILED]: Invalid benchmark input or failed phase. '+usage+'\n'); process.exitCode=1; }
}
