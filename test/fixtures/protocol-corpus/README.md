# Independent protocol corpus controls

`controls.json` contains hand-authored synthetic snapshot v1–v4 controls, not
capture or migration output. All dates, hashes, chain IDs, addresses and code
are invented. V1 keeps a full noncanonical word and no implementation record;
v2 records a direct implementation; v3 records migration from v1 with missing
implementation; v4 records genesis and beacon provenance with observed empty code.
Tests assert literal fields and distinguish empty, absent and invalid states.

`manifests.json` freezes ordered case/input/oracle fingerprints for seeds
`c0ffee42` and `00000001`. The semantic oracles are the explicit controls and
mutation invariants, not the manifest hashes or target implementations.
The generator never uses a production validator to decide expected outcomes.

There are no discovered regression vectors in this directory: both 360-case
runs matched their expectations on 2026-12-15. Intentionally broken probes in
reducer tests are instrument checks, not findings in Contract Watch.
See [replay, reduction, coverage and bounds](../../../docs/PROTOCOL-CORPUS.md).
