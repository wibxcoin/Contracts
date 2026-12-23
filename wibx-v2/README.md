# Wibx 2.0

[![CI](https://github.com/wibxcoin/Contracts/actions/workflows/wibx-v2.yml/badge.svg?branch=feature/wibx-v2)](https://github.com/wibxcoin/Contracts/actions/workflows/wibx-v2.yml)
[![coverage](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg)](https://codecov.io/gh/wibxcoin/Contracts)
[![coverage contracts](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg?flag=contracts)](https://codecov.io/gh/wibxcoin/Contracts)
[![coverage snapshot](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg?flag=snapshot)](https://codecov.io/gh/wibxcoin/Contracts)
[![coverage web](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg?flag=web)](https://codecov.io/gh/wibxcoin/Contracts)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.38-363636?logo=solidity)](https://soliditylang.org)
[![Foundry](https://img.shields.io/badge/Foundry-1.9.0-orange)](https://getfoundry.sh)
[![OpenZeppelin](https://img.shields.io/badge/OpenZeppelin-5.7.0-4E5EE4?logo=openzeppelin)](https://www.openzeppelin.com/contracts)
[![license](https://img.shields.io/badge/license-MIT-blue)](#license)

Hard fork of the WiBX (WBX) token: a new ERC-20 (OpenZeppelin v5) with an anti-fraud blocklist and a `Migrator` that swaps the old token 1:1 against a snapshot Merkle tree.

## Overview

Wibx 2.0 is a hard fork of the WiBX (WBX) token on Ethereum mainnet. It has three new contracts:

- `WBX`: an OpenZeppelin v5 ERC-20 (with `ERC20Permit` and `ERC20Capped`), leaner than the old token and with an anti-fraud blocklist.
- `Migrator`: swaps the old WBX for the new one, 1:1, against a Merkle tree built from a chain snapshot. The burn on the old token and the mint on the new one happen in the same transaction.
- `ReserveVault`: an immutable vault that holds the 1.2B reserve of the new token.

A legitimate snapshot holder approves the `Migrator` on the old token and calls `claim` from the dApp (`apps/web`, whose UI is in pt-BR) with their leaf and proof. They migrate up to the balance they had at the snapshot (the leaf's cap), in one or more calls.

Core guarantees:

- The new token's supply never goes above 13.2B at any moment: the cap bounds the current supply, not the total ever issued (see [Supply](#supply)).
- The incident wallets have no leaf in the tree and are blocked from the constructor on. While blocked, an address cannot send or receive the new token, so it cannot claim either. Blocking is reversible and controlled by the treasury Safe (trust model in [Roles and security](#roles-and-security)).
- No leaf mints more than its snapshot cap, however many times it claims, and the sum of all claims never exceeds the tree total. The `Migrator` checks the caller's leaf and unused cap, not where the old WBX it burns came from: old WBX that reaches a leaf with unused cap after the snapshot (for example, a leaf that sold its balance after N) migrates through that leaf. Either way the new supply stays within the planned total (see [Supply](#supply)).
- After the deploy, the deployer holds no role and no balance; control sits with the Safes.

## Architecture

```mermaid
flowchart LR
    OLD["Old token (solc 0.5.0)"]
    MIG["Migrator"]
    WBXN["WBX"]
    VAULT["ReserveVault"]
    TSAFE["Treasury Safe"]
    VSAFE["Vault Safe"]
    MIG -->|burnFrom| OLD
    MIG -->|mint, only the immutable MIGRATOR| WBXN
    TSAFE -->|admin, blocklist, destroyer| WBXN
    WBXN -->|mint of 1.2B in the constructor| VAULT
    VSAFE -->|owner| VAULT
```

- **WBX** ([`packages/contracts/src/WBX.sol`](packages/contracts/src/WBX.sol)): `ERC20` + `ERC20Permit` + `ERC20Capped` + `AccessControlDefaultAdminRules` + `Multicall`. The constructor takes the treasury Safe, the `ReserveVault`, the `Migrator` address, the tree total and the initial list of blocked addresses; it mints the reserve to the vault and the rest of the 12B to the treasury. Every transfer goes through the blocklist in `_update`.
- **Migrator** ([`packages/contracts/src/Migrator.sol`](packages/contracts/src/Migrator.sol)): no admin, no deadline and no rescue. Its address is fixed in the WBX constructor (the deployer's nonce n+2), and claims are open from the deploy block on: there is no round to open or close. `claim(cap, amount, proof)` checks the leaf `(msg.sender, cap)` against the root, calls `burnFrom` on the old token and `mint` on the new one.
- **ReserveVault** ([`packages/contracts/src/ReserveVault.sol`](packages/contracts/src/ReserveVault.sol)): `Ownable2Step`, no `receive`, no `fallback` and no rescue. Only the owner withdraws, and always to the `beneficiary`.

## Contracts

| Contract | Network | Address |
|----------|---------|---------|
| Old WBX (solc 0.5.0) | Ethereum mainnet | [`0xbB97e381F1d1e94ffa2A5844F6875e6146981009`](https://etherscan.io/address/0xbB97e381F1d1e94ffa2A5844F6875e6146981009) |
| `WBX` (new) | Ethereum mainnet | to be deployed |
| `Migrator` | Ethereum mainnet | to be deployed |
| `ReserveVault` | Ethereum mainnet | to be deployed |

The official addresses of the new contracts come from `packages/contracts/deployments/1.json` after the go-live and are published by the announcement in Step 18 of the [RUNBOOK](docs/launch/RUNBOOK.md). Until then no address is official: distrust any address that shows up earlier.

## Roles and security

- `DEFAULT_ADMIN_ROLE`: the treasury Safe, through `AccessControlDefaultAdminRules` with a 2 days delay on admin changes (two-step transfer). It grants and revokes the other roles.
- `MIGRATOR`: an immutable address set in the constructor, the `Migrator` predicted at the deployer's nonce n+2. Only it mints: `mint` from any other caller reverts with `NotMigrator`. There is no minter role for the Safe to grant, no second round and no mint kill switch.
- `BLOCKLISTER_ROLE`: the Safe. `blockAccount` and `unblockAccount`.
- `DESTROYER_ROLE`: the Safe. `destroyBlackFunds`, only on blocked addresses.
- The incident addresses are blocked from the constructor on (`initiallyBlocked`). A blocked address reverts with `AccountBlocked` when it sends, receives or is the `msg.sender` of a transfer.
- The deployer gets no role and no balance: the constructor grants the roles to the Safe and mints only to the `ReserveVault` and to the Safe.
- The contracts are immutable: no proxy and no upgrade.
- `claim` is atomic: burn on the old token and mint on the new one in the same transaction, bounded by the tree leaf and by `ERC20Capped`. If any call fails, the whole transaction reverts.
- The `ReserveVault` is `Ownable2Step` and its owner is the vault Safe (2-of-3, a separate Safe, not the treasury one). Withdrawals go only to the `beneficiary`; `lockBeneficiary` pins the destination irreversibly, after the vault gate in Step 14 of the RUNBOOK. `renounceOwnership` always reverts.
- Emergency brakes: `blockAccount(migrator)` from the treasury Safe stops every claim atomically, and `unblockAccount(migrator)` reverses it; `blockAccount(vault)` makes every vault withdrawal revert until `unblockAccount`. `destroyBlackFunds` on the vault reverts on chain with `CannotDestroyReserve`.

Trust model: the treasury Safe is the admin and holds `BLOCKLISTER_ROLE` and `DESTROYER_ROLE`. It can block any address (not only the hacker's), unblock any address (the hacker's included; allowances and permits still valid from before the block become usable again, and a permit signed before the block survives `approve(x, 0)`: only a zero-value permit with the same nonce cancels it, see the subsection "Unblocking an address" of [GOVERNANCE](docs/launch/GOVERNANCE.md)) and destroy the balance of any blocked address with `destroyBlackFunds`. None of these calls has a delay: the 2 days delay applies only to admin changes. The one exception is the `ReserveVault` balance: the token refuses to destroy it (`CannotDestroyReserve`), for any holder of `DESTROYER_ROLE` (see [GOVERNANCE](docs/launch/GOVERNANCE.md)). Whoever trusts the guarantees above therefore trusts this Safe and its signers.

The minting fact, the emergency brake, admin rotation and the vault operation are in [GOVERNANCE](docs/launch/GOVERNANCE.md). Every signature follows the [SAFE-SIGNING](docs/launch/SAFE-SIGNING.md) procedure.

## Supply

`MAX_SUPPLY` is 13.2B and caps the total supply at any moment:

| Part | Constant | Value |
|------|----------|-------|
| Migration: sum of the tree leaves plus the treasury | `MIGRATION_SUPPLY` | 12B |
| Reserve vault, minted to the `ReserveVault` in the constructor | `RESERVE_SUPPLY` | 1.2B |
| Cap | `MAX_SUPPLY` | 13.2B |

The treasury receives `MIGRATION_SUPPLY − treeTotal` in the constructor, so leaves plus treasury add up to exactly `MIGRATION_SUPPLY`. `ERC20Capped` checks the supply in `_update` on every mint.

### Operational Recomposition Reserve

The 1.2B `RESERVE_SUPPLY` is the Operational Recomposition Reserve. It is held by the `ReserveVault` from the deploy on, and it is used only for security incidents, operational failures or fraud inside the WiBX ecosystem.

- **Reimbursement to the treasury for the 2026-11-02 incident with Mercado Bitcoin:** the reserve is the source designated for this payment, as stated in commit `c438cbb` (2026-12-12). The treasury Safe advanced the amount. The same amount (411,849,223.197556649048007783 WBX) is now transferred to the `beneficiary` (`withdraw(amount, expectedBeneficiary)`), tx `0xf6670c802c041b8aa97a42f916db005a8c325f1ccce4bea02cc1fff868736398`, block 26651087, 2026-12-17. The `beneficiary` is the WiBX paying wallet and receives this amount on behalf of the treasury Safe. The end result is the settlement of the amount advanced by the WiBX treasury, through the `beneficiary`.
  All transfers out of it are public on chain.
- **Single destination:** every `withdraw` pays the vault's one `beneficiary`, `0xC1AB0c708aA638aD492D99383217C033f0eeaB95`, signed by the vault Safe (2-of-3). The vault sends to no other address.
- **The incident of 2026-11-02:** exactly 411,849,223.197556649048007783 WBX, the amount taken in the incident (the incident wallet and the address that received it are listed in `packages/snapshot/excluded.json`), was paid to Mercado Bitcoin at `0xF1CB95Ab16c582365C01153dE226Ea64b6c56036` from the treasury Safe `0x54427b29072bF05Ec2A7214CFac23B1Ac226191d`, not from the `ReserveVault`. The incident wallets have no leaf in the tree, so that amount was part of the treasury mint (`MIGRATION_SUPPLY − treeTotal`). The payment is tx `0x5b52fa96f43f19de789effb92760a15b6bf3c547042810884eba0a742b2d2c27`, block 26624547, 2026-12-13.
- **The reserve balance:** the whole 1,200,000,000 WBX stays in the `ReserveVault` until the vault Safe (2-of-3) signs a withdrawal to the `beneficiary`, for the same purpose only: recomposing balances of users affected by a security incident, operational failure or fraud inside the WiBX ecosystem.
- **What the contract enforces:** only the destination of each withdrawal (the `beneficiary`, pinned by `lockBeneficiary`).


The cap bounds the current supply at each moment, not the total ever issued: tokens destroyed by `destroyBlackFunds` free room under the cap, but only the `MIGRATOR` mints, and only up to each leaf's cap, so the freed room is never minted again.

## Prerequisites

- Node 24 LTS (`.nvmrc`; Node 26 is also accepted by `engines`).
- pnpm 12.21.0, pinned in `packageManager`. Any pnpm >= 9.7 switches to that version on its own (or use `corepack enable`).
- Foundry 1.9.0 stable: `foundryup -i 1.9.0`. Never nightly: `pnpm run ci` refuses any other version.
- Slither: `uv tool install --python 3.12 slither-analyzer==0.11.6 -c packages/contracts/slither-requirements.txt` (pins the transitive dependencies; CI installs the same file with `--require-hashes`).
- Halmos: `uv tool install --python 3.12 halmos==0.3.3 -c packages/contracts/halmos-requirements.txt` (same scheme as Slither; CI installs the same file with `--require-hashes`).
- erc7730 (lint of the ERC-7730 descriptors): `uv tool install --python 3.12 erc7730==1.0.13 -c packages/contracts/erc7730-requirements.txt` (same scheme; the `erc7730` script refuses any version other than 1.0.13, the registry's `sourcifyeth` fork included).

`foundryup` installs into `~/.foundry/bin` and `uv tool` into `~/.local/bin`. Both must be on the `PATH`.

## Usage

Every command below runs inside `wibx-v2/` (in `wibxcoin/Contracts`, `cd wibx-v2` first).

```sh
pnpm install --frozen-lockfile
pnpm exec nx run-many -t build lint test --output-style=static
pnpm exec nx run-many -t coverage --output-style=static
pnpm run ci   # every gate in sequence, the same ones the wibx-v2.yml workflow splits into jobs
```

The workflow is [`wibx-v2.yml`](../.github/workflows/wibx-v2.yml).

Single targets: `pnpm exec nx run PROJECT:TARGET`.

| Project | Targets |
|---------|---------|
| `@wibx/contracts` | `deps`, `build`, `test`, `test:fork`, `lint`, `coverage`, `rehearse` (+ `pnpm --filter @wibx/contracts run slither`, `pnpm --filter @wibx/contracts run halmos` and `pnpm --filter @wibx/contracts run erc7730`) |
| `@wibx/snapshot` | `build`, `test` |
| `@wibx/web` | `build`, `test`, `e2e` |

### RPC

`test:fork` (mainnet fork) and the on-chain subcommands of `@wibx/snapshot` read the same endpoint: the fork uses `MAINNET_RPC_URL`, falling back to `ARCHIVE_RPC_URL`; the snapshot uses `ARCHIVE_RPC_URL`. With neither set (or empty), both fall back to the public gateway `https://mainnet.gateway.tenderly.co` (no SLA). It must be an archive node. In `ci`, `test:fork` runs after Slither and Halmos, so a network failure does not hide the static analysis.

### Mainnet dApp (`build:mainnet`)

The chain 1 build requires an `https:` `VITE_RPC_URL`. `VITE_REOWN_PROJECT_ID` defaults to the project's Reown projectId (public: it ships in the bundle); set it to override. `pnpm --filter @wibx/web dev:mainnet` serves the chain 1 dApp locally, with `VITE_RPC_URL` defaulting to a public https RPC. The RPC URL goes whole into the public bundle, with its path and any API key in it: use a key restricted by origin (allowlist of the site domain) at the provider, never the CI archive RPC key.

## Gates

- 100% lines/statements/branches/functions in the three projects (Vitest thresholds; in Solidity, the `forge coverage` gap report must be empty).
- `forge lint --deny warnings`.
- Slither: any finding fails.
- Halmos (`test/ReserveVault.halmos.t.sol`): any counterexample fails, and the script refuses any version other than 0.3.3.
- erc7730: the ERC-7730 descriptor lint fails on any error, and the script refuses any version other than 1.0.13.

The [`wibx-v2.yml`](../.github/workflows/wibx-v2.yml) workflow runs on push and pull request and splits the verification into 7 jobs:

| Job | What it runs |
|-----|--------------|
| `build-lint-test` | Nx `build`, `lint` and `test`, the `tools/` tests and the drift check of `deployments` and `script/config` |
| `coverage` | Nx `coverage` and the `@wibx/snapshot` and `@wibx/web` tests; only after the 100% gates pass, it uploads the lcov files to Codecov with the `contracts`, `snapshot` and `web` flags |
| `slither` | `pnpm --filter @wibx/contracts run slither` |
| `halmos` | `pnpm --filter @wibx/contracts run halmos` |
| `erc7730` | `pnpm --filter @wibx/contracts run erc7730`: lint of the ERC-7730 descriptors, with the tool installed from `--require-hashes`; no Foundry and no secret |
| `fork` | `test:fork` and `rehearse` against mainnet; reads the `MAINNET_RPC_URL` secret and fails without it |
| `e2e` | Playwright (Chromium) tests of the dApp against a fork; reads the `MAINNET_RPC_URL` secret and fails without it |

Pull requests from forks and from Dependabot get no secrets, so `fork` and `e2e` fail on them.

## Batch transfers

The v2 `WBX` inherits `multicall(bytes[])` from OpenZeppelin 5.7. Each item runs as a delegatecall to the token itself with `msg.sender` preserved, so the blocklist and the mint gate apply to every inner call. One failing item (for example a blocked recipient, `test_multicall_blockedRecipient_revertsWholeBatch`) reverts the whole batch. `multicall` is not payable. A `permit` inside a batch can be front-run, which reverts the batch: drop the permit when the allowance already covers the transfers.

Rules for every batch:

- Send at most 200 transfers per batch.
- Filter every recipient with `isBlocked` first; a blocked recipient reverts the whole batch.
- Estimate the gas of each batch and send it only if the estimate is at or below 16,777,216, the per-transaction gas cap of EIP-7825 (Fusaka, live on mainnet since 2025-12-03); split the batch if it is above. 200 `transfer` calls take about 11.3M gas of execution (one `transfer` costs at most 56,407 gas, to a new recipient), so the cap leaves room, and the estimate is the real gate.

**Exchange deposits:** a deposit to an exchange is always a plain `transfer(address,uint256)`, one transaction per deposit, never inside `multicall` and never through `transferFrom`, because exchanges usually credit only the direct call.

With `cast`, from `wibx-v2/`, one CSV of `to,amount_wei` lines per batch (signing on the Ledger). Save it as a script and run it with `bash`, so that every `exit 1` stops the script before anything is sent:

```sh
read -rs RPC && export RPC                     # your node URL, typed, never stored
WBX="$(jq -er .wbx packages/contracts/deployments/1.json)"
FROM="<your Ledger address>"
CALLS=()
while IFS=, read -r TO AMOUNT_WEI || [ -n "$TO" ]; do   # also reads a last line without a newline
  AMOUNT_WEI="${AMOUNT_WEI%$'\r'}"                       # CRLF files
  B="$(ETH_RPC_URL="$RPC" cast call "$WBX" "isBlocked(address)(bool)" "$TO")" || { echo "RPC error on $TO: STOP"; exit 1; }
  [ "$B" = true ] && { echo "blocked, skipped: $TO"; continue; }
  [ "$B" = false ] || { echo "unexpected isBlocked output for $TO: STOP"; exit 1; }
  C="$(cast calldata "transfer(address,uint256)" "$TO" "$AMOUNT_WEI")" || { echo "bad row $TO,$AMOUNT_WEI: STOP"; exit 1; }
  CALLS+=("$C")
done < batch.csv
[ "${#CALLS[@]}" -ge 1 ] && [ "${#CALLS[@]}" -le 200 ] || { echo "batch size ${#CALLS[@]}, not 1 to 200: STOP"; exit 1; }
LIST="[$(IFS=,; echo "${CALLS[*]}")]"
G="$(ETH_RPC_URL="$RPC" cast estimate "$WBX" "multicall(bytes[])" "$LIST" --from "$FROM")" || { echo "estimate failed: STOP"; exit 1; }
[ "$G" -le 16777216 ] || { echo "estimate $G above the EIP-7825 cap: STOP"; exit 1; }
ETH_RPC_URL="$RPC" cast send "$WBX" "multicall(bytes[])" "$LIST" --ledger --from "$FROM"
```

With viem, `client` is a public client and `wallet` a wallet client of a hardware-wallet account; no key lives in the code:

```ts
import { encodeFunctionData, parseAbi } from 'viem';

const abi = parseAbi([
  'function transfer(address,uint256) returns (bool)',
  'function isBlocked(address) view returns (bool)',
  'function multicall(bytes[]) returns (bytes[])',
]);
const CAP = 16_777_216n; // EIP-7825
// No default: 0 on the first run, then the first batch not yet confirmed.
const raw = process.env.START_BATCH;
if (raw === undefined || !/^\d+$/.test(raw)) throw new Error('set START_BATCH explicitly (0 on the first run)');
const START = Number(raw);
// Batch k is always rows[200k..200k+199]: a blocklist change between runs never shifts a batch.
for (let i = START * 200; i < rows.length; i += 200) {
  const part = rows.slice(i, i + 200);
  const blocked = await client.multicall({
    allowFailure: false,
    contracts: part.map((r) => ({ address: WBX, abi, functionName: 'isBlocked', args: [r.to] })),
  });
  const skipped = part.filter((_, j) => blocked[j]);
  if (skipped.length) console.warn(`batch ${i / 200} blocked, not paid:`, skipped.map((r) => r.to));
  const data = part.filter((_, j) => !blocked[j]).map((r) => encodeFunctionData({ abi, functionName: 'transfer', args: [r.to, r.amount] }));
  if (data.length === 0) continue;
  const gas = await client.estimateContractGas({ address: WBX, abi, functionName: 'multicall', args: [data], account });
  if (gas > CAP) throw new Error(`batch ${i / 200}: ${gas} > ${CAP}: split it; batches before ${i / 200} are paid`);
  const hash = await wallet.writeContract({ address: WBX, abi, functionName: 'multicall', args: [data], account, gas });
  console.log(`batch ${i / 200} sent: ${hash}`); // recorded before waiting
  // Wait for each batch: a revert must stop the run, and the next estimate must see this batch's state.
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`batch ${i / 200} reverted: ${hash}; batches before ${i / 200} are paid, rerun with START_BATCH=${i / 200}`);
}
```

A stop never undoes the batches already mined. `START_BATCH` has no default and the script refuses to run without it: set it to `0` on the first run only, and on a rerun to the first batch not yet confirmed, with the same `rows` in the same order. Batch k is always rows 200k to 200k+199 of `rows`, checked with `isBlocked` right before it is sent, so a blocklist change between runs never shifts a batch: no row is paid twice or skipped. The rows printed as `blocked, not paid` were not paid: keep those lines. On a timeout or a lost connection, the last printed hash may still be mined: check it with `cast receipt <hash>` before any rerun, and if its `status` is `1` that batch is paid too.

Migrating from the v1 `sendBatch`: the old token's `sendBatch(address[] recipients, uint256[] values, address from)` (up to 100 items, with the v1 fee; with `from` set to another account it spent that account's allowance) does not exist in v2, and v2 has no fee. Use `multicall` with `transfer(to, value)` items when you are the sender, or with `transferFrom(from, to, value)` items when you hold an allowance from `from`. The same limits apply: at most 200 items and the EIP-7825 cap.

Treasury batches: a batch from the treasury is a Safe transaction with operation 0 to `WBX.multicall([transfer...])`. `SafeTxHash` prints `multicall to ...` and one `call i transfer(<to>, <amount>)` line per item; the signing procedure is in [SAFE-SIGNING](docs/launch/SAFE-SIGNING.md). Once the treasury moves, `CheckLive` no longer holds. Every treasury transaction consumes the treasury Safe nonce and invalidates the pre-built emergency brake: rebuild the brake (the Step 10 recipe of the [RUNBOOK](docs/launch/RUNBOOK.md)) at the new nonce right after it executes. After an admin rotation, the brake is built and signed by the new Safe.

## Deploy

The mainnet deploy follows the [RUNBOOK](docs/launch/RUNBOOK.md) step by step: snapshot and tree, signer review of the root (Step 9), pre-built emergency brake (Step 10), deploy with the Ledger (Step 11), explorer verification (Step 12), signers' live check (Step 13), vault gate (Step 14), dApp publication and announcement (Steps 17 and 18). This README offers no shortcut.

## Documentation

- [RUNBOOK](docs/launch/RUNBOOK.md): the go-live in steps, each with an exit check and a sign-off.
- [GOVERNANCE](docs/launch/GOVERNANCE.md): minting fact, emergency brake, admin rotation and the reserve vault.
- [SAFE-SIGNING](docs/launch/SAFE-SIGNING.md): how each signer computes the hash they sign, and the catalog of Safe operations.
- [MB-CHECKLIST](docs/launch/MB-CHECKLIST.md): what WiBX and Mercado Bitcoin confirm in writing before and during the go-live.
- [ANNOUNCEMENT](docs/launch/ANNOUNCEMENT.md): the anti-phishing announcement text.
- [CONTRACT-HOLDERS](docs/launch/CONTRACT-HOLDERS.md): how a holder whose address is a contract (a multisig, a Safe, a contract with an operator) claims, and what to do if it cannot.
- [`packages/contracts/erc7730/README.md`](packages/contracts/erc7730/README.md): the ERC-7730 clear signing descriptors and their go-live.

## Layout

- `packages/contracts`: Foundry + Soldeer
- `packages/snapshot`: Node TS script
- `apps/web`: Vite + React
- `docs/launch`: runbook, governance, Safe signing, MB checklist and announcement

Wibx 2.0 lives in `wibx-v2/` of the [`wibxcoin/Contracts`](https://github.com/wibxcoin/Contracts) repository, branch `feature/wibx-v2`. The root of that repository keeps the untouched v1, the `.github/workflows/wibx-v2.yml` workflow and `codecov.yml`.

Nx edges: web → contracts → snapshot.

## License

The contracts in `packages/contracts/src` declare `SPDX-License-Identifier: MIT`. The [`LICENSE`](../LICENSE) at the root of `wibxcoin/Contracts` (Apache 2.0) is the repository license. The two diverge, and the final Wibx 2.0 license is still to be decided by the repository owner. Until then, the license badge reflects only the contracts' SPDX identifier.

## Disclaimer

The WIBX Token (WBX) is a utility token, intended for operational use in the WiBX ecosystem. It does not constitute a security, an investment or a promise of return.
