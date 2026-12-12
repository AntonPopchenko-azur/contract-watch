# Measure offline history analysis

Use the development harness from the repository root with Node.js 22+:

```sh
node bench/history-performance.mjs --help
node bench/history-performance.mjs --scenario small-128 --out-dir /tmp/cw-perf-small-128 --runs 3
node bench/history-performance.mjs --scenario large-v4 --out-dir /tmp/cw-perf-large-v4 --runs 3
```

Choose a **new directory in an existing trusted local parent** for every invocation.
The harness refuses an existing file, directory or final symlink. It generates
synthetic data there, measures the existing `history verify` and JSON `history timeline` analysis, then checks source preservation. It does not accept an input
history, recursively discover directories, connect to RPC, read application
configuration/environment, or change the production CLI. No dependencies are needed.

The JSON report goes to stdout; fixtures remain at the selected path for inspection
with the normal CLI. To save measurements, redirect stdout to a separate new file;
shell redirection and its permissions/delivery are outside the harness. The harness
never recursively deletes or overwrites a directory, including after failure.
Generation may leave a partial fixture. Keep failed reports and choose a fresh path
for another attempt; a failed phase is not a valid performance sample.

## Finite scenarios and interface

Only `--scenario NAME`, `--out-dir NEW_DIRECTORY` and optional `--runs 1|2|3`
(default 1) are accepted, once each. `--help` stands alone. Unknown options,
noncanonical counts and repeats outside 1–3 fail before generation. The internal
`--worker` entry is used by the harness, not by normal CLI commands.

| Scenario | Indexed | Pending | Staged | Snapshot data |
| --- | ---: | ---: | ---: | --- |
| `small-1` | 1 | 0 | 0 | v4, two 32-byte code blobs |
| `small-16` | 16 | 0 | 0 | Same small blobs |
| `small-64` | 64 | 0 | 0 | Same small blobs |
| `small-128` | 128 | 0 | 0 | Same small blobs |
| `large-v1` | 128 | 0 | 0 | One 128 KiB blob; each file padded to 512 KiB |
| `large-v4` | 128 | 0 | 0 | Two 128 KiB blobs; each file padded to 768 KiB |
| `pending-v4` | 128 | 254 | 1 | Same maximum v4 files, a 768 KiB stage, exactly 512 final names |
| `retained-v4` | 16 | 0 | 0 | Maximum v4 files; original ordinals 1, 114–128 |

Snapshots, entry links and bytes are deterministic. The generator independently
implements the documented canonical encoding and index format, rather than calling
`history add` repeatedly and including its repeated store validation in setup.
It publishes sequentially through the existing private/no-overwrite history writer.
The synthetic v2 retention header has invented source/plan bindings: it exercises
reading a retained prefix, not an actual retention apply or a claim about a source
backup. Times, addresses, chain IDs, genesis and block hashes are invented. Chain
ID is uint256 maximum; block numbers start above Number's safe-integer range.

Target code alternates its final byte; implementation code follows a separate
three-observation pattern. The retained prefix deliberately contains a large
original-index gap. Unit tests check literal independent values/fingerprints,
availability, exact comparisons and retained ordering. Large blobs are generated
at runtime and are never committed to Git.

Every scenario stays within the existing **128 indexed / 512 final names /
512 or 768 KiB snapshot / 128 KiB per-code** limits. The largest supplied fixture
occupies less than **288 MiB** of logical file bytes. During exclusive construction
there can be one additional temporary publisher name before its hard link is
cleaned up; analysis starts only after generation closes. No reader limit changes.
The complete eight-scenario set occupies less than 461 MiB, excluding filesystem
allocation overhead. A new invocation creates another copy; disk use is not reclaimed.

## What is measured

Each invocation launches **2 + 2 × runs** sequential, fresh Node child processes
(at most eight): generation, alternating verify/timeline runs, and final audit.
Children receive an empty environment and no inherited Node options. There is no
parallel benchmark, warm-up loop, forced GC, service, scheduler or retry. Normal
OS filesystem caching remains: generation and earlier runs can warm the cache;
these are not cold-disk measurements.

Generation includes private file publication/fsync and its initial content/metadata
fingerprint. The final audit reads all files, including stage bytes, and compares
content plus inode/mode/size/mtime/ctime and directory metadata. Those phases have
separate time/memory measurements and are excluded from analysis samples.

Analysis uses the real `historyOperation(verify)` or `historyTimeline` functions,
including strict validation, rereads, comparisons, closing and JSON serialization.
`elapsedMs` uses the monotonic `process.hrtime.bigint()` interval after imports;
it excludes child startup and final stdout delivery. `cpuMs` records user/system
CPU deltas. Lightweight file-handle counters and 10 ms memory sampling add overhead;
these are instrumented analysis timings, not raw CLI startup timings.

`peakRssBytes` is the OS process-lifetime high-water RSS from
[`process.resourceUsage().maxRSS`](https://nodejs.org/docs/latest-v22.x/api/process.html#processresourceusage),
converted from KiB. It includes Node/import overhead in the dedicated child,
not generation or the parent process, and is not an incremental allocation figure.
[`process.memoryUsage()`](https://nodejs.org/docs/latest-v22.x/api/process.html#processmemoryusage)
records before/after and sampled maxima for RSS, V8 heap, external memory and
ArrayBuffers. Sampling can miss synchronous peaks; sampled heap is not a true
heap high-water mark. ArrayBuffers are already included in external memory.
The [monotonic clock](https://nodejs.org/docs/latest-v22.x/api/process.html#processhrtimebigint)
is independent of saved capture timestamps and the wall clock. API units were
checked on 2026-12-12.

Read counters record bytes returned to JavaScript, not physical disk traffic,
cache misses, or the OS resourceUsage filesystem-operation fields. They include
root/directory handles and count full passes, not just indexed files. Analysis
must end with zero tracked handles and at most two simultaneously open handles.
Repeated output hashes, expected counts/status and source fingerprints must match
before the parent labels a run successful. Report hashes bind full JSON output;
raw reports and bytecode are not retained in the parent.

A successful benchmark exits 0. `pending-v4` correctly records **verify CLI exit 1**
inside its successful measurement: pending data is valid but not fully committed.
Timeline still exits 0. Invalid options exit 1 with fixed safe stderr. A failed
child produces an overall `status: failed`, exit 1 and the completed phases plus
`BENCH_PHASE_FAILED` for the failed phase; errors/paths are not copied from the
child. `sourcePreserved: false` on failure means preservation was not confirmed.
Each child has a 120-second kill watchdog and 64 KiB output capture limit; the
parent report is also limited to 64 KiB. SIGINT/SIGTERM abort the current child,
stop subsequent phases and exit 130/143. Partial generated files remain.
These are practical process controls, **not hard filesystem/stdout wall-time
or atomic input/output guarantees**; an unresponsive OS or storage can delay exit.

## Work and memory bounds in the current implementation

Let **N** be indexed observations, **P** pending snapshots, **T** stages,
**S = N + P**, **B** their total snapshot bytes, **J** header/index bytes, and
**C** the total indexed snapshot bytes. For a stable valid store:

- `N ≤ 128`, `1 + N + S + T ≤ 512`, `J ≤ 4096 × (N + 1)`.
- Verify reads **B + J**, validating every committed and pending snapshot once.
- Timeline reads **2 × (B + J) + C**: two full validation passes plus one indexed
  reread. Directory names are scanned twice. Stages are type/size checked, counted
  and excluded; their contents are not parsed or read by these two operations.
- Each pass checks UTF-8, duplicate decoded keys, depth, schema, exact code/words,
  canonical observation ID, byte hash and linked index. The final timeline pass
  detects changed data/identity; removing it would weaken the current contract.

For stable valid v2–v4 stores, the coupled name/count bound gives verify below
**384 MiB** and timeline below **767 MiB** of returned file bytes, including
index files. The maximum-byte valid timeline is pending-heavy, not 128 fully
indexed files. The existing conservative **below 865 MiB** traversal budget also
allows independent per-pass limits and late invalidation; a corrupt/growing file
may consume its detection byte before rejection. These are read-work bounds,
not disk throughput or elapsed-time promises. V1 valid snapshots have the smaller
512 KiB limit; readers still allocate the common 768 KiB + 1 detection buffer.

Validation/canonicalization/hashing cost scales with bytes read. Adjacent diffs
also revalidate their two operands and compare complete code, preserving equality,
precision and provenance. Timeline keeps at most 128 summaries, 127 transitions
and 508 notices. Its two earlier-prefix searches perform at most **16,256**
summary predicates in total (two triangular scans at N=128); they do not retain
all prior raw bytecode. File processing is sequential, with a root plus one file
or directory iterator open. No pool scales with the snapshot count.

`loadHistory` drops bytes/canonical strings after each observation and retains
bounded metadata. Timeline retains adjacent raw snapshots plus summaries, with
two metadata sets during its final comparison. Live application data therefore
scales as **O(S + N + largest snapshot)**, not all stored bytecode. Parsing,
canonical strings, decoded fingerprints and serialization create additional
constant-multiple temporaries. GC, V8, allocator fragmentation and OS accounting
mean this is **not a fixed RSS/heap ceiling**. No arbitrary memory/time threshold
is added to CI or used to skip validation.

A retained history has the same limits and work formulas, its own contiguous
index and explicit original-ordinal mapping. Original backups, sibling histories
and ancestors are not scanned by verify/timeline. Pending snapshots still incur
full checks; stages do not become observations. Retention preview/apply adds
checkpoint/copy work described in [the retention contract](HISTORY.md#explicit-retention-copy)
and is not timed by this harness. Trusted stable parents, source preservation,
file/race/close checks and filesystem limitations in [HISTORY.md](HISTORY.md)
remain applicable.

## Recorded baseline: 2026-12-12

Measured on **Node v22.22.3 / V8 12.4.254.21-node.56, Darwin 27.2.0 arm64,
Apple M4 Max**, on 2026-12-12. Production source baseline is
`07d2c0eae2f69207ba014804451dc14e1e17bd38`; this increment does not alter its
history algorithms. Each row has three analysis processes per operation on the
same generated bytes. Times are **median [minimum–maximum] milliseconds**; RSS
is the **largest process peak among the three runs**, in MiB. Data includes
header, entries, snapshots and any stage. Filesystem caches were not cleared.

| Scenario | Data MiB | Verify ms | Timeline JSON ms | Peak RSS MiB, verify / timeline |
| --- | ---: | ---: | ---: | ---: |
| `small-1` | 0.002 | 2.77 [2.74–2.83] | 4.47 [4.42–4.63] | 57.73 / 58.69 |
| `small-16` | 0.027 | 9.56 [9.42–9.57] | 18.50 [18.33–18.59] | 62.09 / 62.88 |
| `small-64` | 0.105 | 23.77 [23.76–24.03] | 56.54 [55.51–56.55] | 63.39 / 69.23 |
| `small-128` | 0.210 | 41.40 [41.31–41.55] | 103.74 [103.31–104.34] | 65.42 / 71.67 |
| `large-v1` | 64.077 | 279.60 [277.66–282.14] | 853.63 [850.73–854.09] | 92.97 / 117.69 |
| `large-v4` | 96.077 | 431.74 [428.05–432.39] | 1404.83 [1384.04–1408.63] | 111.91 / 132.44 |
| `pending-v4` | 287.327 | 1205.66 [1198.66–1206.63] | 2926.59 [2918.08–2997.51] | 118.00 / 142.12 |
| `retained-v4` | 12.011 | 66.74 [65.95–68.10] | 193.56 [193.50–195.59] | 84.08 / 101.25 |

Setup/audit are separate one-process observations, not included above:

| Scenario | Generation + initial fingerprint ms | Generation peak RSS MiB | Final audit ms |
| --- | ---: | ---: | ---: |
| `small-1` | 21.15 | 46.56 | 2.57 |
| `small-16` | 178.55 | 52.58 | 8.65 |
| `small-64` | 803.73 | 55.34 | 25.38 |
| `small-128` | 1669.94 | 55.88 | 46.23 |
| `large-v1` | 1794.01 | 96.45 | 70.13 |
| `large-v4` | 1962.19 | 122.64 | 82.16 |
| `pending-v4` | 4155.06 | 128.45 | 195.10 |
| `retained-v4` | 234.78 | 74.12 | 13.32 |

[Exact bytes, counters, output/data hashes, CPU and sampled-memory values,
all timings and reproduction commands](history-performance-2026-12-12.json)
are recorded as compact measurement data. Every repeated output hash matched;
all preservation audits passed and all analysis handles closed. The pending
scenario's verify exit 1 is recorded as its expected result, not hidden as an error.

The measurements and metadata-retention tests do not show an accumulating copy
of historical bytecode. The largest scenario remains bounded without changing
strict rereads or comparisons. Production code, validation, schemas and CLI
outputs are therefore left intact. This is a baseline rather than a claimed
speedup; no artificial before/after comparison is presented. Generation often
costs more than analysis because it publishes/fsyncs many independent files.

These results describe one host and workload. Different Node versions, GC,
filesystem caches, hardware and concurrent load can change them materially.
Correctness tests assert generated evidence, limits, exact read-work formulas,
handle closure, failure behavior and source preservation; CI does not enforce
milliseconds or RSS thresholds and does not run the large manual scenarios.
