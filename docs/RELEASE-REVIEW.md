# Final source release review — 2026-12-26

This is roadmap item 45, a review of the current source and its delivered local
archive. The starting revision is `b1b9252924d23022f014556623a117dd57856520`.
The package still says `0.1.0`, is private, and has no dependencies. That version
and the existing annotated `v0.1.0` tag describe the [historical baseline](RELEASE.md),
not the current test count or a new release. This dispatch authorizes one source
commit/push only. No tag, GitHub release page, npm publication or archive upload
is part of this review. Commit/tree IDs in the local manifest identify the exact
reviewed delivery; a pre-commit tree is never evidence for a later commit.

## Primary sources checked on 2026-12-26

These pages were actually retrieved over HTTPS during review. This verifies
source specifications, not interoperability with a real provider or network.
Application policies are identified separately from standards requirements.

| Primary source | Checked contract and implementation / independent tests |
| --- | --- |
| [EIP-1967](https://eips.ethereum.org/EIPS/eip-1967) | Three slot constants in [snapshot.js](../src/snapshot.js); implementation/beacon precedence, event signatures and caller-independent beacon recommendation. [Protocol tests](../test/protocol.test.js), [beacon tests](../test/beacon.test.js), [event tests](../test/events.test.js). Noncanonical/ambiguous slots remain evidence, not detection of every proxy. |
| [EIP-1898](https://eips.ethereum.org/EIPS/eip-1898) | Code/storage/call reads use one `{blockHash, requireCanonical:true}` selector; canonical and chain rechecks remain. Unsupported selectors fail; no numeric/latest fallback. [Snapshot](../src/snapshot.js), [RPC](../src/rpc.js), [protocol tests](../test/protocol.test.js). |
| [EIP-1167](https://eips.ethereum.org/EIPS/eip-1167) | Exact 45-byte deployed runtime and address bytes 10–29 only. [Matcher](../src/minimal-proxy.js) and [independent vectors](../test/fixtures/minimal-proxy/README.md). Vanity/PUSH0/creation/appended variants remain outside the matcher. |
| [Solidity ABI](https://docs.soliditylang.org/en/latest/abi-spec.html) | Four-byte function selector and 32-byte left-zero-padded address return; [beacon decoder](../src/beacon.js), [implementation validation](../src/implementation.js). Nonzero, exact-length return and gas/body/time ceilings are additional local policy. |
| [EIP-55](https://eips.ethereum.org/EIPS/eip-55) | Optional exact-case address check uses lowercase ASCII hex without `0x`; [validation](../src/validate.js), [checksum tests](../test/checksum.test.js). Stored addresses remain canonical lowercase. |
| [EIP-1474](https://eips.ethereum.org/EIPS/eip-1474#value-encoding) and [Ethereum JSON-RPC](https://ethereum.org/developers/docs/apis/json-rpc/) | Compact hex quantities, two hex digits per data byte, distinct zero/empty representations; [validation](../src/validate.js), [protocol corpus](PROTOCOL-CORPUS.md). EIP-1474 is marked Stagnant; uint256 and byte caps are application policy, not claims every client implements every method. |
| [EIP-234](https://eips.ethereum.org/EIPS/eip-234) | Single-block logs use blockHash; [events](EVENTS.md). Bounded numeric range queries, rechecks and incomplete coverage are a separate [range contract](EVENT-RANGES.md), not an implicit fallback from single-block reads. |
| [JSON-RPC 2.0](https://www.jsonrpc.org/specification) | Exact version, matching request ID and exclusive result/error; [RPC](../src/rpc.js), [protocol tests](../test/protocol.test.js). No generic signing or transaction methods. |
| [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259) | UTF-8 and object member semantics; duplicate decoded-key rejection, BOM refusal and depth 6 are explicit project policy. [Strict parser](../src/strict-json.js), [saved-file regression](../test/files-diff.test.js). JSON grammar alone does not forbid all duplicate objects. |
| [RFC 9110 §10.2.3](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3) | Retry-After integer seconds/HTTP-date; [bounded parser](../src/retry-after.js), [rate-limit tests](../test/rate-limit.test.js). The 30-second/128-character limits and duplicate refusal are local policy. |

A slot or matching runtime does not establish execution behavior, an upgrade,
safety, finality or complete proxy coverage. Beacon calls use the proxy as caller;
the provider's answer cannot prove caller independence. Genesis equality does
not prove ancestry, honesty or a unique network. Event omissions cannot prove
absence of changes. Provider comparisons report agreement/disagreement without
selecting a truth source. `synthetic` means demonstration; `rpc` in a saved file
is an unauthenticated label. No real-chain request was made in this review.

## Finding and narrow repair

The old `readSnapshot` used replacement UTF-8 decoding plus `JSON.parse`, unlike
the newer strict readers. A valid snapshot prefixed with a second `source` key
was accepted by inspect/diff/migrate with last-key-wins semantics. An escaped
`\u0073ource` duplicate and nested number duplicates could likewise hide values;
an invalid UTF-8 byte in an overwritten value could disappear before validation.
This was a real gap, not a newly generated test-count target.

Five new regression tests failed against the old code (four version controls and
one CLI integration), then passed after routing the bounded saved bytes through
the existing fatal UTF-8 / decoded-key / depth-6 parser. Independently authored
v1–v4 controls in the [existing corpus](../test/fixtures/protocol-corpus/controls.json)
are retained. Cases cover root/escaped/nested duplicates, overwritten excessive
nesting, malformed UTF-8, BOM, exact file limits and one byte over. CLI assertions
check empty stdout, safe SNAPSHOT errors, no migration output and unchanged
source bytes/mode/mtime. Existing valid fixtures/output remain unchanged.

This deliberately tightens malformed saved-file acceptance without introducing a
schema or command. Parse errors retain SNAPSHOT up to 512 KiB and FILE_READ above
that threshold, matching the previous size-error precedence; valid v2–v4 files
still accept up to 768 KiB. All saved-snapshot callers now reject duplicate keys.
The default legacy capture RPC decoder is still replacement-decoding JSON.parse;
its bounded envelope/result checks remain, but it does **not** promise duplicate
key or fatal UTF-8 rejection. Strict event/proxy-path/diagnostic RPC profiles opt
in separately. This review does not silently redefine that transport contract.

## Format, identity and migration audit

[Snapshot validation](../src/snapshot.js) rejects unknown/missing fields at each
schema level, noncanonical numeric/hex strings, malformed timestamps and
contradictory implementation/genesis/provenance combinations. Full uint256
strings and raw 32-byte words are retained. [Diff](../src/report.js) compares
actual code/word bytes; fingerprints are display/provenance data, not a substitute
for byte equality. Empty code is an available observation; skipped/not-recorded
implementation is unavailable and never an unchanged/empty observation.

[Migration](../src/migration.js) and the [migration contract](MIGRATION.md) agree:

| Input → output | Preserved and added |
| --- | --- |
| v1 → v3 | All common fields including capturedAt/raw words/code; implementation not-recorded; fromVersion 1 |
| v2 → v3 | Entire implementation observation/skip/provenance and common fields; fromVersion 2 |
| v1/v2 → v4 | Same preservation, original fromVersion 1/2; genesis not-recorded only |
| v3 → v4 | Existing implementation and original fromVersion retained; genesis not-recorded only |

Direct/via-v3 conversions agree. No new timestamp, guessed genesis (even for
block zero), network backfill, in-place migration or downgrade is permitted.
Original bytes/mtime/mode are the backup; output serialization may differ.
[Migration tests](../test/migration.test.js) and [genesis tests](../test/genesis.test.js)
cover independent expected fixtures, all observation states, exact integers,
source aliases, concurrent writers, preservation and no RPC/env access.

Diff requires equal snapshot versions, target/chain/source identity and
nondecreasing block number. V4 additionally requires two equal **observed**
genesis hashes: two unknowns, including self-diff, fail GENESIS_UNAVAILABLE;
different observed hashes fail GENESIS_MISMATCH. Same-height different hashes
and same-hash contradictory evidence remain notices, not invented ancestry.
V1/v2/v3 comparisons retain their older chain-ID-only identity limitations.

## Operating limits and completion audit

These are input/work budgets, not universal wall-time, RSS, durability or
stdout-delivery guarantees. Detailed contracts linked below remain authoritative.

| Surface | Current bounds / source |
| --- | --- |
| Snapshot / code | 512 KiB v1; 768 KiB v2–v4 including whitespace; 128 KiB each target/implementation blob; [protocol](PROTOCOL.md) |
| RPC / beacon | 1 MiB ordinary body, 16 KiB headers; 100–60000 ms whole attempt (default 10000); beacon 4 KiB, 100000 gas, at most min(T,5000) ms; [protocol](PROTOCOL.md) |
| Capture / retry / batch | 8 base reads, at most 13 with options before retries; 0–3 retries (default 0); a 100–600000 ms deadline is required only for retries > 0; a standalone deadline is allowed; retry delay retains a worker; 1–32 selected targets, concurrency 1–8; 16 KiB config; [configuration](CONFIGURATION.md) |
| History / retention | 128 indexed observations, 512 names, 4 KiB index/header records; indexed/pending snapshots validated; stages type/size-checked; copy-based retention keeps baseline/original ordinals and explicit gaps; [history](HISTORY.md), [measured work bounds](HISTORY-PERFORMANCE.md) |
| Watch / stability | 1–128 attempts, interval 100–60000 ms, duration 100–600000 ms, stability 1–16; [watch](WATCH.md), [stability](STABILITY.md) |
| Revalidation | At most 128 linked headers / 134 requests, original history limits; [revalidation](REVALIDATION.md) |
| Events / ranges | 256 logs / 4096 transactions for a single block; range 32 blocks, 63 pages, 258 requests, 16 MiB bodies, 1024 received / 512 unique logs, 2 MiB report; [events](EVENTS.md), [ranges](EVENT-RANGES.md) |
| Proxy path | 1–16 visits, at most 87 requests, 8 MiB bodies, 128 KiB report; [proxy path](PROXY-PATH.md) |
| Provider profiles | 11/22 requests and 4/8 MiB aggregate bodies for one/two sources; 32/64 KiB report; attempt ≤10000 ms, deadline ≤60000 ms; [check](PROVIDER-CHECK.md), [compare](PROVIDER-COMPARE.md) |
| Other offline reports | Minimal proxy 8 KiB; rules file 4 KiB and report 32 KiB; export 32 KiB; correlation input 2 MiB/output 4 MiB; [minimal proxy](MINIMAL-PROXY.md), [rules](COMPARISON-RULES.md), [export](EXPORTS.md), [correlation](CORRELATION.md) |
| Source archive | 512 tree entries, 256 selected paths, 512 KiB/blob, 8 MiB total source, 9 MiB archive; [packaging](PACKAGING.md) |

Success normally exits 0, validation/I/O failures 1 with fixed safe stderr and
empty pre-success stdout. Exceptions are deliberate report contracts: diff exits
2 for changes only with --exit-code; rules can report incomplete with 1;
provider-compare disagreement is 2, incomplete is 1; batch/watch failures,
pending history verify and incomplete ranges/path limits can return reports
with 1. Timeline/correlation can succeed with unavailable evidence. Broken-pipe
EPIPE remains exit 0, so exit status alone does not certify delivery.

[Cancellation](CANCELLATION.md) commits live snapshot/batch work immediately
before synchronous stdout writing, after close/drain/final signal check. The
first handled SIGINT/SIGTERM yields 130/143; owned unfinished outputs roll back,
foreign/substituted files survive, cleanup failure remains explicit. Watch
commits per observation and retains earlier files/session directory. History
commits only an immutable index entry after the complete snapshot; explicit
recovery never imports unrelated pending files or sweeps stages. Offline
commands keep ordinary OS signal handling. [Cancellation tests](../test/cancellation.test.js),
[watch file tests](../test/watch-files.test.js), [history tests](../test/history.test.js)
and [retention tests](../test/retention.test.js) exercise those actual boundaries.

Filesystem guarantees differ by path: legacy inspect/diff/migrate accepts a
final symlink to an ordinary source and has bounded descriptor reads, but no
path identity/race guarantee. New history/export/rules/minimal-proxy readers
reject final symlinks/special files and check identity/size/mtime around reads.
All require trusted directories; checks do not secure a hostile directory.
Hard-link no-overwrite publication needs filesystem support, POSIX modes are
subject to umask, atime may change, SIGKILL/I/O failures can leave temporary or
pending state, and directory-fsync/power-loss durability is not promised.
[Platform evidence](PLATFORMS.md) records actual macOS/Linux observations; it is
not Windows/network-filesystem certification. See [platform tests](../test/platform-files.test.js).

## Reproduce and identify the evidence

Run from the checkout with Node 22+, Git and tar, allowing loopback listeners:

```sh
export npm_config_offline=true npm_config_update_notifier=false
node --test --test-name-pattern='release review' test/files-diff.test.js
node --test --test-reporter=tap test/files-diff.test.js test/migration.test.js test/genesis.test.js test/inspect.test.js test/protocol.test.js test/beacon.test.js test/minimal-proxy.test.js
npm test
npm run check
npm run demo
node --check src/snapshot.js
node --check test/files-diff.test.js
git diff --check
```

Use [the packaging commands](PACKAGING.md) with an explicitly reviewed tree or
commit and a new directory, independently inspect native tar inventory and every
manifest size/mode/blob/SHA-256, then run offline install, Node/direct help, demo
and full check from a new unpacked directory. Check all delivered local doc links
and relative imports. No source checkout files may satisfy missing imports.
Logs/archives stay local. The final handoff records exact source identity,
commands/exits/counts, artifact hashes, live origin SHA and exact CI job URLs.
A configured workflow or historical run is not a current pass.

## Recorded local verification — 2026-12-26

Node **22.22.3**, npm **10.9.8**, Darwin arm64. The five new regression tests
failed on the old reader; the repaired focused group passed **350** tests.
Packaging regressions passed **9**. Checkout `npm test` and `npm run check`
each passed **4373**, with zero failures/cancellations/skips; demo, both changed-JS
syntax checks and diff checks exited 0. Existing protocol, migration, genesis,
filesystem, cancellation, retention and corpus tests supply the broader evidence.

The preliminary archive used tree **`17c86bca4a5cd1d7f8225422c6e7dbc81b3d8704`**,
not a commit. It contains the repair/tests and initial review text, before this
results section, final stage-file wording correction and roadmap completion.
It has **201 source files + manifest**, **2,117,120 bytes**, archive SHA-256
`2efcbe10cb2d8509aeedb9dff6199afc4913363d4f70f3b2a8cecf0d3fade8c0`, manifest SHA-256
`0f0ba1715006113b138149178b8f97dbe729776f0ed2361873c32d2e4ab2e049`.
Independent Python tarfile/native tar inspection checked every entry, size,
Git blob ID, SHA-256, mode and normalized metadata. **258** local documentation
links/anchors and **191** relative runtime imports passed. In the new unpacking,
offline install, Node/direct help and demo exited 0; full check passed **4373**
(0 failed/cancelled/skipped). All **202** delivered files retained bytes/mode/mtime.

The final commit must be packaged and checked separately after committing;
those exact-source results and Node 22/24 CI status belong to the local handoff,
not the preliminary numbers above. No final-SHA CI or archive pass is implied
by this pre-commit record. The finite roadmap review is complete at source level;
publication is gated on the recorded checks and subsequent exact-commit CI.
