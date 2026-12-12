# Export one saved snapshot offline

Choose one saved snapshot and an explicit format:

```sh
node bin/contract-watch.js export examples/before.json --format markdown
node bin/contract-watch.js export examples/beacon-before-v2.json --format html
```

The command writes the complete report to **stdout only**. Markdown is readable
as text or in a CommonMark viewer. HTML is a standalone document that can be
opened locally with JavaScript disabled; it uses system fonts and embedded CSS,
without scripts, links, images or external resources. Both formats contain the
same observations. Nothing connects to a chain or refreshes the saved snapshot.

To save an export, redirect stdout to a new filename in a directory you control.
This shell example refuses to overwrite an existing destination:

```sh
(set -C; node bin/contract-watch.js export examples/before.json --format markdown > report.md)
(set -C; node bin/contract-watch.js export examples/beacon-before-v2.json --format html > report.html)
```

Shell redirection happens outside Contract Watch: the shell creates the file
before validation and can leave an empty or partial file on failure/interruption.
Never redirect onto a snapshot or other input. The command has no `--out`,
private-file writer, rollback or atomic input/output transaction. File permissions
for redirected output are controlled by the shell/umask. Check the command exit
status before relying on the saved report.

## Interface and exits

`export FILE --format markdown|html` accepts exactly one explicit path and one
required format. The `--format` pair may precede or follow the path. Formats are
case-sensitive. Unknown/repeated flags, missing values, extra files,
`--format=html`, `--json`, `--out`, `--rules`, `--template` and capture options fail
with `USAGE`. Prefix a filename starting with `-` with `./`.

Success exits **0** with one complete report submission and empty stderr.
Empty code, noncanonical words, skipped or not-recorded observations are valid
saved data and still exit 0. Read, encoding, JSON, schema or file-identity failures
exit **1** with **empty stdout** and the fixed `EXPORT_INPUT` message. A rejected
internal display scalar uses `EXPORT_TEXT`; output over the cap uses
`EXPORT_REPORT`. No path, arbitrary input string, endpoint, provider error or
stack is copied into stderr. There is no partial error report.

The existing stdout error policy remains: a broken pipe is a normal consumer
close (exit 0); other stdout errors set exit 1. Submission is not a guarantee of
complete delivery. Signals use ordinary offline process behavior; this command
does not add the live capture signal/drain lifecycle or a hard I/O deadline.

## Report contents

The presentation is labeled **Offline export v1**, independently of the saved
snapshot schema. It is not a new snapshot, diff or machine-readable JSON schema.
The sections have a fixed order:

1. **Snapshot identity:** source, schema version, saved capture time, exact decimal
   chain ID, target, exact decimal and hexadecimal block number, block hash,
   genesis status/hash and saved migration provenance.
2. **Target code:** empty/nonempty state, decoded byte count and SHA-256 fingerprint.
3. **Implementation, admin and beacon slots:** fixed position, complete raw word,
   empty/address/noncanonical interpretation and available address interpretation.
4. **Separate implementation observation:** status, skip reason, address, provenance,
   beacon address/raw result where recorded, and separate code state/size/SHA-256.
5. **Evidence limits:** fixed explanations of scope and trust.

`synthetic` is explicitly marked **demonstration only**. `rpc` is explicitly an
**unverified saved file label**, not a new RPC verification. Capture times are
retained from the file; export adds no observation timestamp or authentication.
Matching or recorded genesis does not establish ancestry or provider honesty.

Genesis absent in v1–v3 is displayed as not-recorded, with an unavailable hash.
V4's observed or not-recorded state is retained. A v1 file has no separate
implementation observation; v3/v4 not-recorded and v2–v4 skipped observations
retain their meanings and unavailable address/code. Skip reasons and migration
`fromVersion` are displayed only when actually saved and validated. No migration,
address inference or beacon call occurs during export.

`no-code` means **observed empty implementation code**: zero bytes and the
SHA-256 of empty bytes are shown. It is distinct from unavailable code, where
size/fingerprint are explicitly unavailable. Target and implementation code are
never conflated. Fingerprints are SHA-256 of decoded bytes, not Ethereum code
hashes. Full bytecode is not printed. Raw words retain all 32 bytes, including
noncanonical high padding; those words are not silently shortened to addresses.

The report does not establish safety, upgrades, finality, exhaustive proxy
detection, execution behavior or authenticity. It describes the supplied file.
Existing inspect/diff/rules/minimal-proxy and all snapshot formats are unchanged.
There is no history/watch/provider integration or multi-file comparison here.

## Passive formatting and escaping

All snapshot fields are strictly validated before rendering. Display scalars
are also bounded to 4096 UTF-16 code units, nonempty and well formed; Unicode
control/format characters, line/paragraph separators and lone surrogates are
refused. The accepted snapshot schema supplies canonical hex, numeric/time
strings and closed status/provenance values, not arbitrary display markup.

Every Markdown data value is a single-line literal code span. Its backtick
delimiter is longer than any run inside the value, with padding that preserves
literal boundary spaces/backticks. Raw HTML, entities, links, images and code
syntax inside the span remain text. Headings/labels/prose are fixed application
text; data is never inserted into link destinations, headings or raw HTML.
The output uses lists rather than Markdown tables, avoiding table-pipe parsing.
This follows [CommonMark 0.31.2 code-span rules](https://spec.commonmark.org/0.31.2/#code-spans),
checked 2026-12-12. Nonconforming viewers or extensions may behave differently.

HTML data appears only in escaped text nodes: ampersands, angle brackets and
both quote forms are encoded; entities are not passed through. User values never
enter attributes, CSS, URLs or script contexts. Structure and styling are fixed.
Semantic headings/definition lists remain readable without CSS; long values
wrap, with narrow-screen and print styles. No JS is needed.

An early Content-Security-Policy meta element sets `default-src 'none'`, permits
only the SHA-256 hash of the fixed inline stylesheet, and refuses base URLs and
form actions. There is no reporting endpoint. This is additional protection,
not a substitute for escaping; browser support and meta-policy limitations still
apply. See the [W3C CSP meta-delivery specification](https://www.w3.org/TR/CSP3/#delivery-html-meta-element),
checked 2026-12-12. No claim is made that arbitrary modified HTML is safe.

## Bounds and source preservation

| Resource | Limit |
| --- | --- |
| v1 input | **512 KiB**, including whitespace |
| v2/v3/v4 input | **768 KiB**, including whitespace |
| Target/implementation code | **128 KiB each**, decoded |
| JSON nesting | **6** containers |
| Markdown or HTML output | **32 KiB UTF-8**, including final newline |

The established bounded reader checks named/open identity, inode, mode, regular
file type, size, actual bytes and descriptor/path size/mtime around reading. Open
is read-only, nonblocking and no-follow. Final symlinks, directories, broken links,
FIFOs and sockets are refused. At most the common 768 KiB ceiling plus one byte
is read; v1's smaller limit is applied after JSON parsing. Read/stat/open/close
errors suppress output, and the handle closes before parsing/rendering. UTF-8
is fatal; BOM, duplicate decoded keys, excessive depth, malformed JSON and all
snapshot schema inconsistencies are rejected.

The completed output string is checked against its byte cap before stdout is
called. No file writes, `.env`/config discovery, environment lookup, network,
RPC, template execution or dependencies are added. Input bytes, mtime and
permissions are preserved; ordinary filesystem access-time updates are outside
this promise. Tests use local temporary fixtures and no production endpoints.

Use stable files in directories you control. Parent components are not pinned,
and concurrent hostile writers or restored metadata can evade these checks.
The report reflects bytes read; a file can change after its read. There is no
atomic input/output transaction or hard filesystem/stdout time bound, and crash,
SIGKILL, interrupted consumers or external redirection may interrupt delivery.

[Independent vectors and expected rows](../test/fixtures/snapshot-export/README.md)
cover formats, provenance, escaping, boundaries, file races and compatibility.
