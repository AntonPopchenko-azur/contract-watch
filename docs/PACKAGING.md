# Local source archive rehearsal

Verified **2026-12-19**, Node **22.22.3**, Darwin arm64, Git **2.54.0** and
bsdtar **3.5.3**. This development procedure creates a local source archive only.
It does not publish to npm, upload assets, tag history or create a release.
`package.json` remains private and there are no runtime/development dependencies.

## Create and inspect a local archive

From the repository root, select the exact committed source, then choose a new
output directory. Git and Node 22+ are needed for packaging; tar is used for
independent inspection/extraction. No Git executable or repository is needed to
run the delivered application. Packaging regression tests do need Git and tar.

```sh
cw_commit=$(git rev-parse HEAD)
cw_package_root=$(mktemp -d /tmp/contract-watch-package.XXXXXX)
node packaging/source-archive.mjs --commit "$cw_commit" --out "$cw_package_root/bundle"
tar -tf "$cw_package_root/bundle/source.tar"
cat "$cw_package_root/bundle/archive.json"
```

The closed interface is:

```text
node packaging/source-archive.mjs (--commit SHA40 | --tree SHA40) --out NEW_DIRECTORY
```

Exactly this argument order is required. SHA40 is a full lowercase 40-digit
object ID of the stated type; `HEAD`, abbreviated IDs, tags, expressions, mixed
selectors, repeated flags, `--force` and automatic output reuse are rejected.
`--help` stands alone. A tree selector deliberately allows a reviewed staged
tree rehearsal before a commit. After staging **only the intended changes** and
reviewing `git diff --cached`, use `git write-tree` and pass that returned ID
explicitly with `--tree`. The script never stages files or commits them.
An unreferenced staged tree can later be pruned by Git; retain the local archive
and manifest as evidence rather than assuming that object remains available.

Output is a new private directory (0700, subject to umask) containing:

| File | Contents |
| --- | --- |
| `source.tar` | Uncompressed POSIX ustar, fixed `contract-watch/` prefix, regular files only |
| `manifest.json` | Exact source object/tree/optional commit, ordered paths, Git blob IDs, modes, sizes and per-file SHA-256 |
| `archive.json` | Source identity, source-file count, archive byte count, archive SHA-256 and manifest SHA-256 |

The same manifest bytes appear at `contract-watch/SOURCE-MANIFEST.json` inside
the archive. This generated provenance file is the only entry added to the
reviewed source list. Sidecars and archive use mode 0600 (subject to umask).
Success exits 0 and emits the small archive summary JSON without local paths.
Failure exits 1 with empty pre-success stdout and the fixed message:

```text
Error [SOURCE_ARCHIVE]: Unable to create the reviewed local source archive.
```

The archive preserves each selected Git executable bit: the CLI is required to
be 100755 and is delivered as 0755. Ordinary source files use 0644. Archive
uid/gid and mtime are normalized to zero, with no owner names, hostnames, PAX
extensions, symlink/hard-link records or embedded Git history. This is normalized
archive metadata, not a backdated commit or evidence of original capture times.
The same source selector and packer produce identical bytes; commit and tree
selectors can differ because the manifest explicitly records the selector kind.
SHA fingerprints identify bytes; they are not a signature or proof of trusted
authorship. Compare the source ID with the intended repository revision.

## Delivered contents and exclusions

[`packaging/files.json`](../packaging/files.json) is an exact reviewed list of
**201 paths**, read from the selected Git tree. No glob or workspace traversal
chooses archive contents. The current groups are:

| Group | Files |
| --- | ---: |
| LICENSE, README, package metadata and lock | 4 |
| CLI / complete src | 1 / 41 |
| Documentation, including two checked-in dated evidence JSON documents | 26 |
| Synthetic examples | 6 |
| Tests, helpers and intentionally synthetic fixtures | 113 |
| Benchmark / corpus development sources | 3 / 4 |
| Packaging script and exact file list | 2 |
| Existing CI workflow source, retained for local documentation links | 1 |

The archive therefore has **202 regular-file records**, including its manifest.
The workflow is source material only; packaging does not edit or execute it.
The dated evidence JSON documents are reviewed documentation linked by the
guides, not temporary benchmark output. Fixtures may intentionally carry an
`rpc` source label to exercise validation; their values are invented test data.

Here **"without snapshots" means without user captures, histories or output**.
The synthetic JSON examples and test fixtures are necessary for the demo and
offline tests and are intentionally retained. `.git`, refs/history/recovery
metadata, `.env*`, `.npmrc`, credentials, `node_modules`, user snapshots/history,
outputs, coordination/sibling files, logs and temporary/generated directories
are excluded. Root AGENTS.md and .gitignore are not needed in this source bundle.

Only allowlisted blobs are read; even an excluded entry's blob size/content is
not requested. Working-tree changes, untracked files and working-tree symlink
targets cannot supply archive bytes. Missing listed files, selected Git symlinks
or submodules, an ineligible list entry or an unlisted eligible source/document
file fail before output creation. New legitimate source files require a reviewed
list update; they are never automatically swept into a bundle. Git attributes,
replacement objects, lazy fetching and caller `GIT_*` overrides do not determine
the bytes. No remote Git operation or RPC occurs during packaging.

This policy reduces accidental inclusion; it is **not proof that arbitrary
allowed source text contains no secret**. Review source changes and the explicit
inventory. Tests use invented sentinel files in isolated temporary repositories,
including excluded indexed files and a missing excluded blob, rather than
opening real credentials for a secret scan. Deliberately placing sensitive data
inside an allowed committed source file remains outside that exclusion policy.

## Run the delivered source independently

Always inspect an archive before extraction and use a new empty directory. The
commands below are for an archive just produced by the reviewed packer, not a
general extractor for arbitrary untrusted archives.

```sh
mkdir -m 700 "$cw_package_root/unpack"
tar -xf "$cw_package_root/bundle/source.tar" -C "$cw_package_root/unpack"
(
  cd "$cw_package_root/unpack/contract-watch"
  export npm_config_offline=true npm_config_update_notifier=false
  npm ci --ignore-scripts --offline --no-audit --no-fund
  node bin/contract-watch.js --help
  ./bin/contract-watch.js --help
  npm run demo
  npm run check
)
```

The full suite uses synthetic/temp fixtures and loopback fake RPC, so permit
local listener creation. It does not need production RPC or keys. The CLI and
demo can run without npm installation; the offline install also checks that the
delivered lockfile has no external dependency. Source files keep their bytes,
mode and mtime through these checks; reading may update atime.

Run packaging regressions independently in either the checkout or delivery:

```sh
node --test --test-reporter=tap test/packaging.test.js
```

The tests create finite isolated source copies from the exact list, never copy
the real `.git` directory, and generate only temporary test Git objects. They
check native tar inventory/extraction, every delivered hash/mode, deterministic
bytes, commit/tree identity, missing files, unreviewed inclusion, path/type/mode
refusals, dependency/private flags, bounds, no-overwrite and safe write failure.
The isolated source copy is removed before its extracted CLI/demo/test smoke
runs, so missing imports cannot be satisfied from that copy. No test recursively
launches the whole suite from within itself.

## Recorded rehearsal and operating limits

The pre-commit rehearsal used the explicitly saved **tree**, not a published
commit: `5e3d92a10f530f1f27f4d4b4bc97b5a5de0a06de`. It contains the packaging
implementation/tests and an initial packaging guide, before this final evidence
text and roadmap completion entry. Its parent checkout HEAD was
`b9344cb886b4ed6ae4ec19d26ab843d8777d1cba`.

- Archive: **2,083,840 bytes**, SHA-256
  `eeb80af6739e39fae8a22f9e5ef587e9455e7f3e476895d1206848b169f46a82`.
- Manifest SHA-256:
  `c814fa0db0c5df2bba35c018f132b339dddfb27f35a7c33119d64b319a9b4840`.
- Independent Python tarfile plus native tar inspection: **200 source files +
  manifest**, all regular, each size/SHA-256/Git blob ID and mode matched.
- Delivered local Markdown links/anchors: **187 checked**; relative CLI/src
  imports: **190 checked**. Direct CLI execution confirms mode 0755.
- Packaging regressions: **9 passed**. The separately unpacked offline install,
  Node/direct help and demo exited **0**; full `npm run check` passed **4368**
  tests, with **0 failed/cancelled/skipped**. All 201 delivered files retained
  bytes, mode and mtime after those runs.

The final commit is packaged again with `--commit` and a fresh destination.
Its `archive.json`/`manifest.json` are the authority for that bundle's source and
hashes; the pre-commit values above must not be relabeled as the final commit's
archive. Archives and detailed execution logs stay local, outside Git. No
artifact upload or publication is part of this rehearsal.

Bounds are **512 tree entries**, **256 selected files**, **512 KiB per source
blob**, **8 MiB total source bytes**, **128 KiB tree/batch metadata and manifest**,
**32 KiB allowlist**, and **9 MiB archive**. The fixed prefix plus each ASCII
entry path must fit 100 bytes. Git subprocesses have bounded stdout and a
20-second timeout each; this is not a hard whole-operation wall-time guarantee
for hung storage, process cleanup or a blocked event loop. Buffers are bounded
by these byte/count caps, not a universal RSS promise. Packing SHA-256-format
Git object databases, compressed formats, Windows or other filesystem/platform
combinations has not been verified by this dated rehearsal.

Output needs an existing trusted parent. The final directory must not exist;
publication uses exclusive file creation, verifies directory identities around
writes and never deletes/reuses a caller's destination. Parent symlinks are
resolved, not treated as a confinement boundary. Separate identity checks cannot
make path operations safe against a hostile concurrent directory swap. An I/O
failure after creation can leave private partial output for inspection; it is
not a successful archive and is never automatically swept or overwritten.
The three outputs are not one atomic transaction; no directory-fsync, power-loss
durability or guaranteed stdout delivery is claimed. Existing application
schemas, CLI output/exits, validation and budgets are unchanged.
