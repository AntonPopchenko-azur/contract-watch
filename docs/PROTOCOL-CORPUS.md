# Deterministic protocol corpus

Run from the repository root with Node.js 22+:

```sh
node fuzz/protocol-corpus.mjs
node fuzz/protocol-corpus.mjs --seed 00000001
node fuzz/protocol-corpus.mjs --list
```

This finite development corpus invokes the **real** strict JSON parser, snapshot
v1–v4 validator, quantity/chain/data/word and beacon decoders, strict export reader
and JSON-RPC client. It uses built-in Node modules only. File cases create their
own private temporary input and remove it after the read; transport cases bind
only `127.0.0.1` on an ephemeral port. No user history, input path, provider URL,
credentials, config or application environment is accepted. A sandbox needs the
same loopback capability as `npm test`. There is no background fuzz service.

## Replay a case

Case identifiers and input hashes are emitted by `--list`. Select exactly one:

```sh
node fuzz/protocol-corpus.mjs --seed c0ffee42 --case json/duplicate-escaped
node fuzz/protocol-corpus.mjs --seed 00000001 --case snapshot/v4/genesis-zero
node fuzz/protocol-corpus.mjs --seed c0ffee42 --case rpc/body-over-chunked
```

The first is valid JSON syntax with duplicate **decoded** keys. Its expected
strict-parser rejection is a passing test. The second is valid JSON but an invalid
snapshot. The last exercises the real streamed response byte limit. The report
contains IDs, byte counts, SHA-256 fingerprints, syntax classification and fixed
expected/actual outcomes. Raw inputs, results, error messages, stacks, paths and
URLs are not copied into it.

Use the same checkout and seed to reproduce a failure. The manifest binds case
order, identifiers, surfaces, bytes, expected syntax, expected outcome/value hash
and transport mode. Its oracle encoding distinguishes types, negative zero and
nonfinite native JSON numbers. The checked-in [manifest fingerprints](../test/fixtures/protocol-corpus/manifests.json)
freeze the reviewed inputs and expectations for the two CI seeds; they supplement,
not replace, semantic assertions.

`--seed` accepts exactly eight lowercase hex digits; the default is `c0ffee42`.
The explicit LCG uses 32-bit arithmetic, with no clock or `Math.random` as a case
source. Seeds vary duplicate-key spelling, JSON layouts and generated 256-bit hex
values; named structural mutations remain fixed. `npm test` runs **every case**
for `c0ffee42` and `00000001`. Other seeds are finite exploratory inputs, not a
claim that all 2³² seeds were tested. Temporary names and ports are OS allocations;
they do not enter corpus bytes or reports.

Only `--seed`, `--case`, `--list` and `--minimize` are accepted once each. `--list`
cannot combine with `--case`/`--minimize`; `--minimize` requires `--case`. `--help`
stands alone. No arbitrary input files, expressions, templates or endpoints exist.
Invalid flags/IDs or a harness-level failure exit 1 with empty stdout and a fixed
safe stderr message. A completed run exits 0 when expectations match, including
expected parser failures. A mismatch exits 1 with a complete safe JSON summary;
it records the total mismatch count and at most the first eight details, with an
explicit omitted count. Nothing is printed before the run finishes.

## Oracles and coverage

The [hand-authored controls](../test/fixtures/protocol-corpus/controls.json) are
invented synthetic snapshots, independent of production capture/migration/report
builders. Their tests assert literal raw words, exact integers above 2⁵³, empty
versus unavailable code, direct/beacon provenance and recorded/unknown genesis.
Mutations have explicit expected outcomes; mutation alone never implies rejection.

| Surface | Cases per seed | Scope |
| --- | ---: | --- |
| Strict JSON | 62 | UTF-8 malformed sequences; syntax/escapes/BOM; decoded duplicate keys; depth 5–8; valid primitives, Unicode and strings containing markup/brackets |
| Snapshot validation | 203 | v1–v4 controls; missing/unknown/type/canonical fields; dates; uint256; code limits; migration, skips, implementation provenance and genesis relationships |
| Strict export files | 8 | Exact 512/768 KiB bounds and +1 byte, with maximum code blobs |
| Quantity / chain / data / word | 28 / 9 / 15 / 12 | Canonical quantities, normalized CLI chain IDs, exact bytes/uint256, seeded hex, empty/odd/oversized values |
| Beacon ABI | 7 | Canonical padded nonzero address; case normalization; zero/padding/length/type failures |
| Strict JSON-RPC transport | 16 | Matched ID/version, result/error exclusivity, duplicate keys, UTF-8/depth, remote error, declared/streamed 1 MiB limits |

Three distinctions matter:

- Native JSON syntax and the application strict policy differ. Duplicate names
  and depth >6 can be syntactically valid but are rejected by the strict parser.
  `JSON.parse` with fatal UTF-8 decoding is a separate syntax cross-check, not a
  replacement for the strict parser being tested. Escaped lone surrogates and
  overflowing JSON numbers retain native parsing behavior; snapshots require
  their own typed/canonical fields and exact integer **strings**.
- RPC quantity/data normalization can accept uppercase hex; saved snapshots
  require lowercase canonical representations. Positive CLI chain IDs may be
  specified as padded hex and normalized to decimal. Empty data is not an empty
  quantity; noncanonical storage words remain valid raw snapshot evidence.
- A JSON-RPC result may be null, and this client's `strictJson` mode permits extra
  envelope members. Typed method consumers validate results later. Diagnostic
  mode has a separate closed-envelope contract and is not the mode exercised
  here. A remote error is an expected `RPC_REMOTE`, not an accepted result.

JSON syntax is grounded in [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259);
quantity/data distinctions follow [EIP-1474 value encoding](https://eips.ethereum.org/EIPS/eip-1474#value-encoding).
Duplicate rejection, depth/uint256/byte caps and saved-snapshot canonical forms
are application policy described in [PROTOCOL.md](PROTOCOL.md). These sources
were checked on 2026-12-15. The generator does not call a target validator to
choose its expected answer or duplicate its full validation implementation.

The regular test suite additionally checks source preservation, fresh temporary
root cleanup, closed descriptors, client close **before** RPC settlement cleanup,
safe export CLI failures, and malformed capture responses with no output/staged
files. Valid controls and the existing suite keep legacy output/schema/exit
compatibility. The older `readSnapshot` / default non-strict RPC paths are not
silently redefined as strict JSON readers by this increment. The later
[2026-12-26 release review](RELEASE-REVIEW.md) explicitly hardens readSnapshot
and adds file/CLI regressions; the legacy default RPC decoder remains separate.

## Bounded reduction of mismatches

```sh
node fuzz/protocol-corpus.mjs --seed c0ffee42 --case json/duplicate-escaped --minimize
```

With the current implementation this reports **`not-needed`**, because rejection
matches the oracle. It is not a discovered regression. On an actual eligible
mismatch, reduction tries compact JSON, root-key removal, then deterministic
chunk deletion. Every accepted step must shorten the bytes, preserve an independent
oracle guard, and reproduce the same observed mismatch category/error code.

Guards preserve semantic value for complex controls/relations, a required-key
absence with its schema context, a known decoded-duplicate witness, excessive
parsed depth, malformed UTF-8, or UTF-8-valid invalid JSON syntax. Some cases
require unchanged bytes. Guards do not call the target validator. This prevents
shrinking a valid control into invalid JSON or treating an unrelated valid snapshot
as another instance of the same invalid mutation.

The result records original/reduced length and SHA-256, signature, attempts,
probe counts, byte work, budget exhaustion and a replay recipe. `compact`,
`drop-key` (ordinal index) and `delete` (byte offset/length) steps contain no raw
input. The exported `applyReduction(originalBytes, steps)` in
[`fuzz/minimize.js`](../fuzz/minimize.js) reconstructs the reduced bytes in order;
verify its hash and oracle before saving a regression vector. It does not run
expressions or read files. Tests replay recipes and recheck the failure signature.

This is bounded local reduction, **not a proof of globally minimal input** or a
proof that two failures have the same internal cause. `unchanged` means no safe
shortening was found; `budgetExhausted` is explicit. File/transport cases and
inputs larger than 4 KiB are `ineligible` for automatic reduction but retain exact
seed/case replay. A discovered large or cross-field regression needs a separately
reviewed smaller vector, with an independent expectation, before claiming it is
minimal. Never weaken validation to make a corpus case pass.

Reducer tests inject deliberately broken probes to exercise real shrinking,
unchanged/budget-exhausted cases and signature preservation. They are labeled
test faults and are **not production findings**. No production regression vectors
were added in this increment because none were found.

## Limits and measured verification

| Resource | Bound |
| --- | --- |
| Generated cases | 512 maximum; currently **360 per seed** |
| One input | **1 MiB + 1 byte**, allowing response-limit rejection |
| Aggregate input bytes | **32 MiB per seed**; current inputs about 14.16 MiB |
| Generated container depth | At most **8**; strict target accepts at most 6 |
| Code payload | Controls at **128 KiB** per blob; explicit +1-byte failures |
| Execution | Sequential; 8 temporary file probes and 16 loopback requests per seed |
| RPC timeout | Existing **10 seconds per request**, no retries |
| Corpus/list output | **256 KiB**; at most 8 detailed mismatches |
| Automatic reducer input | **4096 bytes**, pure parser/validator surfaces only |
| Reducer work | **256 attempts, 128 target probes, 512 KiB probed bytes**, including initial probe |

Cases are yielded sequentially. Generation and aggregate budgets are checked
before each case is handed to the runner; no unbounded recursive discovery or
persistent corpus growth occurs. Reducer guards and candidates also count toward
the attempt budget. Existing readers and transport keep their file/body/type,
depth, byte, timer and close checks. Filesystem cleanup and stdout delivery do
not gain a hard wall-time or atomicity guarantee. GC/process RSS is not a fixed
function of input-byte limits; no fragile timing/RSS threshold is added to CI.

Verified **2026-12-15**, Node **v22.22.3**, Darwin arm64:

- Both CI seeds: **360 cases each**, 93 accepted controls and 267 expected
  rejections, **zero mismatches**. Exact input totals are 14,843,272 and 14,843,274
  bytes; reviewed manifest hashes are in the fixture linked above.
- Focused corpus/reducer/integration suite: **746 tests passed, 0 failed**
  (720 generated cases plus 26 parent/other checks).
- Duplicate-key and genesis-zero replay commands above pass; automatic reduction
  reports `not-needed`. Injected reducer faults verify the reduction machinery.

Coverage is finite and selected: this is not an exhaustive parser proof, a random
long-running campaign, a new RPC method, or supported-platform verification.
No production parser/validator changes or newly discovered regressions are claimed.
