# Claiming from a contract address

This guide is for a holder of the old WBX token whose address is a contract: a multisig, a Safe, or a contract with an operator. An address that signs with its own key follows the normal claim flow in the dApp.

## Why the contract must act

The Migrator reads the Merkle leaf as (`msg.sender`, `cap`). `claim(uint256,uint256,bytes32[])` burns from `msg.sender` (`burnFrom` on the old token, which needs an allowance) and mints to `msg.sender`. There is no claim on behalf of another address. So the contract itself must call both: `approve(` of the Migrator on the old token, and `claim` on the Migrator.

Moving the old balance to another wallet does not help: the new address has no leaf, and its claim reverts with `InvalidProof`.

## Before you start

- Take the Migrator and old token addresses from the official announcement only. The operator publishes them from `packages/contracts/deployments/1.json`. Any other address is fake.
- Check that the old balance of the contract (`balanceOf`) is at least the `amount` you claim.
- Check that `isBlocked(address)` on the new WBX is false for the contract. For a blocked account the mint reverts with `AccountBlocked`.
- Claims add up to the `cap` of the leaf. `claimed(address)` on the Migrator shows what was already migrated, and a claim above the rest reverts with `ExceedsCap`.

## Finding the leaf

The leaf of an address is in the published shard `proofs/<xx>.json`, where `<xx>` is the first byte of the address in lowercase. The same files are in `packages/snapshot/out/$N/proofs/` in this repo. The fields are `.cap` and `.proof`:

```sh
export ADDR=<EIP-55 address of the contract>
SHARD="packages/snapshot/out/$N/proofs/$(printf '%s' "$ADDR" | cut -c3-4 | tr 'A-F' 'a-f').json"
CAP="$(jq -er --arg a "$ADDR" '.[$a].cap' "$SHARD")"
PROOF="$(jq -ec --arg a "$ADDR" '.[$a].proof' "$SHARD" | tr -d '"')"
```

## Multisig wallets and Safes

Submit two transactions from the multisig itself, in this order:

1. `approve(address,uint256)` on the old token, with the Migrator as the spender and the exact `amount` as the value (never an unlimited approve).
2. `claim(uint256,uint256,bytes32[])` on the Migrator, with `CAP`, `amount` and `PROOF`.

Every signer checks the destination, the function and the arguments before signing. If the wallet joins the two calls in one batch transaction, the batch must hold only these two calls with these values. A multisig that can execute an arbitrary call follows the same pair.

## Contracts with an operator

The operator makes the contract send the same two calls, through its generic execution function, a module or a role. If the function only accepts fixed destinations, see the section "If the contract cannot make the calls".

## After the claim

- `claimed(address)` on the Migrator equals the total migrated.
- `balanceOf` on the new WBX shows the new balance.
- If the `approve` was larger than the claim, set the remaining allowance on the old token back to zero.

## If the contract cannot make the calls

A contract that cannot make `msg.sender` call `approve` and `claim` cannot migrate. The way out is to upgrade the contract, or to give it a module or a role that makes both calls. Claims have no deadline. If that is not possible, write to the official channels of the announcement.

For contracts that cannot claim, no automatic compensation is promised. Whether to compensate them is an owner decision that has not been taken yet (`docs/launch/RUNBOOK.md`, section "Owner decisions"). The only decided case is the reimbursement of the PoolManager liquidity providers (`docs/launch/GOVERNANCE.md`, section "PoolManager reimbursement"), and it does not cover other contracts. A contract that is not in the tree (removed at the snapshot) is outside the claim, and the same sentence applies.

## Legacy BCH handler

If the contract ever called `bchAuthorize` on the old token, call `bchRevoke()` on the old token as soon as possible: the handler can move the balance at any time, and a holder it empties cannot burn it. Details are in the section "Powers and quorums" of `docs/launch/GOVERNANCE.md`.
