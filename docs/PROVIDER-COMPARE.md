# Compare two explicitly chosen providers

Use `provider-compare` when you want to compare one target's code and three raw
EIP-1967 storage words at one specified block hash:

```sh
node bin/contract-watch.js provider-compare --address "$TARGET" --chain-id "$CHAIN_ID" \
  --genesis-hash "$GENESIS_HASH" --block-hash "$BLOCK_HASH" \
  --rpc-first-env FIRST_RPC --rpc-second-env SECOND_RPC
```

Supply an expected positive chain ID, nonzero genesis and block hashes, and both
endpoints explicitly. Each source independently accepts either `--rpc-first URL`
or `--rpc-first-env ENV`, and either `--rpc-second URL` or `--rpc-second-env ENV`.
You can mix URL and environment forms. Prefer environment references for URLs
containing secrets. No endpoint or environment name appears in reports/errors.
There is no default RPC, config discovery, latest lookup or automatic capture.

The sources run sequentially: first completes or stops, then second starts.
Names denote invocation order only. No source is selected as truth or ranked.
These are **non-simultaneous provider-relative observations**, not a quorum or
independent verification. Identical endpoints are allowed; different URLs also
do not prove different infrastructure or provider independence.

## Read the result and exit status

A completed invocation emits one separate JSON v1 document with empty stderr:

| Exit | Overall `status` | Meaning |
| --- | --- | --- |
| **0** | `agreement` | Both bindings verified and all four exact byte comparisons agree |
| **2** | `disagreement` | All four comparisons available, at least one differs |
| **1** | `incomplete` | At least one field unavailable or not tested; available disagreements are still retained |

Each of `fields.code`, `fields.implementation`, `fields.admin`, `fields.beacon`
has `status: agreement|disagreement|unavailable|not-tested`, a fixed `reason` or
null, and two separately identified observations. Code equality compares the
complete normalized byte strings in memory, **not fingerprints alone**. Output
shows byte length, empty/nonempty state and SHA-256; it does not contain code.
Slots compare all 32 bytes, retaining raw words and empty/address/noncanonical
labels. Different high padding is disagreement even with identical low address
bytes. Empty code and zero words are valid observations and can agree or differ.

A missing, failed or skipped observation never becomes empty data or agreement.
`not-tested` means both field probes were skipped. Otherwise inability to compare
is `unavailable`. A source observation has `availability: available` only if its
probe passed and that source's complete identity binding verified. An observation
may still be unavailable to the **pair** because checked headers contradict.
Earlier results remain visible after late failures, with unverified/invalidated
binding; their presence must not be interpreted as a successful comparison.

Invalid input, missing/invalid selected env, exhausted **whole** deadline, total
request/body/output cap or unexpected internal error produces empty stdout,
fixed safe stderr and exit 1. A handled first SIGINT/SIGTERM produces empty stdout
and exit **130/143**. Check stdout and exit status together: exit 1 alone does not
mean a JSON report exists. Shell redirection is outside the program's file policy.

## Independent checks and contradictory headers

Each source uses the fixed [pinned-state profile](PROVIDER-CHECK.md#inputs-and-fixed-sequence):

1. Expected chain ID, expected block-0 genesis header, selected block by hash,
   and the canonical header at that selected number.
2. Target code, implementation slot, admin slot, beacon slot.
3. Canonical header, genesis header and expected chain ID again.

All four state reads use exactly `{blockHash: input hash, requireCanonical: true}`.
Numeric requests are header checks only; there is no numeric/tag state fallback.
Headers compare normalized `number`, `hash`, `parentHash`, `timestamp`, preserving
uint256 quantities exactly. Nonzero hashes, genesis height/parent shape and
height 0/1 consistency are required. Other bounded header fields are not compared
or independently hashed. Headers and chain identity are not authenticated.

A source's `identity` is `verified`, `unverified` or `invalidated` with precisely
the [provider-check meanings and continuation rules](PROVIDER-CHECK.md#failure-meanings-and-continuation).
Every source has eleven ordered probe entries, including dependent not-tested
entries. A before/after failure stops that source. Only well-formed state RPC
method/resource-not-found, invalid-params or generic rejection permits independent
remaining state probes and final checks; storage method-not-found skips later
storage requests. Ordinary source failure, including local byte/body limits,
HTTP/transport/attempt timeout or identity contradiction, still permits the
second source if cancellation and the shared budgets permit. There are no retries.

Additionally, independently validated initial genesis and selected headers are
compared across sources. `contradictions` preserves both headers, the subject
and differing fields, even if a source later fails. Same selected hash with a
different number, parent or timestamp prevents **all** state comparisons. Same
genesis hash with conflicting checked metadata does too. Pair `binding` is
`contradictory` if such evidence exists, otherwise `verified` only if both source
bindings verified, otherwise `unavailable`. This exposes inconsistency without
deciding which response is true. Late within-source contradictions remain in
that source's failed probe and invalidate earlier passes.

## Report v1 contract

`kind: contract-watch-provider-compare`, `schemaVersion: 1`,
`profile: pinned-state-v1`, `source: rpc` identify this independent report. Common
provenance is `address`, exact decimal `chainId`, `expectedGenesisHash`, `blockHash`
and `selector`. No snapshot/history/watch format is changed.

- `endpointEquality: identical|different` compares normalized URL strings only;
  it reveals no URL and conveys no independence evidence.
- `sources` has two entries in order, with `id: first|second`, profile `status`,
  `identity`, all `probes`, and real `verification` start/completion times,
  request/body counters and passed/failed/not-tested counts. The common root
  provenance applies to each source. Failed/unread probes have null results.
- `fields` retains each observation's `sourceId`, `probeId`, `availability`,
  `binding` and validated result or null. Reasons are `both-not-tested`,
  `header-contradiction`, `source-binding-unavailable`, `observation-unavailable`
  or null. Source probes retain fixed safe errors and skip dependencies.
- `status`, `binding` and `contradictions` follow the rules above. Missing fields
  take precedence over disagreement only for the overall status/exit.
- Root `verification` records real invocation times and total request/body
  counters. `limits`, `notTested` and fixed `caveats` describe scope and bounds.

Strict fatal UTF-8 JSON rejects BOM, duplicate decoded keys and nesting beyond
six; JSON-RPC envelopes require the exact ID, version and result XOR error, with
no unknown envelope/error keys. Numeric errors are classified without retaining
raw message/data. Result quantities are canonical uint256, storage words exact
32-byte DATA, code even-length bounded DATA. URLs, raw errors, stacks, headers,
paths, variable names and arbitrary input strings never appear in output.

## Finite limits and cancellation

Optional `--timeout-ms` accepts canonical decimal **100–10000**, default **5000**.
`--deadline-ms` accepts **100–60000**, default **30000**, shared across the whole
active invocation. Both endpoint definitions and all common input are validated
before either env read or RPC; selected own env properties resolve once per source
before requests. The deadline starts after option validation and includes env
resolution, both profiles, comparison and serialization; it never resets for
the second source. Unknown/repeated/missing flags, `--flag=value` and positional
arguments fail. No retry, custom method, slot, calldata, traversal or file option.

| Resource | Per source | Entire invocation |
| --- | --- | --- |
| Physical requests | **11** | **22** |
| Active HTTP requests / retries | **1 / 0** | **1 / 0** |
| Per-response body / headers | **1 MiB / 16 KiB** | Same per response |
| Counted response bodies | **4 MiB** | **8 MiB** |
| Decoded code | **128 KiB** | **256 KiB** (two blobs) |
| Serialized stdout | No separate source output | **64 KiB**, before one write |
| Attempt timeout | min(T, remaining D) | At most **22 × T**, further bounded by D |
| Monotonic active deadline | Remaining shared D | **D ≤ 60000 ms** |

Bytes are counted before retention. The detecting over-limit chunk may have
arrived but is not appended; counters can include it. A local cap stops that
source. If the total cap is exceeded, no partial report is emitted. Error HTTP
bodies need not be consumed. Code bytes are checked per response; two bounded
blobs enforce the aggregate code limit. No hidden requests/batches, retry waits,
cache, file reads/writes, logs, beacon calls, arbitrary RPC or background work.

The [live cancellation lifecycle](CANCELLATION.md) stops request admission,
aborts active HTTP, drains it, and suppresses stdout before the existing final
commit point. No outputs are owned on disk. The first handled signal wins even
at the final report turn. Transport resources close before advancing to another
request/source or report. Deadline/cancellation is not a hard process or pipe
clock guarantee: DNS/close, blocked event loops, SIGKILL, crashes and external
output delivery can intervene. No durable checkpoint or automatic resume exists.

## Evidence and compatibility

Primary sources checked 2026-12-04: [EIP-1898](https://eips.ethereum.org/EIPS/eip-1898#specification),
[EIP-1967](https://eips.ethereum.org/EIPS/eip-1967#specification), and
[JSON-RPC 2.0](https://www.jsonrpc.org/specification#response_object).
See [independent pair vectors](../test/fixtures/provider-compare/README.md).
Agreement establishes only byte agreement between these checked responses.
Neither matching genesis nor matching metadata proves ancestry, uniqueness,
finality, honest EIP-1898 enforcement, authenticity, provider independence,
proxy behavior, an upgrade or safety. There is no majority, quorum, source
ranking or preferred fallback. Existing provider-check v1 output and all other
commands retain their formats, defaults and legacy errors.
