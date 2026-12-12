# Independent export vectors

These are hand-authored synthetic test vectors, not export output or chain data.
The `rpc` label in `direct-v2.json` is intentionally an unverified file label.
All timestamps, addresses, hashes and bytecode are invented.

- `empty-v1.json`: empty target code, noncanonical implementation word, populated
  admin, empty beacon and no separate implementation observation.
- `direct-v2.json`: direct implementation provenance and separately observed code.
- `migrated-v3.json`: preserved v1 migration provenance and not-recorded implementation.
- `beacon-v4.json`: exact integers above JavaScript's safe range, recorded genesis,
  beacon provenance and an actual empty implementation-code observation.
- `beacon-v4.expected.json`: every expected label/value and section order, authored
  independently from production formatting. Literal slot positions and SHA-256
  values of decoded `60006000` and empty bytes were checked separately.
- `escaping.json`: literal expected HTML encodings and Markdown code spans for
  hostile tags, attributes, links, entities, pipes, backticks and boundary spaces.

Tests compare both rendered representations with these expected rows, and check
fixed passive HTML structure/CSP separately. Derived cases cover all skip states,
versions, migrations, uint256 maxima, malformed data, caps, file races and no IO
side effects. No fixtures claim safety, provider honesty, finality or upgrades.
