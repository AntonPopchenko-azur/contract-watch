# Independent proxy-path fixtures

`mixed.json` is invented loopback data, not a chain capture. It fixes A → B via
implementation slot, B → C via the standard 45-byte minimal runtime, C → D via
one beacon return, then a terminal STOP-code address. Expected order, targets,
edge kinds, 24-request count and SHA-256 digests are authored independently of
the production walker (digests use Python hashlib). No production constants,
selection logic or report generator creates the expected values.

Slot positions and beacon semantics follow [EIP-1967](https://eips.ethereum.org/EIPS/eip-1967#specification).
The literal runtime uses [EIP-1167](https://eips.ethereum.org/EIPS/eip-1167#specification)
with bytes 10–29 replaced by C. Checks were made on 2026-11-29. Additional byte
mutation/unsupported fixtures come from the independently authored
[minimal-proxy vectors](../minimal-proxy/README.md).

Tests alter this synthetic graph for cycles, repeated beacon targets, empty and
ambiguous evidence, every visit bound, independent address storage context,
protocol failures, identity races and resource limits. Reading B's storage does
not model executing B's code under A's storage through DELEGATECALL.
