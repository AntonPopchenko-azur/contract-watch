# Independent provider comparison vectors

`pair.json` is hand-authored synthetic data, not an output of the comparison,
profile engine or a live chain. Literal slot positions were checked against
[EIP-1967](https://eips.ethereum.org/EIPS/eip-1967#specification) on 2026-12-04.
Its two four-byte code strings differ in the last byte; implementation and admin
words differ in their address bytes; the second beacon word differs only in
high padding while retaining the same low address bytes. All four comparisons
must be disagreement. The expected first-code SHA-256 was calculated separately
from decoded `60006000`, not copied from production serialization.

Tests independently specify the 11-method plan, literal positions, source order,
selectors, expected outcomes and contradictions. Derived cases deliberately
replace raw bytes, empty words, metadata, identity, errors and transport encoding.
Every RPC server binds to loopback. The fixture does not establish provider
honesty, independence, an upgrade or contract safety.
