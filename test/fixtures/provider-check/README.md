# Independent provider-check fixtures

These are invented loopback inputs, not chain observations or production RPC
captures. `profile.json` fixes the eleven probe IDs/methods and expected SHA-256
independently of the implementation; the digest uses Python hashlib. No production
validator, plan, serializer or error classifier creates the expected values.

`errors.json` states the expected narrow classification independently. The
[JSON-RPC error object and codes](https://www.jsonrpc.org/specification#error_object)
were checked on 2026-12-01: -32601 is method-not-found, -32602 invalid parameters,
-32603 internal error. [EIP-1898](https://eips.ethereum.org/EIPS/eip-1898#specification)
recommends -32001 for a missing block; this remains a provider-reported absence,
not proof of pruning or a global support claim. Misleading error text must never
change classification or enter output. Other pruned/revert errors stay ambiguous.

The three literal storage positions follow
[EIP-1967](https://eips.ethereum.org/EIPS/eip-1967#specification). Tests assert exact
hash selectors, dependency skips, critical stops, invalidation and preserved
legacy errors separately from these fixtures.
