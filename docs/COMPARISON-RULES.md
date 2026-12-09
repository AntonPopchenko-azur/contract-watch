# Choose locally significant comparison fields

Run an offline comparison with an explicit rules file:

```sh
node bin/contract-watch.js diff examples/before.json examples/after.json \
  --rules examples/comparison-rules.json
node bin/contract-watch.js diff examples/before.json examples/after.json \
  --rules examples/comparison-rules.json --json --exit-code
```

The first command prints a text report and exits 0 for a complete comparison.
The second prints JSON and exits **2** for the example's selected changes.
Neither command connects to a chain or changes any input file. The checked-in
[secret-free rules example](../examples/comparison-rules.json) is:

```json
{
  "kind": "contract-watch-comparison-rules",
  "schemaVersion": 1,
  "fields": ["target-code", "implementation-slot", "admin-slot", "beacon-slot"]
}
```

Rules express which observed differences matter to **your local report**. They
never remove factual changes or notices, choose a trusted provider, or imply
contract safety. Each report shows all six supported fields, marking selected
and excluded entries. A change in an excluded field remains a visible change.
Without `--rules`, legacy diff text/JSON v1–v4 and exit behavior are unchanged.

## Rules format and field order

The object has exactly the three keys shown above. Version must be numeric `1`;
`fields` must contain **1–6 unique strings** from this closed list. Order in the
input file is immaterial: reports always use the following canonical order:

| Field identifier | Compared observation |
| --- | --- |
| `target-code` | Complete saved target code bytes |
| `implementation-slot` | All 32 raw bytes of the EIP-1967 implementation word |
| `admin-slot` | All 32 raw bytes of the EIP-1967 admin word |
| `beacon-slot` | All 32 raw bytes of the EIP-1967 beacon word |
| `implementation-address` | Separately observed implementation address, with matching provenance |
| `implementation-code` | Separately observed implementation code bytes, with matching provenance |

The last two fields refer to the saved implementation observation in v2–v4,
including beacon resolution when recorded. They do not infer an address from a
slot in v1. There are no wildcards, arbitrary paths, aliases, expressions, eval,
regular expressions, templates, weights or safety scores. Unknown/missing keys,
wrong types/versions, empty selections and duplicate fields fail.

Code comparisons use exact bytes, including valid empty code. SHA-256 and byte
length are display details only. Raw words are never truncated: noncanonical
high bytes can change even when low address bytes agree. Zero words are valid
observed data. Quantities remain exact strings, with BigInt used for ordering.

## Availability, contradictions and exits

Both snapshots are fully validated before any fields are selected. Matching
schema version, target, chain ID, source kind and nondecreasing block number
remain mandatory. V4 additionally requires matching **recorded** genesis hashes;
unknown or different genesis is an error. Rules cannot bypass validation of an
excluded field or change these compatibility requirements.

Each field has `status: changed|unchanged|unavailable`. Implementation comparison
requires both observations to be `observed` or `no-code` with the same provenance:
both direct-slot, or both beacon with the same beacon address. `no-code` is valid
empty code. V1 has no separate observation (`absent-in-version`); `skipped`,
`not-recorded` and `provenance-changed` remain unavailable, never unchanged or
empty. Values that were actually observed remain visible even when provenance
prevents comparing them. A missing side is null and its reason/status remains
in the field and the full factual comparison.

The independent `significance.status` is determined in this order:

1. Invalid inputs, file/read/output failures or incompatible snapshots: **error**,
   empty stdout, fixed safe stderr, exit 1. No report exists.
2. Any selected unavailable field, or any `INCONSISTENT_BLOCK_DATA` notice:
   **incomplete**, a report on stdout, empty stderr, exit 1 in both modes.
3. At least one available selected field changed: **changed**, a report, default
   exit 0; with `--exit-code`, exit 2.
4. Otherwise: **unchanged**, a report, exit 0 in both modes.

`significance.changed` and `changedFields` retain observed selected changes even
when the overall result is incomplete. They do not assert completeness. An
unavailable **excluded** implementation field alone does not block significance.
Same-hash contradictions block it even when the conflicting field was excluded;
all original notices and values remain visible. Same-height/different-hash pairs
retain `SAME_HEIGHT_DIFFERENT_HASH` without choosing a branch or automatically
blocking an otherwise available comparison. A not-recorded implementation
versus an available one does not itself invent a same-hash contradiction.

Always check exit status **and** whether stdout contains a report. In rules mode,
exit 1 can mean either a reported incomplete comparison or an error with empty
stdout. No partial error document is emitted. These rules do not redefine the
[legacy diff exit contract](../README.md#capture-a-snapshot).

## Separate report v1

JSON uses `kind: contract-watch-rules-diff`, `schemaVersion: 1`, `mode: offline`.
It is a separate wrapper, not a new meaning for existing JSON diff v1–v4:

- `rules` contains the complete normalized rules object and canonical field order.
- `significance` contains `status`, `changed`, ordered `changedFields`, ordered
  `unavailableFields`, and `blockedBy` (empty or `INCONSISTENT_BLOCK_DATA`).
- `fields` always contains all six entries in canonical order: `id`, `selected`,
  `status`, `reason` (null or the fixed availability reason), `before`, `after`.
  Code values contain `{bytes, sha256}`; slot values contain `{raw, status,
  address}`; implementation addresses are strings; missing values are null.
- `comparison` is the complete unchanged factual [JSON diff v1–v4](PROTOCOL.md#json-diff-contract-version-1)
  document. Its version matches the snapshots. It retains source, target, chain,
  blocks, recorded genesis, all changes, notices, and separate implementation
  endpoints, availability, provenance and changes when the version supports them.
- `caveats` contains fixed scope/evidence explanations.

Text presents the same significance, source/version, exact block numbers and
hashes, genesis, notices, all selected/excluded field values, and recorded
implementation endpoints/provenance. It keeps complete raw words even when they
encode ordinary addresses. Neither representation contains paths, rules filenames,
RPC URLs, arbitrary input strings, environment values, stacks or raw error text.
The applied selection is reproducible, not a persistent policy registration.

## Explicit file and output bounds

`--rules FILE` may appear before, between or after the two snapshot paths; it is
accepted once, alongside optional `--json` and `--exit-code`, each once. Missing
values, repeated/unknown flags, `--rules=FILE`, capture options and extra paths
fail with `USAGE`. Prefix a rules filename beginning with `-` with `./`. There is
no implicit rules file, `.env`, config lookup, interpolation or environment access.

| Input/output | Bound |
| --- | --- |
| Rules | **4 KiB**, including whitespace, 1–6 fields |
| Each v1 snapshot | **512 KiB** |
| Each v2/v3/v4 snapshot | **768 KiB** |
| Each target/implementation code blob | **128 KiB** decoded |
| JSON nesting | **6** containers maximum for each input |
| Text or JSON stdout | **32 KiB**, checked before one write |

Rules mode uses the established bounded reader for **all three inputs**. Only
regular files are accepted; final symlinks, broken links, directories, FIFOs and
sockets fail. Open is read-only, nonblocking and no-follow. It checks named/open
inode and mode, file size, actual bytes (reading at most limit + 1), and descriptor/
path size and mtime around each read. V1's smaller limit is checked after parsing
under the common 768 KiB read ceiling. Read/stat/open/close failures suppress
output; handles close before parsing/reporting. Close failures are not ignored.

Strict fatal UTF-8 rejects malformed encoding and BOM. Duplicate decoded JSON
keys, excessive nesting, malformed JSON and invalid snapshot/rules fields fail.
Physical snapshot read failures use `FILE_READ`, invalid snapshot data `SNAPSHOT`,
rules file/schema failures `RULES_INPUT`, and output excess `RULES_REPORT`.
Existing identity/version/order errors keep their codes. All messages are fixed.

Bytes, mtime and permissions are not changed by the command; normal filesystem
access-time updates are outside this promise. Reads are sequential, independently
checked, **not an atomic three-file snapshot**. Use stable files in directories
you control: parent path components are not pinned and concurrent hostile writers
or restored metadata can evade these checks. A file may change after its read;
the report describes the bytes read, not a promise that files remain unchanged.
Filesystem I/O and stdout have no hard time bound. Ordinary offline signals and
external shell redirection retain their existing process/delivery limitations.

No RPC, capture, migration, history/watch/provider integration, cache, writes,
Markdown/HTML export or background activity occurs. Local source labels and
matching genesis do not authenticate data or prove provider honesty, ancestry,
finality, upgrades or safety. See the [independent fixtures](../test/fixtures/comparison-rules/README.md).
