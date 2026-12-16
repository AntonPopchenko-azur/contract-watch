# Verified platform behavior

Verification reviewed **2026-12-16**. This is evidence for the configurations
below, using real operating systems, native filesystem operations and child
process signals. No `process.platform` substitution, production RPC, credentials
or user histories are involved. The existing Linux CI and local macOS machine
provide the two environments; no workflow changes or new dependencies are needed.

## Recorded executions

The compact [evidence record](platform-verification-2026-12-16.json) binds commands,
counts, source hashes and Linux job URLs. Linux baseline executions occurred on
**2026-12-15**, and their logs were retrieved and checked on **2026-12-16**; they
are not presented as new executions on the review date.

| Environment | Runtime | Actual result |
| --- | --- | --- |
| macOS **27.2.1**, build **26B131**, Darwin **27.2.0**, **arm64** | Node **22.22.3**, npm **10.9.8** | Focused file/cancellation set: **772 passed**; full `npm test` and `npm run check`: **4359 passed** each; demo exit **0** |
| Ubuntu **26.04.1 LTS**, image `ubuntu-26.04` / `20261129.15.1`, **x64** | Node **22.23.5**, npm **10.9.9** | Baseline full `npm run check`: **4357 passed**; demo exit **0** |
| Same Ubuntu image and architecture | Node **24.22.3**, npm **11.19.1** | Baseline full `npm run check`: **4357 passed**; demo exit **0** |

All listed test runs have **0 failed, 0 cancelled, 0 skipped, 0 todo**. Linux
`npm run check` runs the same `node --test test/*.test.js` as `npm test`, preceded
by the CLI syntax check. A separate Linux `npm test` invocation is not claimed.
The Linux baseline is commit
`bf7528b67d59d3cdb902837db1b443b506f72b3a`,
[run 49513158427](https://github.com/AntonPopchenko-azur/contract-watch/actions/runs/49513158427),
jobs [Node 22 / 152432873961](https://github.com/AntonPopchenko-azur/contract-watch/actions/runs/49513158427/job/152432873961)
and [Node 24 / 152432873148](https://github.com/AntonPopchenko-azur/contract-watch/actions/runs/49513158427/job/152432873148).

Eleven existing focused files are byte-identical to that baseline. Their **770**
tests are included in both complete Linux runs; all **672 top-level labels** also
appear in both logs (TAP/spec escaping normalized). The two additional native
tests in this increment explain the local totals of 772/4359. They fill gaps for
case-alias publication and same-size changes through a hard-link alias, rather
than duplicating the existing signal matrices. Production code is unchanged.

Every subsequent push runs the complete suite, including those two additions,
on Linux Node 22/24 in the [existing workflow](../.github/workflows/ci.yml).
For verification of a later revision, select its **exact commit SHA** in
[CI results](https://github.com/AntonPopchenko-azur/contract-watch/actions/workflows/ci.yml),
require both jobs and check/demo steps to succeed, and retain their logs. The
dated baseline table does not stand in for that commit's CI result. The new
`platform-evidence` diagnostic records actual Node, kernel, architecture and
filesystem observations on each execution, including those Linux jobs.

## Reproduce locally

Run from the repository root as an ordinary user, with Node 22+ and `mkfifo`
available. The tests use fresh temporary directories, child processes and
loopback listeners; allow `127.0.0.1` test binding in a sandbox.

```sh
node --version
npm --version
node --test --test-reporter=tap \
  test/platform-files.test.js test/files-diff.test.js test/cancellation.test.js \
  test/history.test.js test/migration.test.js test/config.test.js \
  test/inspect.test.js test/snapshot-export.test.js test/timeline.test.js \
  test/retention.test.js test/retention-boundaries.test.js test/watch-files.test.js
npm test
npm run check
npm run demo
```

To replay the two native probes alone:

```sh
node --test --test-reporter=tap test/platform-files.test.js
```

Useful existing boundary replays, on either measured OS:

```sh
node --test --test-name-pattern='real CLI SIGTERM: single after-link' test/cancellation.test.js
node --test --test-name-pattern='rollback preserves foreign output' test/cancellation.test.js
node --test --test-name-pattern='real SIGINT at entry/after-link' test/history.test.js
node --test --test-name-pattern='replacement between lstat/open' test/snapshot-export.test.js
```

Name-filtered runs intentionally omit other tests. Retain the full focused/full
run totals when assessing coverage; a filtered pass is not a full-suite pass.
The native probe discovers case aliases with independent `stat` calls in its
own temporary directory and then checks the corresponding no-overwrite result.
It never changes umask or assumes that all macOS/Linux volumes behave alike.

## Filesystem observations and common checks

The macOS test directory and checkout both reported raw `statfs.type` **26** and
block size **4096**. The test ran without effective root privileges, with umask
**0022**. ASCII names differing only in case referred to the same inode on this
temporary volume. Consequently, saving `Snapshot.json` followed by a different
snapshot at `snapshot.json` returned `FILE_EXISTS`, preserving the original
bytes, mode, inode and mtime, with no staging leftovers.

The filesystem's human-readable name was **not verified**: `diskutil info`
could not access the DiskManagement framework on this execution host. Raw
`statfs.type` values are OS-specific identifiers; this record does not infer a
filesystem name from the number. The Linux baseline did not record filesystem
type, block size, kernel release, umask or case behavior. Those fields remain
unknown in its evidence record. Read the native diagnostic in a new CI run for
measurements; do not infer them from `ubuntu-latest` or the machine's OS alone.

On a case-sensitive volume, the same test requires both names to publish
independent files with distinct inodes. On a case-aliasing volume it requires
the collision to fail. Neither behavior is a product regression. The CLI does
not promise filename uniqueness after case folding or Unicode normalization.

Both measured OS environments passed the existing checks below. New native
hard-link checks additionally verify that an alias shares the inode and that a
same-size edit with an explicitly distinct fixture mtime is preserved when
ownership becomes uncertain; rollback returns false and closes retained handles.
This does not claim detection of writes that restore all compared metadata.

| Contract exercised | Executable evidence |
| --- | --- |
| Private files/directories, complete no-overwrite publication and one winner under concurrent writes | [files-diff](../test/files-diff.test.js), [migration](../test/migration.test.js), [history](../test/history.test.js), [native aliases](../test/platform-files.test.js) |
| Existing hard-link/symlink destinations preserved, independent stored history copy | [migration](../test/migration.test.js), [history](../test/history.test.js), [watch-files](../test/watch-files.test.js) |
| Final symlink, FIFO, socket and directory refusal on strict readers; bounded actual reads, short reads, changed/replaced input and handle closure | [snapshot-export](../test/snapshot-export.test.js), [timeline](../test/timeline.test.js), [history](../test/history.test.js) |
| Source bytes, mode and mtime retained, including deliberate permission denial | [config](../test/config.test.js), [migration](../test/migration.test.js), [inspect](../test/inspect.test.js), [retention](../test/retention.test.js) |
| Snapshot then entry publication, pending/staged preservation, selected-source recovery, real interruption at commit boundaries | [history](../test/history.test.js), [retention-boundaries](../test/retention-boundaries.test.js) |
| Actual SIGINT/SIGTERM, repeated signals, HTTP/timer/worker drain, owned rollback, foreign files and post-commit preservation | [cancellation](../test/cancellation.test.js), [watch-files](../test/watch-files.test.js) |

Regular source symlinks remain accepted by legacy `readSnapshot` consumers and
the config reader (including inspect/migration). Strict history/export/rules
readers refuse final symlinks. Existing destination symlinks are never replaced.
These distinct contracts are intentional; this verification does not change
them into one universal symlink policy. FIFO and socket cases really create
those file types; races use deterministic gates around native operations.

Permission checks assert 0600 files and 0700 directories with the measured
ordinary-user setup. Mode bits and chmod denial depend on filesystem support,
umask, ACLs and privileges; root/capabilities can bypass ordinary read denial.
Some historical tests guard POSIX assertions with `platform !== 'win32'`.
Those branches ran on **both** measured OSs; zero skip counters alone would not
prove that a conditional branch ran on an unmeasured platform. There is no new
permission or platform skip to make these results pass.

## Reproducible failures and limits

No unexpected product failure or platform regression was found in the recorded
runs. Expected failures are asserted outcomes: existing names give `FILE_EXISTS`,
strict special-file inputs fail safely, changed identities prevent publication,
and uncertain/foreign outputs survive cleanup with the documented cleanup error.
The replay commands above reproduce representative fault and interruption paths.
The DiskManagement query failure is a limitation of environment identification,
not a successful filesystem check or an application failure.

Live capture's completion point remains immediately before complete stdout
delivery, after drain/closure and the final cancellation check. A handled signal
before it exits 130/143 with empty stdout; uncertain cleanup is explicit. Watch
retains earlier committed observations. Offline history has its own index-entry
hard-link commit and explicit recovery; it does not acquire live signal rollback.
Retention has its own final-header commit. See [cancellation](CANCELLATION.md),
[history publication/recovery](HISTORY.md#publication-concurrency-and-recovery),
[retention](HISTORY.md#publication-interruption-and-resources) and [watch](WATCH.md).

Use trusted directories on a filesystem supporting same-directory hard links
and the required file/permission semantics. Identity checks are separate from
unlink/link/rmdir, not atomic conditional operations against a hostile writer.
Source-preservation checks compare bytes/mode/mtime, not atime (reads may update
it). Existing 512/768 KiB snapshot, 128 KiB code, history and transport limits
are unchanged. File fsync calls are exercised, but directory fsync, power-loss
durability, crash atomicity and prompt completion on hung I/O are **not** proven.
SIGKILL tests show stopped-process states and recovery, not machine-crash safety.

Windows, macOS x64, Linux arm64, macOS Node 24, network/FUSE filesystems,
containers/overlay volumes, removable media, cross-device links, privileged
execution, unusual ACLs and Unicode normalization are not covered by this dated
matrix. A raw filesystem type alone cannot establish backing-storage properties.
Do not expand the support claim to those combinations without actual execution.
