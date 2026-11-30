# Bounded proxy-address observations

Added for roadmap item 36, completed 2026-11-30. Explicitly select one root,
expected identity, block hash, endpoint and finite visit limit:

```sh
node bin/contract-watch.js proxy-path --address "$ROOT_ADDRESS" --chain-id "$CHAIN_ID" \
  --genesis-hash "$GENESIS_HASH" --block-hash "$BLOCK_HASH" --max-visits 8 --rpc-env MY_RPC
```

Set these values to your intended target, positive chain ID and nonzero 32-byte
hashes. `MY_RPC` is one existing environment variable; `--rpc URL` is the mutually
exclusive alternative. There is no default endpoint, config/file discovery,
`.env` loading, interpolation, latest lookup, retry, rebinding or fallback.
No files or transactions are written. Existing snapshot v1–v4, minimal-proxy,
history, events, watch and other CLI/report contracts remain unchanged.

## What is being followed

This is a sequence of **independent address observations** at one block. At each
visited address it reads that address's code and its own three EIP-1967 storage
words. Each node records `codeAddress`, `storageAddress` and the hash selector.
Reading storage at implementation address B does not model executing B under
proxy A's storage. [DELEGATECALL retains the caller's storage/address context](https://docs.soliditylang.org/en/latest/introduction-to-smart-contracts.html#delegatecall-and-libraries).
The report therefore never calls the sequence a proven execution path or returns
an effective/final implementation. `executionPath` and `completeness` remain
`unverified` for every outcome.

Primary sources checked 2026-11-29:

- [EIP-1167 specification](https://eips.ethereum.org/EIPS/eip-1167#specification):
  only the exact deployed 45-byte PUSH20 runtime, with target bytes 10–29.
  Reuse the [minimal-proxy matcher](MINIMAL-PROXY.md); vanity PUSHn, PUSH0, init
  code, appended bytes and other forms do not match this pattern.
- [EIP-1967 slots and beacon](https://eips.ethereum.org/EIPS/eip-1967#specification):
  retain raw implementation/admin/beacon words. These are storage evidence;
  nonempty ordinary code plus a populated slot does not prove delegation.
- [EIP-1898](https://eips.ethereum.org/EIPS/eip-1898#specification): every code,
  storage and fixed beacon call uses `{blockHash, requireCanonical: true}`.

## Deterministic selection and stops

Read code and all three slots even when code is empty. Preserve all canonical
candidate sources in order: exact minimal-runtime target, direct implementation
slot, then beacon-slot pointer. A zero slot is empty, not a target; a zero target
embedded in a matching minimal runtime remains explicit. Never truncate
noncanonical high address bytes. Apply this policy in order:

| Condition | Stop/action |
| --- | --- |
| Empty code | `empty-code`; retain slots/sources, follow nothing |
| Any noncanonical slot, including admin | `noncanonical-slot`; retain every raw word/source |
| More than one source | `ambiguous-sources`, even if candidate addresses agree; no beacon call |
| No source | `no-supported-target`; ordinary and unsupported forms remain unknown |
| Exactly one minimal/direct source | Use all 20 observed address bytes |
| Exactly one beacon source | One fixed call, then use the strictly decoded return |

This is stricter than EIP-1967 slot precedence. A minimal match plus a populated
implementation/beacon slot also stops as ambiguous. Canonical admin-only storage
never selects a target. Sources remain visible when policy prevents following
them; a beacon source is explicitly a pointer to a beacon, not yet a delegate
target. No ranking, guessed resolution, alternate target or branch exploration
is performed.

The eligible beacon call has exactly `from: current node`, `to: observed beacon`,
`input: 0x5c60da1b`, `gas: 0x186a0` (100000), `value: 0x0`, and the shared selector.
Its response must contain exactly one nonzero, canonically padded ABI address.
Zero, malformed/noncanonical or trailing return bytes are `BEACON_RESULT` errors,
not empty-code or terminal evidence. Existing [fixed beacon rules](PROTOCOL.md#beacon-resolution-live-only)
are retained; no generic eth_call, gas estimation, caller sweep or state override.
Caller independence is not tested. Repeated beacon pointers can receive one call
per eligible node with that node as caller; auxiliary calls are not node visits.

For each selected delegate target, check **before any next-node network read**:

1. Zero address → `zero-target` (preserve zero/self flags independently).
2. Same as current address → `self-target`.
3. Already in visited nodes → `cycle`, retaining the original zero-based index.
4. Visit count reached → `visit-limit`, with explicit unvisited `nextAddress`.
5. Otherwise admit that address once and continue.

The root counts as visit 1. Root self-reference, A→B→A and returns to interior
nodes never reread those nodes. Cycle/self detection takes precedence over the
visit boundary. At most N nodes and N outgoing selected edges are retained.
N limits node reads, not EVM depth; a limited target is never silently reported
as a fully resolved chain. Even a policy stop cannot establish exhaustive proxy
coverage, target behavior, safety, upgrades or absence of other patterns.

## Interface and exit policy

Required values: `--address`, `--chain-id`, `--genesis-hash`, `--block-hash`,
`--max-visits`, and exactly one of `--rpc`/`--rpc-env`. Addresses are normalized
20-byte hex, chain IDs exact positive uint256 decimal/hex strings, hashes nonzero
32-byte hex. `--max-visits` is canonical decimal **1–16**, with no default.
Optional `--timeout-ms` is canonical decimal **100–60000**, default **10000**;
`--deadline-ms` is **100–600000**, default **30000**. Unknown/repeated flags,
positional arguments, missing values and `--flag=value` are rejected. No retries,
config, output file, custom slot, calldata, gas, depth or other selector option.
Validate every input before reading the single selected environment value once.

| Result | stdout | stderr | exit |
| --- | --- | --- | --- |
| Checked policy stop, including ambiguity/noncanonical/zero/self/cycle | JSON v1, status `stopped` | empty | 0 |
| Checked visit limit | JSON v1, status `limited`, unvisited target | empty | 1 |
| Unavailable/malformed/rejected read, invalid options, budget or identity failure | empty | fixed safe error | 1 |
| Handled SIGINT / SIGTERM before completion | empty | fixed cancellation error | 130 / 143 |

Exit 0 means that this finite observation policy stopped with all required
checks successful. It never means the proxy was fully resolved or safe.
An unavailable read at any intermediate node is a fatal read failure: earlier
nodes/edges are discarded from output, never published as partial success.
`RPC_REMOTE` covers a provider rejection (including pruned state/revert/unsupported
EIP-1898); `BLOCK_UNAVAILABLE` is a null header, `RPC_DATA` malformed state/header
data, and network/timeout/envelope errors keep their existing fixed categories.
No provider message, URL, environment name, path, stack or arbitrary input text
is copied into an error/report. There is no resume checkpoint or automatic retry.

## One-block protocol and exact budgets

Before visits: chain ID; genesis at number `0x0`; selected block by explicit hash;
canonical header at its returned number. Validate uint256 number/timestamp,
nonzero hash, parent shape and selected-genesis consistency. Bind and compare
the normalized `{number, hash, parentHash, timestamp}` fields. Extra block fields
are not report evidence; headers are not independently hashed or authenticated.

Each visit: code, then implementation/admin/beacon storage, then at most one
eligible fixed beacon call. Every state selector uses the same input hash and
`requireCanonical: true`; number lookups are **only header checks**, never a
state-read fallback. After every normal stop, including visit-limit, recheck
the canonical header, genesis and chain ID in that order. Any changed/missing/
malformed check suppresses the whole report. A provider that lies or changes and
returns between checks can evade finite observations; no ancestry/finality claim.

| Resource | Limit |
| --- | --- |
| Nodes | Required N, 1–16, including root |
| Requests | Exactly `7 + 4×V + B` on a checked report, where V ≤ N and B ≤ V; enforced maximum `7 + 5×N` ≤ **87** |
| Concurrent requests / attempts | 1 / exactly 1 per logical read; no retries |
| Ordinary response body | **1 MiB**, declared and streamed |
| Beacon response body / gas / time | **4 KiB** / **100000** / `min(T, 5000 ms, remaining deadline)` |
| HTTP headers | **16 KiB** per response |
| Aggregate response bodies | **8 MiB**, counted across all response chunks before storing them |
| Decoded code | **128 KiB** per node; at most N×128 KiB ≤ **2 MiB** |
| Serialized JSON stdout | **128 KiB**, checked before one stdout write |
| Invocation deadline | Monotonic D, default **30000 ms**, across RPC, selection, final checks and serialization |

Ordinary attempt timeout is `min(T, remaining deadline)`. Without the overall
deadline, the sum for a checked report is `(7 + 4×V)×T + B×min(T,5000)`.
Budget accounting includes all initial/final reads and auxiliary calls. Invalid
input makes zero requests; failures stop at the first failed attempt. Crossing
the aggregate limit destroys the current request; its detecting chunk may have
arrived but is not appended to retained bodies. HTTP error bodies need not be
consumed. These are application bounds, not exact process heap or wire-byte caps.
UTF-8, duplicate decoded JSON keys, depth six and envelope/result validation are
strict. Redirects/compression are refused; code is fingerprinted in the report,
with only a matched 45-byte runtime retained verbatim.

The [live cancellation lifecycle](CANCELLATION.md) applies with no owned files.
The first signal wins, active HTTP is destroyed and request close is awaited;
no new node/RPC starts. The completion point follows report construction, handle
drain and a final signal check, immediately before submitting full stdout.
Deadline checks occur before return; the final signal turn/output delivery is
not a hard process deadline. Slow DNS/close, blocked event loops, SIGKILL/crashes
and pipe delivery are not bounded cleanup guarantees. Shell redirection can
create a partial external file; ordinary broken-pipe behavior remains unchanged.

## JSON v1 fields

- `kind: contract-watch-proxy-path`, `schemaVersion: 1`, `source: rpc`, normalized
  `root`, exact decimal `chainId`, observed `genesis`, `block` and `selector` bind
  all nodes to the same invocation. No endpoint identity/authentication is claimed.
- `mode: independent-address-observations`, `executionPath`/`completeness:
  unverified`, `status: stopped|limited`, and `stop` identify the exact policy
  reason, node index, selected next address or null, and repeated node or null.
- `nodes` are visit-ordered, with zero-based `index`, `address`, explicit context,
  code byte length/SHA-256/pattern result/matched runtime, every slot position/raw
  word/status/address, candidate `sources`, and a fixed `beaconCall` or null.
  A call records method/from/to/input/gas/value/selector, raw return, decoded
  address and unverified caller independence. SHA-256 is not an Ethereum code hash.
- `edges` retain each selected link: from node/address, target address, target
  node index or null, source kind, evidence-node/field/source-index provenance,
  independent zero/self flags, disposition and unverified execution. An ambiguous
  node has sources but no selected edge. A limited edge has no target node.
- `verification` records actual start/completion timestamps, request/body/code
  counters and matching before/after identity/header observations. Timestamps
  describe this invocation, not when the block or a delegation was executed.
- `limits` records the selected/hard caps. Fixed `caveats` retain interpretation
  limits. Byte agreement does not prove provider honesty, behavior or safety.

See the [independent mixed fixtures](../test/fixtures/proxy-path/README.md).
Tests use loopback only, including malformed protocol/encoding, all visit bounds,
identity races, transport budgets, intermediate failures and real child signals.
