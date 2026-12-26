# Contract Watch roadmap

This is a finite plan of 45 useful increments, not a commit quota. Items 01–05
describe the single locally prepared 0.1.0 baseline on 2026-09-30; they do not
represent five commits or five published releases. Item 06 is confirmed by the
published baseline; item 07 activates pinned CI and makes both Node.js jobs the
release gate. The annotated `v0.1.0` tag records the successful verification run.
Item 08 adds the versioned offline JSON diff on 2026-09-30.
Item 09 adds an opt-in change exit status on 2026-10-01.
Item 10 adds offline inspection of saved snapshots on 2026-10-01.
Item 11 adds opt-in strict EIP-55 target validation on 2026-10-02.
Item 12 adds explicit canonical block-hash selection on 2026-10-02.
Item 13 adds capture at a fixed depth behind the initial latest head on 2026-10-03.
Item 14 adds opt-in live beacon implementation observations on 2026-10-03.
Item 15 adds separate implementation code observations in opt-in v2 on 2026-10-04.
Item 16 adds offline v2 implementation comparisons on 2026-10-04.
Item 17 adds explicit offline snapshot migration to v3 on 2026-10-05.
Item 18 adds opt-in genesis identity and strict v4 snapshots on 2026-10-05.
Item 19 adds explicit single-target local configuration on 2026-10-06.
Item 20 adds explicit sequential multi-target capture on 2026-10-06.
Item 21 adds opt-in shared blocks per expected-chain group on 2026-10-07.
Item 22 adds bounded concurrent batch admission on 2026-10-10.
Item 23 adds opt-in transient retries and active capture deadlines on 2026-10-11.
Item 24 adds bounded opt-in HTTP 429 waits and testable wait cancellation on 2026-10-12.
Item 25 adds explicit live interruption, drain and owned-output rollback on 2026-10-12.
Item 26 adds explicit offline history, immutable indexing and interrupted-write recovery on 2026-10-15.
Item 27 adds a read-only timeline of indexed observations on 2026-10-19.
Item 28 adds deterministic retention previews and explicit copies with source backups on 2026-10-19.
Item 29 adds finite single-target watch sessions and per-observation commits on 2026-10-20.
Item 30 adds opt-in consecutive-observation thresholds and explicit local validity rules on 2026-10-20.
Item 31 adds bounded explicit source-relative history branch revalidation on 2026-11-14.
Item 32 adds explicit single-block EIP-1967 event/storage cross-checks on 2026-11-22.
Item 33 adds bounded explicit EIP-1967 log recovery with a coverage journal on 2026-11-25.
Item 34 adds explicit offline event-to-snapshot candidate correlation on 2026-11-28.
Item 35 adds explicit offline evidence for the exact EIP-1167 runtime on 2026-11-28.
Item 36 adds bounded explicit proxy-address observations on 2026-11-30.
Item 37 adds explicit scoped provider-read diagnostics on 2026-12-01.
Item 38 adds explicit two-provider byte comparison with independent bindings on 2026-12-04.
Item 39 adds explicit offline field-significance rules with complete factual evidence on 2026-12-09.
Item 40 adds passive offline Markdown/HTML exports of one saved snapshot on 2026-12-12.
Item 41 adds reproducible bounded offline history performance measurements on 2026-12-12.
Item 42 adds a finite deterministic protocol corpus with replay and bounded reduction on 2026-12-15.
Item 43 records actual macOS/Linux file and cancellation verification on 2026-12-16.
Item 44 adds a bounded local source archive rehearsal on 2026-12-19.
Item 45 completes the final source release review on 2026-12-26.
Adjust priorities using real user needs and protocol evidence.

One coordinator dispatch selects one unfinished item. A completed functional
item includes relevant tests and documentation. Keep changes coherent, preserve
the previous format unless a migration is supplied, and record actual work dates.
There is no worker-owned scheduler or automatic endless backlog.

## Completed increments

- [x] **01 — Explicit CLI and input validation.** Node.js 22+, no dependencies,
  exact chain ID arithmetic, address syntax, bounded options and useful help.
- [x] **02 — Coherent EIP-1967 capture.** Hash-pinned code and three storage reads,
  chain checks, canonical-block recheck, empty/anomalous data interpretation.
- [x] **03 — Snapshot persistence and diff.** Validated versioned files, private
  atomic no-overwrite writes, target compatibility, meaningful code/slot changes.
- [x] **04 — Adversarial offline verification.** Loopback fake RPC, HTTP/body
  timeouts and limits, protocol errors, redaction, file races and CLI integration.
- [x] **05 — Local release materials.** Synthetic demo, README, protocol contract,
  MIT, lockfile, worker guidance, roadmap and the original CI example.
- [x] **06 — Confirm ownership and publish baseline.** Account
  `AntonPopchenko-azur` and author `AntonPopchenko-azur <popchenkoanton@gmail.com>`
  are confirmed. Baseline `e52c75a85d36b7331578337ed9ed21a06134f84c` is published on
  `main` in `AntonPopchenko-azur/contract-watch`; authenticated account access was
  verified by the coordinator. No identity borrowing or token expansion.
- [x] **07 — Activate reproducible CI.** Promote the example to the active
  workflow with verified official checkout/setup-node SHA pins, independent
  Node.js 22/24 jobs, read-only permissions, offline tests and demo. Require both
  jobs to succeed for the target commit before publishing `v0.1.0`, and record
  the run URL in its annotation; see [release verification](RELEASE.md).
- [x] **08 — Machine-readable diff.** Add `diff --json` with the independently
  versioned document format, structured changes and notice codes. Changed,
  unchanged, forked and incomparable fixtures verify JSON output, safe failure,
  exact large integers and unchanged human output. Success/error exit codes stay
  0/1; snapshot version 1 is unchanged. Completed 2026-09-30.
- [x] **09 — Automation exit policy.** Add `diff --exit-code`: 2 for state
  changes, 0 without changes, and 1 for errors in both text and JSON modes.
  Default success remains 0; notices alone do not trigger 2. CLI tests cover
  compatibility, errors and flags, including the README shell example under
  `set -e`. Reports and schema versions are unchanged. Completed 2026-10-01.
- [x] **10 — Inspect existing snapshots.** Add `inspect FILE` using the strict
  bounded v1 reader and existing text report. CLI/fixture tests cover source
  labels, exact integers, empty/noncanonical state, corrupt and unsupported
  files, size limits, unusual files, rejected flags, no RPC and unchanged input.
  Existing commands and schemas are preserved. Completed 2026-10-01.
- [x] **11 — Strict checksum option.** Add snapshot-only `--strict-checksum`
  with exact EIP-55 casing and dependency-free Ethereum Keccak-256. All eight
  official address vectors, independent hash/padding vectors, wrong casing,
  syntax and CLI flags are tested. Validation precedes RPC/file creation;
  default syntax-only behavior, lowercase v1 persistence and offline commands
  remain compatible. Completed 2026-10-02.
- [x] **12 — Block hash input.** Add `snapshot --block-hash` with exact hash
  validation, metadata lookup and canonical checks before/after hash-pinned
  state reads. Fake-RPC/CLI tests cover exact selectors, large numbers, rejected
  headers, missing/noncanonical state, reorgs, chain changes, redaction and no
  file after failure. Existing number/tag semantics, checksum mode and v1
  formats are preserved. Completed 2026-10-02.
- [x] **13 — Confirmation-depth capture.** Add `snapshot --depth N`, selecting
  initial latest height minus a canonical decimal uint256 distance with BigInt.
  Tests cover depth 0/1, genesis, short chains, 256-bit boundaries, a changing
  head, exact RPC sequences and safe failures without snapshots. Existing
  selectors, checksum mode, v1 formats and final block/chain checks remain;
  request budgets and finality limits are documented. Completed 2026-10-03.
- [x] **14 — Beacon implementation resolution.** Add `snapshot --resolve-beacon`
  with one eligible hash-pinned implementation() call, fixed gas/time/body
  limits, strict ABI address fixtures and explicit skip reasons. Live results
  remain separate from strict v1 files; offline inspect/diff are unchanged.
  Loopback/CLI tests cover selectors, budgets, malformed/zero returns, provider
  failures, reorg/chain checks, redaction and atomic persistence. Completed
  2026-10-03.
- [x] **15 — Resolved implementation code.** Add `--implementation-code` with
  separate target/implementation bytecode, direct-slot or bounded-beacon address
  provenance, explicit skip/no-code states and strict snapshot v2 validation.
  Hash-pinned reads precede final rechecks; tests cover all block modes, code/
  HTTP/file limits, safe failures, fixtures and private atomic persistence.
  V1 remains supported; inspect reads v2 and diff explicitly rejects v2 until
  item 16. Document the compatibility/migration plan without inventing missing
  historical data or adding migration tooling. Completed 2026-10-04.
- [x] **16 — Beacon upgrade comparisons.** Compare two saved v2 observations
  offline, including changed implementation address/code behind an unchanged
  beacon. JSON diff v2 keeps target/slot changes separate from implementation
  changes and reports unavailable or changed-provenance observations explicitly.
  Tests cover no-code/skips, source transitions, fork/inconsistency notices,
  exact integers, safe errors, no network/input writes and text/JSON exit policy.
  V1 output remains unchanged; mixed versions still fail with DIFF_VERSION.
  Synthetic examples and independent expected reports document the contract;
  migration tooling remains item 17. Completed 2026-10-04.
- [x] **17 — Snapshot migration tooling.** Add `migrate SOURCE --to-version 3
  --out NEW` for offline v1/v2-to-v3 conversion, retaining original bytes/mtime/
  permissions as backup and publishing only private atomic new files. V1 gains
  a not-recorded marker; v2 observations and all common capture fields remain
  intact. Strict v3 validation and JSON diff v3 distinguish missing history from
  no-code/skips and comparable observations; old formats and mixed-version
  refusals remain. Fixtures/tests cover provenance, bounds, links/races/failures,
  offline env/network spies, repeat policy, redaction and inspect/diff. Completed
  2026-10-05.
- [x] **18 — Chain genesis identity.** Add explicit `--genesis` capture to v4,
  with two exact block-0 reads, nonzero mined-header validation, final identity
  recheck and consistency when the selected block is genesis. Preserve all
  hash-pinned state/canonical/chain checks and default v1/v2 budgets. Strict v4
  inspect/diff distinguish matching, colliding and unrecorded genesis; unknown
  or different identity fails without claiming an ordinary contract change.
  Offline v1/v2/v3-to-v4 migration preserves original observations/timestamps
  and backup files, adding only not-recorded genesis. Tests cover all selectors,
  implementation/live beacon modes, bounds, failures, redaction, schema, golden
  reports, exit policy, migration and atomic output. Document provider/fork trust
  limits and exact request budgets. Completed 2026-10-05.

- [x] **19 — Local target configuration.** Add explicit --config/--target
  selection of one named address/chain/environment reference, with no overrides,
  discovery, interpolation or fallback. Strict bounded UTF-8 JSON validates all
  1–32 entries, unique names/keys, depth and byte limits before reading only the
  selected RPC variable. Preserve original checksum casing, all capture modes,
  exact request traces, snapshot formats and offline behavior. Tests cover
  malformed/unused entries, env ordering, special files/races/cleanup, uint256
  IDs, redaction, unchanged config and capture failures. Document the contract
  and provide a secret-free example. Completed 2026-10-06.

- [x] **20 — Multi-target one-shot capture.** Add `snapshot-many` for 1–32
  unique explicit config selections in order, with all input validation before
  env/output and an exclusive new directory. Capture and save independently and
  sequentially through the existing engine; preserve v1/v2/v4 files and all
  canonical/chain/genesis checks. JSON batch report v1 records safe ordinal
  outcomes; env/RPC/write failures continue and retain successful files, with
  exit 0 only for all saved, otherwise 1. Tests cover limits, modes, exact request
  budgets, advancing heads, partial/all failures, env ordering, directory races,
  write cleanup, redaction and offline reuse. Document non-atomic set/crash limits;
  shared blocks, concurrency, retries and history remain separate. Completed
  2026-10-06.

- [x] **21 — Shared block across targets.** Add explicit `snapshot-many
  --shared-block`, grouping exact decimal/hex chain-ID aliases and resolving
  once from each group's first selected member. Every RPC independently checks
  chain, anchor hash/height/canonicality and final checks; optional genesis must
  agree with the group's initial observation. Resolution failures block only
  that group without fallback; later capture/save failures preserve anchors and
  successful files. Opt-in batch report v2 records safe resolved/unavailable
  groups; default v1 and strict snapshots remain unchanged. Tests cover moving
  heads, interleaved groups, all selectors/features, uint256 values, boundaries,
  partial failures, reorgs, genesis, env ordering, exact traces and offline reuse.
  Document additional request/deadline budgets and non-atomic provider trust
  limits. Completed 2026-10-07.

- [x] **22 — Bounded concurrency.** Add CLI-only `snapshot-many --concurrency`
  with strict 1–8 input and default 1 preserving sequential traces. Bound whole
  target jobs so all resolver/capture/beacon RPCs share the same limit. Shared
  followers wait outside workers until their fixed leader resolves; admit the
  earliest ready target and preserve input outcome/group/filename order. Close
  failed transport resources before releasing capacity, and drain started work
  before reporting. Tests cover measured active requests, 1/32 targets, reversed
  completion, interleaved/failed groups, selectors/features, timeouts/aborts,
  queue stop/drain, partial writes and unchanged v1/v2 fixtures. Preserve strict
  snapshots, request/deadline budgets and offline behavior; document memory and
  cancellation/partial-output limits. No CLI interrupt workflow or retries.
  Completed 2026-10-10.

- [x] **23 — Transient-failure retry policy.** Add CLI-only --retries 0–3 and
  --deadline-ms 100–600000, requiring a deadline for positive retries. Retry only
  transport/timeouts and HTTP 502/503/504 with bounded 100/200/400 ms delays,
  unchanged method/params and fresh IDs; preserve the original pin and every
  identity/canonical/final check. One monotonic budget spans an active capture,
  including shared leader resolution; followers exclude queue/anchor wait.
  Close transports before retries/release, keep retry delays in their worker,
  and use fixed CAPTURE_DEADLINE on exhaustion. Defaults/explicit zero preserve
  old traces and errors; config/snapshot/report formats stay unchanged. Tests
  cover fake time, real transport closure/concurrency, permanent failures,
  selector/feature combinations, shared failure phases, partial files, early
  validation and offline reuse. Document exact attempt/backoff budgets and
  capture-versus-filesystem/process limits. No 429 or signal/rollback workflow.
  Completed 2026-10-11.

- [x] **24 — Provider rate-limit handling.** Extend positive retries to HTTP
  429 with bounded Retry-After integer seconds and all three HTTP-date formats.
  Cap accepted minimums at 30000 ms; refuse excessive/deadline-incompatible,
  duplicated, oversized or ambiguous values without an early retry. Document
  missing/invalid-value backoff and preserve default/zero RPC_HTTP behavior,
  other transient backoff, 1+N attempts, pins, fresh IDs and strict formats.
  Convert wall-clock dates once to monotonic minimums; re-wait early wakes and
  support internal cancellable sleeps without adding CLI signal handling.
  Deterministic fake-clock tests cover date/number boundaries, malformed fields,
  mixed failures, exhaustion, early wakes, deadline and abort cleanup. Loopback
  tests cover transport closure, single/batch/shared/concurrency, private partial
  files and offline reuse. Full test/check suites and demo pass. No provider-wide
  queue, new config, rollback or item-25 lifecycle. Completed 2026-10-12.

- [x] **25 — Explicit cancellation.** Add one live SIGINT/SIGTERM lifecycle:
  first signal wins (130/143), abort active HTTP and retry/Retry-After waits,
  stop queued env/RPC admission and drain every started capture/writer. Before
  the documented completion point, remove only this run's owned files and
  empty batch directory, including earlier saved members. Verify parent and
  inode/metadata identity, preserve substituted/modified/user-added files and
  report incomplete cleanup safely without partial stdout. Preserve ordinary
  per-target failure outcomes, successful files, all pins/budgets and strict
  snapshot/report formats. Deterministic and real child-signal tests cover
  request/wait/file boundaries, shared leaders/followers, concurrency 1/2/8,
  repeated signals, deadline races, cleanup failures, completion and offline
  reuse. All 1340 tests, check, demo and changed-JS syntax checks pass. Document
  trusted-directory, crash/SIGKILL, visibility and hung-I/O limits in
  CANCELLATION.md. No history/watch/config/provider queue. Completed 2026-10-12.

- [x] **26 — Local history directory.** Add explicit offline history
  init/add/verify/recover commands for one selected source and target directory.
  Preserve strict v1–v4 source bytes/timestamps and bind exact target, chain,
  source, version and observed/unknown genesis identity. Use an immutable header
  and up to 128 contiguous, hash-linked index records: publish each complete
  snapshot first, then its no-overwrite entry as the commit point. Bound actual
  reads, index bytes, nesting and directory entries; validate committed/pending
  snapshots and index integrity without treating partial publication as success.
  Same logical observations are idempotent; competing writers cannot overwrite
  ordinals. Explicit recovery confirms only the selected pending observation
  or interrupted initialization, preserving earlier files and abandoned stages.
  File/CLI tests cover identities, formats, corruption, limits, collisions,
  links/special files/substitution, I/O failures, concurrent writers, real
  SIGINT/SIGTERM/SIGKILL boundaries, offline spies and reuse. All 1442 tests,
  check, demo and changed-JS syntax checks pass. Document schemas, commit points,
  trusted-directory and crash/power-loss limits in HISTORY.md; live capture and
  cancellation remain unchanged. No timeline, pruning, watch or reorg analysis.
  Completed 2026-10-15.

- [x] **27 — History timeline view.** Add explicit offline history timeline
  with text and independently versioned JSON v1. Fully validate the selected
  store, show only committed observations in index order, and count excluded
  pending snapshots/stages. Compare adjacent target code/raw slots and separate
  implementation observations under existing provenance/availability rules.
  Preserve strict v1–v4 identity and refusal to compare unknown v4 genesis;
  decreasing-height pairs are explicitly unavailable without reversing them.
  Retain equal/decreasing heights/times and report repeated-hash conflicts,
  including nonadjacent observations, without inferring upgrades, intermediate
  events, ancestry, reorgs or finality. Independent text/JSON fixtures and tests
  cover versions, uint256 precision, ordering, missing data, corruption, bounds,
  links/special files/races, offline spies and unchanged file metadata/bytes.
  Document schema, ordering, exit policy and read/consistency limits in HISTORY.md.
  All 1527 tests, check, demo and changed-JS syntax checks pass. No pruning,
  watching or event correlation. Completed 2026-10-19.

- [x] **28 — History pruning preview.** Add offline history prune with a
  deterministic baseline-plus-last-N JSON preview and explicit plan-bound apply
  to a new directory. Bind plans to verified bytes and filesystem metadata;
  reject stale/substituted plans without overwriting existing destinations.
  Preserve the entire source, including excluded records, pending/stages and
  exact selected snapshot bytes, identity, genesis and provenance. New private
  copies use a strict v2 history header with original ordinals and a retained
  prefix digest; entry v1 and snapshots stay unchanged. Publish the header last
  as the whole-copy commit point, preserve partial results and support explicit
  fresh-destination retry. Timeline v2 exposes retention gaps without inferring
  intermediate events; original v1 histories/reports remain compatible. Tests
  cover independent plans, policies, versions, limits, stale state, links/races,
  failures, real interruption boundaries and offline/source preservation.
  Document schema/compatibility, recovery and the fact that no disk space is
  reclaimed. All 1685 tests, check, demo and changed-JS syntax checks pass.
  No in-place deletion, watch or stability policy. Completed 2026-10-19.

- [x] **29 — Finite watch sessions.** Add one explicit direct/configured target,
  canonical interval/count/duration limits and a 128-attempt hard cap including
  failures. Use monotonic fixed-delay admission with no overlap/catch-up and
  unchanged strict capture/retry/pinning/format budgets. Cancel active RPC/waits
  at duration or first SIGINT/SIGTERM, drain writers and clean only the current
  uncommitted observation; retain earlier commits in a new private directory.
  Fixed ordinal no-overwrite snapshots and session JSON v1 distinguish saved,
  failed and duration-stopped attempts; signals retain 130/143 and empty stdout.
  Tests cover fake clocks, boundaries, traces, modes, failures, real signals,
  publication/cleanup races, foreign files, resource drain and offline reuse.
  Document precise commit/stop/report and crash/partial-output limits in WATCH.md.
  All 1900 tests, check, demo and changed-JS syntax checks pass.
  No scheduler, history import/prune, stability or reorg policy. Completed
  2026-10-20.

- [x] **30 — Consecutive observation policy.** Add CLI-only --stable-count 1–16
  and explicit opt-in session JSON v2; default watch/report v1 remains unchanged.
  Count only committed snapshots with exact target code/raw slots and, when
  requested, available implementation data under matching provenance. Define
  baseline/candidate/stable transitions, flapping resets and unmatched tails.
  Repeated blocks add no matches; failed/stopped attempts, height gaps/order
  and unavailable/provenance breaks cannot bridge a series. Incompatible saved
  identity or contradictory block evidence invalidates the policy and prior
  decisions without deleting observations or claiming reorg detection.
  Preserve finite limits, capture/RPC/retry traces, signal/drain/ownership rules,
  snapshots/config/history/diff and exits. Independent fixtures, deterministic
  unit and loopback/CLI tests cover thresholds, identities, blocks, missing data,
  commit failures, cancellation, resource bounds and compatibility. All 2014
  tests, check, demo and changed-JS syntax checks pass. Document exact scope,
  validity/report rules and local-only meaning of stable in STABILITY.md.
  Completed 2026-10-20. No ancestry, finality, event or reorg policy.

- [x] **31 — Reorg-aware history.** Add explicit read-only `history revalidate`
  with one endpoint, anchor hash and at most 128 linked headers. Require RPC v4
  observed genesis; check chain/genesis/anchor before and after traversal. Label
  source-relative displaced, matching and unknown observations without choosing
  a branch from index order or hash differences alone. Recompute visible adjacent
  comparisons, preserve contradictory/missing data and retention gaps, bind the
  report to unchanged history bytes/metadata and retain all evidence. Independent
  history fixtures and loopback tests cover forks/return, protocol limits/races,
  exact budgets, identity, uint256, source preservation and cancellation. Offline
  timeline v1/v2 and all snapshot/history formats remain unchanged. The versioned
  stdout evidence contract and limits are documented in REVALIDATION.md.
  Completed 2026-11-14. No event reads, persistent evidence store or background work.

- [x] **32 — EIP-1967 event cross-check.** Add explicit `events` for one target,
  expected chain/genesis and selected block hash on one RPC. Read three pinned
  raw slots and one fixed-signature log query with before/after identity/block
  checks: exactly 11 requests, at most 256 logs and 4096 transactions. Strict ABI,
  mined provenance, transaction membership/order and JSON validation refuse
  malformed or contradictory evidence. Compare only each slot's last returned
  event with end-of-block storage; preserve earlier events, unavailable/absent
  evidence, admin sequence gaps and noncanonical words. BeaconUpgraded refers
  only to the proxy beacon slot. Separate JSON v1 stdout and documented source/
  completeness limits leave all existing snapshot/history/watch formats intact.
  Independent fixtures and unit/loopback/CLI tests cover all ABI events, returns,
  limits, uint256, races, redaction, cancellation and source preservation. All
  2252 tests pass; document protocol, report and delivery contracts in EVENTS.md.
  Completed 2026-11-22. No pagination, historical correlation or background work.

- [x] **33 — Paginated log recovery.** Add explicit `events-range` for 1–32
  inclusive blocks bound to an upper hash and expected chain/genesis. Traverse
  linked headers, check the anchor around each fixed-signature log attempt and
  recheck every covered block and identity before success. Only valid -32005
  errors permit deterministic left-first subdivision: at most 63 attempts,
  depth 5, 258 total RPCs, 16 MiB aggregate response bodies, 1024 received/512
  unique logs and 4096 aggregate transaction hashes. Strict mined ABI/provenance
  validation deduplicates identical admissible records and rejects contradictory
  or out-of-page data. Separate JSON v1 retains empty/unread/failed coverage;
  incomplete reports exit 1 without partial logs. Signals drain with empty
  stdout and first-signal 130/143. Independent fixtures and unit/loopback/CLI
  tests cover boundaries, gaps, duplicates, caps, races, explicit restart,
  cancellation, redaction and source preservation. All 2365 tests pass in both
  npm test and npm run check; demo and changed-JS syntax checks pass. Document
  protocol, journal, resource and recovery contracts in EVENT-RANGES.md.
  Completed 2026-11-25. Single-block events/report v1/11-request behavior and all
  snapshot/history/revalidation/watch contracts remain intact. No storage or
  historical correlation, durable checkpoint, scheduler or background work.

- [x] **34 — Event-to-snapshot correlation.** Add explicit offline `history
  correlate --dir HISTORY --events RANGE_REPORT` with separate JSON v1 output.
  Require exact target/chain/recorded-genesis identity in RPC v4 history and
  independently validate the complete range v1 structure, linked headers,
  deterministic page coverage, ABI/provenance, decoded fields and counters.
  Neighbors use the nearest consistent saved-header match strictly below and
  at/above each event height, retaining every tie in index order. End-of-block
  semantics, multiple events/A-B-A, raw value comparisons and endpoint changes
  remain distinct from candidate-only association. Preserve full event and
  snapshot provenance, unknown/forked/conflicting observations, retention gaps,
  pending/stage counts and unavailable implementation evidence. Bound input to
  2 MiB/32 headers/512 unique logs and existing history limits; output to 4 MiB.
  Stable bounded reads/checkpoints preserve source bytes, metadata and permissions;
  no RPC/env lookup, writes, history import or partial successful output occurs.
  Independent fixtures and 144 new unit/file/CLI/loopback tests cover normal and
  adversarial inputs, resource boundaries, races, offline operation and source
  preservation. All 2509 tests pass in npm test and npm run check; demo and changed
  JS syntax pass. Document selection first, then schema/evidence/limits in
  CORRELATION.md. Completed 2026-11-28. Existing formats and live protocols stay
  compatible; no claim of authenticity, causation, completeness, finality or
  safety; no item 35 behavior, scheduler, dependency, release tag or npm publication.

- [x] **35 — EIP-1167 minimal proxy evidence.** Add explicit offline
  `minimal-proxy FILE` for strict saved snapshots v1–v4 with separate JSON v1
  evidence. Match only the complete standard 45-byte deployed runtime, checked
  against EIP-1167, and extract all target bytes at indices 10–29. Preserve
  leading zeros and explicit zero/self flags with availability/behavior unverified.
  Distinguish empty code, exact match and no supported match; vanity PUSHn,
  PUSH0, init code, appended data and modified/truncated forms stay unsupported.
  Bind target-code evidence and file fingerprints to source, snapshot version,
  target, exact chain/block and recorded/unknown genesis. Never analyze separate
  implementation code as proxy code or infer availability, safety or behavior.
  Reuse strict bounded readers/validators with 512/768 KiB files, 128 KiB code
  and 8 KiB output; preserve bytes/mtime/permissions and safe failure output.
  Independent vectors plus 122 new unit/file/CLI tests cover fixed-byte/address
  boundaries, versions, invalid/oversized input, file races, close failures,
  preservation and no network/env access. Repair the existing timeline close-error
  test's leaked descriptor without weakening its failure assertion. All 2631
  tests pass in npm test and npm run check; demo and changed-JS syntax pass.
  Document the primary source and exact contract in MINIMAL-PROXY.md.
  Completed 2026-11-28. Existing output/schema/live protocols remain unchanged;
  no target fetch, calls, writes, migration, recursion or item 36 behavior.

- [x] **36 — Proxy-path traversal.** Add explicit read-only `proxy-path` with
  required root, expected chain/genesis, block hash, endpoint and 1–16 visits.
  Separate JSON v1 retains independent address contexts, code fingerprints/raw
  slots, candidate sources, fixed beacon call provenance and every selected edge.
  Follow only the exact EIP-1167 runtime or conservative EIP-1967 direct/beacon
  evidence; empty, unsupported, noncanonical and ambiguous sources stop without
  arbitrary selection. Preserve zero/self flags and detect root/interior cycles
  before new node reads. Visit-limit output explicitly retains an unvisited
  target and exits 1; checked policy stops exit 0, fatal reads discard all partial
  output. Every state read uses the same canonical EIP-1898 hash; before/after
  chain/genesis/header checks refuse changes without retries or fallback.
  Enforce 7+5N requests (at most 87), 8 MiB response bodies, 128 KiB code per
  visit, 128 KiB output and a monotonic deadline; reuse fixed 100000-gas/4-KiB/
  5-second beacon and signal/drain limits. Explicitly distinguish independent
  storage-address reads from DELEGATECALL execution context; no effective
  implementation, complete proxy coverage or safety claim. Independent fixtures
  and 260 new unit/loopback/CLI tests cover selection, all visit bounds, cycles,
  protocol/identity races, byte/time budgets, failures, signals and compatibility.
  All 2891 tests pass in npm test and npm run check; demo, changed-JS syntax,
  diff checks and documentation links pass. Document interface/report/stops and
  exact limits in PROXY-PATH.md. Completed 2026-11-30 after the authorized
  2026-11-29 evening dispatch; existing commands/formats remain unchanged.
  No files, scheduler, dependencies, tags, npm publication or item 37 behavior.

- [x] **37 — Provider capability check.** Add explicit `provider-check` with
  one selected endpoint, target, expected chain/genesis and nonzero block hash.
  Separate JSON v1 uses a fixed pinned-state-v1 profile: before/after identity
  and canonical headers, code and three EIP-1967 slots at the same EIP-1898 hash.
  Preserve exact uint256 values, empty code/zero words as valid data, safe fixed
  failure categories, dependent not-tested states and invalidation of earlier
  passes after identity contradictions. Only validated -32601 is scoped method
  absence; pruning/revert/invalid params and HTTP/transport failures do not prove
  unsupported EIP-1898. Classifications are opt-in; legacy RPC errors and every
  existing command/format remain unchanged. Continue only independent state
  probes after well-formed generic RPC rejection; critical failures stop, and
  skipped storage probes after method-not-found are never fabricated results.
  Bound work to 11 sequential requests without retries, 1 MiB bodies/16 KiB
  headers, 4 MiB aggregate, 128 KiB code, 32 KiB output and at most 60 seconds
  monotonic deadline. Deadline and first SIGINT/SIGTERM drain with empty stdout;
  diagnostic failed reports exit 1 and success applies only to this invocation.
  Independent fixtures and 218 new unit/loopback/CLI tests cover protocol/input/
  identity faults, caps, safe classification, skips, signals, resource closure,
  file/env independence and compatibility. All 3109 tests pass in npm test and
  npm run check; demo, changed-JS syntax, diff checks and documentation links pass.
  Document practical use before schema/probes/budgets in PROVIDER-CHECK.md.
  Completed 2026-12-01. No general archive/logs/beacon/future-support claim,
  implicit capture, fallback, cache, files, transactions or item 38 behavior.

- [x] **38 — Optional second-provider comparison.** Add explicit
  `provider-compare` with two selected URLs/env references, one target, expected
  chain/genesis and nonzero block hash. Independently verify each source before
  and after its pinned code/three EIP-1967 reads, retaining ordered observations,
  raw words, safe failures/skips and late binding invalidation. Compare exact
  code bytes and complete raw slots only under verified matching bindings;
  same-hash header/metadata contradictions prevent state comparison without
  selecting a truth source. Separate JSON v1 distinguishes agreement (exit 0),
  complete disagreement (2), and incomplete/unavailable/not-tested evidence (1).
  Ordinary source failures permit the other source within one shared monotonic
  deadline. Bound total/per-source requests to 22/11, bodies to 8/4 MiB, code to
  256/128 KiB, concurrency to 1 and output to 64 KiB; no retries or fallback.
  Global budget/deadline errors and first-signal cancellation drain with empty
  stdout. Independent fixtures and 158 new tests cover all field outcomes,
  contradictory identities/headers, strict transport/data, exact limits,
  uint256, environment/redaction, cancellation, no file IO and compatibility.
  All 3267 tests pass in npm test and npm run check; demo, changed-JS syntax,
  diff and documentation link checks pass. Practical use, schema and precise
  provider-relative/non-simultaneous limits are documented in PROVIDER-COMPARE.md.
  Completed 2026-12-04. Provider-check v1 and existing formats remain compatible;
  no independence, quorum, honesty, upgrade, finality or safety claim, files,
  cache, discovery, arbitrary RPC, dependencies, scheduler or item 39 behavior.

- [x] **39 — Local comparison rules.** Add explicit offline `diff --rules FILE`
  with a closed rules v1 schema selecting 1–6 unique fields in canonical order:
  target code, three complete raw EIP-1967 words, separate implementation address
  and code. Preserve full snapshot validation and version/identity/order/genesis
  restrictions, exact code/word comparison and uint256 precision. Separate text
  and JSON rules-report v1 retain the complete factual diff, every selected and
  excluded field, notices and implementation provenance. Selected unavailable
  observations and same-hash contradictions make significance incomplete (exit 1
  with report), never unchanged or empty; complete selected changes exit 2 only
  with --exit-code. Fatal validation/read/output errors have empty stdout.
  Strict UTF-8/JSON, duplicate/depth checks and stable bounded regular-file reads
  cover all three inputs; rules are capped at 4 KiB, snapshots at 512/768 KiB,
  code at 128 KiB per blob and text/JSON output at 32 KiB. Preserve source bytes,
  mtime and permissions; document sequential-read, concurrency and filesystem
  limits honestly. Independent fixtures and 168 new tests cover selection,
  all versions, availability/provenance, raw anomalies, large numbers, forks,
  contradictions, parser/size boundaries, file races/IO, no network/env/writes,
  safe errors and legacy compatibility. All 3435 tests pass in npm test and
  npm run check; demo, changed-JS syntax, diff and documentation links pass.
  Document practical use/schema/exits/limits in COMPARISON-RULES.md with a
  secret-free example. Completed 2026-12-09. Without --rules, existing diff
  formats and exits remain unchanged. No safety scores, expressions, discovery,
  capture, migration, history/watch/provider integration, dependencies, exports
  or item 40 behavior.

- [x] **40 — Local report exports.** Add explicit offline
  `export FILE --format markdown|html`, stdout only, for one strict snapshot v1–v4.
  Both formats retain source labels, exact chain/block numbers and hash, target,
  genesis/migration, full raw words and interpretations, and separate target and
  implementation code sizes/SHA-256 with provenance and availability. Literal
  Markdown code spans and escaped HTML text keep data passive; standalone HTML
  has fixed hash-bound CSS, no resources/scripts/links, narrow-screen and print
  styles, and remains readable without JS. Reuse bounded stable regular-file
  readers and strict UTF-8/JSON/schema validation; preserve 512/768 KiB inputs,
  128 KiB/code and source bytes/mtime/modes. Bound final UTF-8 output to 32 KiB
  before stdout; safe fixed pre-output errors retain empty stdout. Document
  interface, escaping, saving and filesystem/stdout limits in EXPORTS.md.
  Independent fixtures and 139 new tests cover all versions, provenance/skips,
  missing/empty/noncanonical state, uint256, hostile markup/control characters,
  encoders, size/parser boundaries, file races/IO and offline compatibility.
  All 3574 tests pass in npm test and npm run check; demo, CLI examples,
  changed-JS syntax, diff and documentation links pass. Local Chrome checks at
  1200/390 px pass with network and page JS disabled, no overflow or resources.
  Completed 2026-12-12. Existing commands/schemas are preserved; no automatic
  migration, environment lookup, templates, dependencies or item 41 behavior.

- [x] **41 — Large-history performance.** Add a built-ins-only development
  harness with eight deterministic synthetic scenarios: 1–128 observations,
  v1/v4 maximum files/code, 512 names with pending/staged data, and retained
  original-ordinal gaps. Generate only a new private directory, preserve it on
  errors and never overwrite or recursively clean caller paths. Separate setup,
  verify/timeline and preservation audit into finite child processes; record
  monotonic/CPU time, process peak RSS, sampled heap/external memory, read bytes,
  output hashes and handle counts. Bound repetitions to three, child/output
  resources, and signal-driven stopping without claiming hard filesystem time.
  All eight three-run baselines passed on Node 22.22.3 / Darwin arm64. Maximum
  v4 indexed timeline median was 1404.83 ms; the 512-name pending scenario was
  2926.59 ms with maximum observed process RSS 142.12 MiB. Record exact data,
  samples, platform, commands and limitations in HISTORY-PERFORMANCE.md and its
  compact JSON baseline. Derive coupled byte/pass bounds and metadata/adjacent
  snapshot retention; existing strict passes need no production-code change.
  Add 37 meaningful tests for independent expected values, versions, missing
  genesis, code/size/count limits, retention gaps, no-overwrite, exact read work,
  closed resources, failures, offline operation and source preservation. All
  3611 tests pass in npm test and npm run check; demo, changed-JS syntax, links,
  diff and real SIGTERM stopping checks pass. Completed 2026-12-12. Existing
  schemas, CLI output/exits, history limits and validation/race checks remain
  intact; no dependencies, workflow edits or item 42 behavior.

- [x] **42 — Protocol fuzz corpus.** Add built-ins-only deterministic generation
  against real strict JSON, snapshot v1–v4, quantity/chain/data/word, beacon ABI,
  strict export-file and JSON-RPC boundaries. Hand-authored controls and explicit
  mutation oracles distinguish JSON syntax, strict duplicate/depth policy and
  snapshot/protocol validity; exact integers, raw words and linked provenance/
  genesis/implementation states remain visible. Fixed case IDs, seed/manifest
  fingerprints and a closed CLI reproduce failures without raw input or errors
  in output. Bound generation to 512 cases, 1 MiB + 1 byte each, 32 MiB total and
  depth 8; current two CI seeds each run 360 cases, 93 accepted controls and 267
  expected rejections. Automatic reduction preserves its independent oracle and
  mismatch signature, with at most 4 KiB input, 256 attempts, 128 probes and
  512 KiB probed bytes; record replayable steps, unchanged/ineligible states and
  budget exhaustion without claiming global minimality. Use only fresh temporary
  files and loopback RPC, closing resources and preserving production failures'
  empty stdout/no-output-file behavior. The 746 focused tests include every
  generated case, independent expectations, reproducibility, injected reducer
  faults, file/transport closure and CLI failure regressions. Both seeds and
  named replays passed with zero production mismatches; no discovered regression
  vectors or production-code fixes were needed. All 4357 tests pass in npm test
  and npm run check; demo, five changed-JS syntax checks, 95 local links/anchors
  and diff checks pass. Document commands, oracles, reduction and coverage limits
  in PROTOCOL-CORPUS.md. Completed 2026-12-15. Existing schemas, CLI outputs/exits,
  validation/byte limits and workflows remain unchanged; no dependencies,
  external endpoints, persistent fuzz service or item 43 behavior.

- [x] **43 — Supported-platform verification.** Exercise real native macOS
  arm64 file/cancellation behavior and verify existing Linux x64 Node 22/24 CI
  logs against the unchanged focused sources. Record actual OS/Node versions,
  commands, test counts, baseline SHA/job URLs, source/log fingerprints and
  unknown filesystem metadata in PLATFORMS.md and its dated JSON evidence.
  Reuse private/no-overwrite, hard-link, strict special-file, bounded-read/race,
  history commit/recovery and real SIGINT/SIGTERM drain/ownership matrices.
  Add two missing native cases: case-alias collision versus distinct-file
  publication, and same-size edits through a hard-link alias preserved on
  rollback with closed handles. Emit path-free runtime/statfs diagnostics in
  the existing CI suite without workflow changes or platform substitution.
  macOS Node 22.22.3: 772 focused tests, 4359 tests each in npm test/check,
  demo and documented replays pass, with zero failures/skips. Linux baseline
  Node 22.23.5/24.22.3: 4357 tests each and demo passed on 2026-12-15, logs
  reviewed 2026-12-16; subsequent CI includes both native additions. Document
  case/permission dependencies, legacy versus strict symlink policies, exact
  completion points, unavailable diskutil identification and untested systems.
  No unexpected product regression found or production code changed. Completed
  2026-12-16. Syntax, local links and diff checks pass; existing schemas, CLI,
  budgets, workflows and credentials remain unchanged. No item 44 behavior.

- [x] **44 — Packaging rehearsal.** Add an explicit commit/tree-only local
  source packer with a reviewed 200-path allowlist, fixed regular-file ustar
  format, source/blob/SHA-256 manifest and exclusive private output directory.
  Include CLI/full src, license, metadata/lock, docs, synthetic examples/fixtures
  and the existing workflow source needed by documentation links; distinguish
  these from excluded user captures/history, credentials, Git metadata, sibling
  files and temporary outputs. Never scan the working tree for contents or read
  excluded blobs; reject missing/unreviewed source, unsafe types/modes and byte/
  count overflows. Keep private=true and dependency-free metadata. Nine packaging
  tests verify independent native tar extraction, deterministic hashes/modes,
  isolated sentinel exclusions, no-overwrite and safe partial-write failures.
  A real pre-commit tree archive contains 200 source files plus its manifest;
  independent inventory/hash checks, 187 delivered links and 190 CLI/src imports
  pass. From a fresh unpacking, offline install, Node/direct help and demo exit
  0, and all 4368 tests pass in check with preserved source bytes/modes/mtime.
  Checkout npm test/check each pass 4368 tests, with no failures/skips; demo,
  changed-JS syntax, diff and local links pass. Record the actual rehearsal tree,
  archive/manifest hashes, commands, limits and distinction from final-commit
  packaging in PACKAGING.md. Completed 2026-12-19. Archives/logs stay local;
  no production changes, workflow edits, uploads, npm publication, tags or item
  45 release work.

- [x] **45 — Stable release review.** Recheck primary EIP/ABI/JSON-RPC/JSON/HTTP
  sources online on 2026-12-26 and map source contracts, migration guarantees,
  raw/unavailable evidence, identities, budgets, exits and filesystem/cancellation
  completion points to implementation and independent tests. Repair a reproduced
  saved-file parser gap: inspect/diff/migrate now reject duplicate decoded keys,
  malformed UTF-8 and excessive nesting through the existing strict parser.
  Five regression tests fail before the fix; 350 focused tests, 9 packaging
  regressions and both full checkout suites (4373 each) pass afterwards.
  Independently inspect the explicit pre-commit archive and execute offline
  install/help/direct-help/demo/full check (4373 passed) in a fresh unpacking;
  retain exact source/hash evidence and distinguish it from final-commit checks.
  Preserve the historical v0.1.0/62-test record; document current review and
  limits in RELEASE-REVIEW.md and update the packaging allowlist. Completed
  2026-12-26. Source commit/push only; final-SHA archive and Node 22/24 CI results
  are recorded in the local handoff. No new tag, release page or npm publication.

## Roadmap complete

All 45 planned increments are complete as of 2026-12-26. There is no automatic
next increment or worker-owned scheduler. Completion does not certify real-chain
interoperability, contract safety, Windows or untested filesystems. The coordinator
owns schedule shutdown; this worker stops after the final authorized handoff.
