# Independent local comparison rules vectors

The two v2 snapshots are hand-authored synthetic observations, not production
serializer output or chain data. They use a chain ID and block numbers above
JavaScript's safe integer range. The same beacon has different observed
implementation address/code; target code and the admin slot also differ.
Implementation and beacon raw slots remain unchanged.

`expected.json` independently specifies all six field identifiers in canonical
order, their statuses, full factual change identifiers, selected-only-beacon
significance and exact expected text lines. No production comparison function
was used to generate these expectations. Derived tests cover every field's
selected/excluded changes, v1–v4, empty code, noncanonical words, missing
observations, provenance transitions, forks and contradictions.

Files use invented timestamps/hashes/addresses. They do not establish an upgrade,
provider honesty, finality or contract safety. All file/race fixtures live in
local temporary directories; no live chain or credentials are required.
