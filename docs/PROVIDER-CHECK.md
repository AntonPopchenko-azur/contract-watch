# Check one provider's required reads

Added for roadmap item 37 on 2026-12-01. Use a separate, explicit diagnostic
before deciding whether to run a capture yourself:

```sh
node bin/contract-watch.js provider-check --address "$TARGET" --chain-id "$CHAIN_ID" \
  --genesis-hash "$GENESIS_HASH" --block-hash "$BLOCK_HASH" --rpc-env MY_RPC
```

Supply the intended target, expected positive chain ID and nonzero genesis/block
hashes. `MY_RPC` names one existing environment variable; `--rpc URL` is the
mutually exclusive alternative. There is no default endpoint or latest lookup.
Prefer an explicitly selected environment reference for a secret-bearing URL;
the tool never includes either the URL or variable name in output.

The fixed `pinned-state-v1` profile checks identity/header consistency, code and
the three EIP-1967 storage reads at this target and hash. A passed report means
all eleven concrete requests received valid responses and matching before/after
identity observations **in this invocation**. It does not establish support for
all Contract Watch features or prove that the provider honestly honored the hash
and canonicality selector. No capture starts automatically, and existing capture,
watch, path and event commands never consult this diagnostic or a cached result.

For two explicitly supplied endpoints, use the separate
[provider comparison](PROVIDER-COMPARE.md). This command's profile and v1 output
remain unchanged; a comparison is never started implicitly.

## Read the result

Every diagnostic report is one JSON v1 document on stdout with empty stderr:

- Exit **0**, `status: passed`: all profile probes passed.
- Exit **1**, `status: failed`: at least one failed or was not tested. Inspect
  each probe's fixed `outcome`, safe `error.code/message`, and `blockedBy`.
- `identity: verified` means this provider's initial/final chain, genesis and
  selected-header observations agreed. It is not independent authentication.
  A failed state probe can coexist with verified identity and a failed report.
- `identity: invalidated` means a validly shaped response contradicted expected
  chain/genesis/block identity or a prior checked header. All earlier passed
  probes retain their observed results but carry `binding: invalidated`.
- `identity: unverified` means required checks did not finish successfully.
  Earlier passed probes carry `binding: unverified`, never a checked snapshot.

Empty code (`0x`) and zero slots are **valid data**, not method failure or absent
responses. Noncanonical address padding is retained as a valid raw 32-byte word
with its anomaly label; this profile makes no proxy-selection or safety claim.
A failed/unread state probe has `result: null`, never fabricated empty code or a
zero word. Fingerprints use SHA-256, not Ethereum's code hash.

Invalid CLI/options, missing/invalid selected environment values, deadline
exhaustion, output-limit/internal errors have **empty stdout**, fixed safe stderr
and exit 1. They cannot publish a successful or partial diagnostic report.
Handled SIGINT/SIGTERM also have empty stdout, first-signal exits **130/143** and
the existing fixed cancellation error. Check exit status and stdout together:
exit 1 alone does not imply that a JSON report exists.

## Failure meanings and continuation

Classification uses validated numeric codes/statuses only, never provider
message/data matching. Raw messages, headers, envelopes, URLs, paths, environment
names, stacks and arbitrary input strings never enter reports or errors.

| Evidence | Outcome / fixed code | Meaning |
| --- | --- | --- |
| Well-formed JSON-RPC -32601 | `method-not-found` / DIAG_METHOD_NOT_FOUND | Endpoint reported that method unavailable for this request; no global or future support claim |
| Well-formed -32001 | `data-unavailable` / DIAG_RESOURCE_NOT_FOUND | Provider-reported missing resource under the EIP-1898 convention; cause/pruning remains unverified |
| Null header result | `data-unavailable` / BLOCK_UNAVAILABLE | No requested header observed |
| Well-formed -32602 | `request-rejected` / DIAG_INVALID_PARAMS | Parameter rejection, not proof of a missing method or unsupported EIP-1898 |
| Other well-formed RPC errors, including revert/pruning/limit codes | `request-rejected` / DIAG_REJECTED | Cause and method support remain undetermined |
| HTTP 401 / 403 | `authentication-failed` / DIAG_AUTH; `access-denied` / DIAG_FORBIDDEN | Check access/authentication outside the report; no secrets are displayed |
| HTTP 429 | `rate-limited` / DIAG_RATE_LIMIT | No wait, retry or capability conclusion |
| HTTP 500–599 or well-formed RPC -32603 | `server-failure` / DIAG_SERVER | Server/internal failure, not method absence |
| Other non-200 HTTP, including redirects | `http-failure` / RPC_HTTP | No redirect/fallback is followed |
| Connection/HTTP-header-parser failure / attempt timeout | `transport-failure` / RPC_NETWORK; `timeout` / RPC_TIMEOUT | No method-support conclusion |
| Malformed UTF-8/JSON/envelope/result or compressed response | `validation-error` / RPC_ENVELOPE, RPC_DATA or RPC_ENCODING | Refuse invalid evidence |
| Body/aggregate/request cap | `budget-exceeded` / RPC_SIZE, DIAG_BYTES or DIAG_REQUESTS | Stop at the local bound |
| Identity/header contradiction | `identity-error` / identity code | Invalidate earlier passes and stop |

A code of -32601 with a malformed error object, wrong ID, duplicate JSON key,
unknown envelope/error field or invalid encoding is a **validation error**.
A message saying “method not found” with another code never changes its
classification. Missing/pruned state cannot reliably be diagnosed from arbitrary
provider error text; no string heuristics are used. In particular, -32000 does
not establish unsupported EIP-1898, and -32005 never triggers subdivision here.

All before/after identity/header probes are critical: any failure stops further
requests. Among the four state probes, well-formed method-not-found,
resource-not-found, invalid-params and other generic RPC rejection can continue
to independent state probes and final checks. A method-not-found on storage
skips later storage probes (`not-tested`, `earlier-method-not-found`) rather than
pretending those distinct slot requests failed or passed. Code failure does not
block the independent storage method. Other state failures stop immediately.

After a critical failure, every remaining plan entry is `not-tested` with
`outcome: critical-failure` and the responsible probe ID in `blockedBy`, including
final checks that were not sent. No dependent request is reconstructed from
missing headers; no rejected request is repeated. An explicit new invocation
starts from the original inputs, without resume or automatic capture.

## Inputs and fixed sequence

Required: `--address`, `--chain-id`, `--genesis-hash`, `--block-hash` and exactly
one of `--rpc`/`--rpc-env`. Existing strict address/positive uint256 chain-ID/hash
validators apply, preserving exact integer strings and normalized hex. Both
hashes must be nonzero. Validate all options before reading the single selected
own environment property once or making any request. No `.env`, config, file,
endpoint, method, calldata or feature discovery.

Optional `--timeout-ms` is canonical decimal **100–10000**, default **5000**;
`--deadline-ms` is **100–60000**, default **30000**. Repeated/unknown flags, missing
values, positional arguments and `--flag=value` fail. There is no configurable
profile, retry, custom method, calldata, slot, gas, tags, second endpoint or output
file option. No file is read/written except normal program loading by Node.

| Order / probe ID | Request | Validation/result |
| --- | --- | --- |
| 1 `chain-before` | eth_chainId | Exact expected positive uint256 chain ID |
| 2 `genesis-before` | eth_getBlockByNumber(0x0, false) | Nonzero expected genesis hash, height 0 |
| 3 `block-by-hash` | eth_getBlockByHash(input hash, false) | Matching selected hash; genesis/height/parent consistency |
| 4 `canonical-before` | eth_getBlockByNumber(selected height, false) | Same checked header |
| 5 `code` | eth_getCode(target, selector) | Valid bounded byte data; length/SHA-256/empty or nonempty |
| 6–8 `storage-implementation`, `storage-admin`, `storage-beacon` | eth_getStorageAt(target, fixed slot, selector) | Exact 32-byte raw word and address-padding interpretation |
| 9 `canonical-after` | eth_getBlockByNumber(selected height, false) | Same header as before |
| 10 `genesis-after` | eth_getBlockByNumber(0x0, false) | Same genesis header as before |
| 11 `chain-after` | eth_chainId | Same expected chain ID |

All code/storage selectors are exactly `{blockHash: input hash,
requireCanonical: true}`. Numeric queries are header checks only, never a
state-read fallback. Headers bind normalized `number`, `hash`, `parentHash` and
`timestamp`; all quantities are uint256 strings, hash/parent shape is checked,
and height 0/1 relations to genesis must agree. Additional header fields are
bounded by transport but not returned or independently hashed/authenticated.

## Report v1 and bounds

`kind: contract-watch-provider-check`, `schemaVersion: 1` and
`profile: pinned-state-v1` identify this separate report. `source: rpc`, address,
decimal chainId, expectedGenesisHash, blockHash and selector bind the invocation.
`status` and `identity` have the meanings above. Each of eleven ordered `probes`
has `id`, `phase`, `method`, `status: passed|failed|not-tested`, `outcome`,
`blockedBy`, `binding`, `result` and `error`. Failed/unread entries have no result;
unread/failed entries use `binding: not-applicable`. Errors contain only a fixed
code/message, never raw provider numeric codes other than those described in
fixed wording. Successful results contain only the validated normalized fields.

`verification` records real start/completion timestamps, actual request/body
counters and passed/failed/not-tested counts. Counts refer to this invocation;
an accepted request is not a persistent capability registration. `limits`
records the bounds, and fixed `caveats` retain the scope/trust limits. `notTested`
explicitly lists logs, beacon calls, retries, archive ranges, block tags, other
targets/blocks and future support. Those features are not inferred from success.

| Resource | Hard bound |
| --- | --- |
| Requests / concurrency / retries | **11** / **1** / **0** |
| Per-response body / HTTP headers | **1 MiB** / **16 KiB** |
| Aggregate response bodies | **4 MiB** |
| Decoded target code | **128 KiB**, fingerprint only in report |
| Serialized stdout | **32 KiB**, checked before one write |
| Attempt timeout / monotonic deadline | T ≤ **10000 ms** / D ≤ **60000 ms** |

No probes beyond the fixed plan, RPC batches or background work are admitted.
Every attempt uses `min(T, remaining deadline)`; the maximum sum without D is
11×T, reduced by early stops/skips. D spans RPC, validation, plan/report building
and serialization; exhaustion suppresses the report. Body bytes are counted
before retention; an over-limit detecting chunk may have arrived but is not
appended. Declared and streamed per-response excess fails. HTTP error bodies
need not be consumed. UTF-8 decoding is fatal, duplicate decoded keys and depth
over six fail; JSON-RPC IDs and mutually exclusive result/error are strict.

The [live signal/drain lifecycle](CANCELLATION.md) applies with no owned files.
All failed/cancelled requests close before completion or another probe. The
final signal turn occurs after serialization, before complete stdout submission;
both successful and unsuccessful reports are suppressed by an earlier handled
signal. Deadline/signal/transport cleanup is not a hard process or pipe-delivery
guarantee: slow close/DNS, blocked event loops, SIGKILL and crashes can intervene.
Shell redirection can create an external partial file; no cache/checkpoint exists.

## Sources and evidence limits

Checked 2026-12-01 against [JSON-RPC 2.0 errors](https://www.jsonrpc.org/specification#error_object),
[EIP-1898](https://eips.ethereum.org/EIPS/eip-1898#specification) and
[EIP-1967 slot positions](https://eips.ethereum.org/EIPS/eip-1967#specification).
See [independent synthetic fixtures](../test/fixtures/provider-check/README.md).
These checks cannot prove honest hash/canonical enforcement, archive coverage,
provider authenticity, future availability, ancestry/finality, proxy behavior,
upgrades or safety. Existing commands/formats and their legacy safe errors are
unchanged; diagnostic classifications are enabled only for this profile.
