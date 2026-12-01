# Taint trace at block 26438039

- Block N: 26438039 (hash `0x1b78f3f7c31cd5816085c215191aa0ec48c699c065ad3da1afafa0506e911a34`)
- Roots: the 2 addresses in excluded.json
- Source: legacy `Transfer` logs from deploy block 7615116 to N; balances read at N

## Stop rules

- A transfer to an address in known-labels.json is a hop whose stop is its kind (cex, dex, bridge, system); it is not expanded.
- A transfer to a root, or one that gives its recipient neither an earlier nor a shallower taint than it already has, is a hop with stop `visited`.
- A transfer that arrives at depth 5 gets stop `max-depth` and is not followed. Its recipient is expanded only if another inflow tainted it at a shallower depth.
- Transfers with value 0 (the 0% tax legs) and burns (transfers to 0x0) are skipped.
- Only transfers after an address's first tainted inflow in chain order (block, logIndex), over every path, are followed.
- Each followed transfer has depth 1 + the shallowest depth its sender was tainted at before it; a reached holder shows its shallowest depth.

## Reconciliation

For every root and every reached holder whose outflows were followed (reconciled: yes), Σ inflow − Σ outflow over its
full log history equals balanceOf at N (checked; a mismatch aborts with no report). The outflows checked are the very
logs the trace walked, so a page the provider dropped from them is a mismatch (unless dropped inflows cancel it exactly).
Holders reached only at max depth are not followed and are not reconciled (their balance is read directly at N); labeled
addresses are neither followed nor reconciled.

| root | inflow (wei) | outflow (wei) | balanceOf at N (wei) |
|------|--------------|---------------|----------------------|
| `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` | 411849223197556649048007783 | 0 | 411849223197556649048007783 |
| `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` | 411849223197556649048007783 | 411849223197556649048007783 | 0 |

## Hops (1)

| depth | from | to | value (wei) | block | logIndex | tx | stop |
|-------|------|----|-------------|-------|----------|----|------|
| 1 | `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` | `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` | 411849223197556649048007783 | 26339668 | 370 | `0x2f939e52b265574f7dcfad04b585fa2ef3fa06e620ad35aae6ab11b68fb142bd` | visited |

Reached holders (unlabeled, non-root): 0. With balance > 0 at N: 0.

## Flagged for human review

None.

This trace only flags: nothing is auto-excluded. A flagged holder needs human review before anyone edits
excluded.json, which changes only through a reviewed commit with evidence.
