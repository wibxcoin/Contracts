# ERC-7730 clear-signing descriptors

These descriptors let Ledger devices (and other ERC-7730 wallets) show WiBX v2 transactions as readable text
instead of raw calldata. Project site: https://wibx.io

## Files

| File | Shows |
|------|-------|
| `calldata-Migrator.json` | `claim` as "Migrate WBX to v2", with the amount in legacy WBX |
| `calldata-ReserveVault.json` | `withdraw` ("Withdraw WBX from vault"), `setBeneficiary` ("Change vault beneficiary") and `lockBeneficiary` ("Lock vault beneficiary"), each with the beneficiary spelled out and, for `withdraw`, the amount in WBX. For direct calls on the vault only (see "Vault Safe signers") |
| `calldata-WBX.json` | `transfer` ("Send WBX"), `approve` ("Approve WBX spending"), `transferFrom` ("Send WBX from another account"), on-chain `permit` ("Submit WBX permit") and `multicall` ("Batch WBX actions", each inner call rendered with this same descriptor) |
| `eip712-permit-WBX.json` | The EIP-712 `Permit` message ("Authorize WBX spending"), domain `WiBX Utility Token` / `1` |

Related: `../test/ERC7730.t.sol` (`ERC7730Test`) and `../erc7730-requirements.txt` (the hash-pinned linter).

The `$schema` value (`../../specs/erc7730-v2.schema.json`) is relative to the registry layout (`registry/wibx/`).
It does not resolve here; the linter is run with `--v2` explicitly.

## Checks

```bash
pnpm --filter @wibx/contracts run erc7730          # erc7730 lint --v2 on the four files
forge test --match-contract ERC7730Test             # descriptor vs compiled contracts and predicted addresses
```

- The lint script lists the four files and never the folder: the linter treats any file whose name starts with
  `calldata`/`eip712` as a descriptor, so future `testsv2` files would be linted by mistake.
- Before mainnet deployment the linter prints `Could not fetch ABI` (chain 31337 is not on Sourcify or Etherscan)
  and skips the field checks. `ERC7730Test` covers them: selectors derived from each format key, field paths equal
  to the parameter names, the `Permit` typehash (by executing a real permit signed with it), the EIP-712 domain,
  token metadata (name, ticker, decimals), the vault amount unit (`base` and `decimals` read from the token) and
  deployment addresses (the vault one must be the CREATE of the deployer at its nonce). It also pins the text the holder reads: the
  label of every field (`Amount` vs `Snapshot balance`, `From` vs `To`), the exact text of every
  `interpolatedIntent` (so a swapped `{from}`/`{to}` or `{owner}`/`{spender}`, or `{cap}` in `claim`, fails), and
  the "Unlimited" threshold `constants.max` = 2^255. The linter checks none of these.
- `Display intent too long` warnings come only from `interpolatedIntent`; every `intent` is at most 30 characters.

## Linter version

`erc7730==1.0.13` from PyPI (LedgerHQ), the last stable release before 1.0.14, by project decision. It is
hash-pinned in `../erc7730-requirements.txt` (compiled with `--exclude-newer 2026-11-23`, Python 3.12) and installed
with `uv pip install --require-hashes` in the `erc7730` CI job. Locally, install it as the root `README.md` shows
(Prerequisites): `uv tool install --python 3.12 erc7730==1.0.13 -c packages/contracts/erc7730-requirements.txt`.
The `erc7730` script refuses any other installed version (the interpreter on the `erc7730` shebang must report
1.0.13), like the slither and halmos scripts.

The registry runs a different linter: the `sourcifyeth/python-erc7730` fork pinned in its own
`.github/requirements.txt`, with `--require-verified` (an unverified contract on Sourcify is an error). Results can
differ from ours. Run the registry linter at go-live (step 5 below).

## Addresses

- The descriptors only carry chainId 31337 (the local mainnet-fork rehearsal). Those addresses are derived by
  `Deploy._predicted` from `deployments/<id>.json .deployer` and `script/config/<id>.json .deployerNonce`; the vault
  address is the CREATE of that deployer at that same nonce.
- When `deployments/1.json` exists, `ERC7730Test` fails until each descriptor gets a chainId 1 entry, and it only
  accepts the value computed by `_predicted` (EIP-55). No mainnet address is ever typed by hand.

## Legacy token approve (SIGN-03)

The migration asks holders to `approve` the Migrator on the legacy token
`0xbB97e381F1d1e94ffa2A5844F6875e6146981009`. That token is already in the Ledger Crypto Asset List (CAL):

```bash
curl 'https://crypto-assets-service.api.ledger.com/v1/tokens?contract_address=0xbb97e381f1d1e94ffa2a5844f6875e6146981009&output=id,name,ticker,decimals,contract_address,network,delisted,standard,descriptor,live_signature'
```

Queried 2026-11-30 (20:00 UTC). Response, relevant fields:

| Field | Value |
|-------|-------|
| `id` | `ethereum/erc20/wibx_utility_token` |
| `name` | `WiBX Utility Token` |
| `ticker` | `WBX` |
| `decimals` | `18` |
| `network` | `ethereum` |
| `standard` | `erc20` |
| `delisted` | `false` |
| `descriptor` | `descriptorType: token`, signed for prod and test |

Ledger's token-support guide states: "You do not need to create a descriptor just to add basic token display".

Conclusion: no descriptor is written for `0xbB97e381F1d1e94ffa2A5844F6875e6146981009`. The approve is still checked
on a physical device at go-live, through the real dApp signing path (step 3). If it shows as blind signing there,
write `calldata-LegacyWBX.json` for its `approve`.

## Nested multicall

The v2 schema supports nested calldata (`"path": "data.[]"`, `"format": "calldata"`,
`"params": {"calleePath": "@.to"}`), with precedents in the registry (UMA, Aave). Whether the device renders it is
not checked yet (go-live step 3). If it falls back to blind signing, holders send the calls as separate
transactions. A multicall that contains an admin call shows that call as unknown; Safe signers verify admin batches
with `script/SafeTxHash.s.sol`.

## Vault Safe signers

The vault descriptor serves direct calls to the vault (a future owner that is an EOA or a Safe module). The vault owner
is the vault Safe, so its signers sign a Safe EIP-712 transaction, and on that path
the Ledger shows hashes and not the beneficiary. The control there is `SafeTxHash` (`script/SafeTxHash.s.sol`, "Vault catalog" in
`docs/launch/SAFE-SIGNING.md`): every hash the device shows must equal one the tool printed, and the expected
beneficiary comes from the approved address table.

## Go-live (human, in order)
This list runs inside `docs/launch/RUNBOOK.md`: item 2 is part of Step 12, whose deploy commit carries the
chainId 1 entries of the four descriptors, and items 3 to 7 (Ledger, `testsv2`, registry lint, PR, CAL) are Step 16.

1. Deploy, then verify every deployed contract on Etherscan and Sourcify.
2. Add the chainId 1 entry to each descriptor, then run `forge test --match-contract ERC7730Test` and
   `pnpm --filter @wibx/contracts run erc7730`.
3. On a physical Ledger, load the descriptors with the ERC-7730 Tester
   (`app.devicesdk.ledger.com/clear-signing-tools`) and check: `claim`, `transfer`, `approve`, `transferFrom`,
   EIP-712 `Permit`, `multicall`, `withdraw`, `setBeneficiary`, `lockBeneficiary` as direct calls on the vault (a descriptor check only, not the vault Safe signing path), and the legacy token `approve` through the real dApp path.
4. Build `testsv2` (one case per function in `display.formats`; follow an existing entity such as `registry/uma`
   or `registry/flare`). Unsigned EIP-1559 transactions:

   ```bash
   cast mktx --raw-unsigned --chain 1 --nonce 0 --gas-limit 100000 --gas-price 1gwei --priority-gas-price 1gwei \
     --from "$HOLDER" "$WBX" "transfer(address,uint256)" "$TO" 1000000000000000000
   ```

5. Clone `ethereum/clear-signing-erc7730-registry` (formerly `LedgerHQ/clear-signing-erc7730-registry`, which
   redirects). Copy the descriptors to `registry/wibx/` keeping only chainId 1, then lint with the registry's tools:

   ```bash
   for f in calldata-Migrator.json calldata-ReserveVault.json calldata-WBX.json eip712-permit-WBX.json; do
     jq 'walk(if type == "object" and has("deployments") then .deployments |= map(select(.chainId == 1)) else . end)' \
       "erc7730/$f" > "$REG/registry/wibx/$f"
   done
   cd "$REG"
   uvx --from "$(cat .github/requirements.txt)" erc7730 lint --require-verified registry/wibx/calldata-*.json registry/wibx/eip712-*.json
   .github/scripts/validate-json-schemas.sh
   ```

6. Open the PR with the text below. This is a public, irreversible action on a third-party repo.
7. Optional: ask Ledger to list WBX v2 in the CAL.

## Registry PR text

Fill every `<...>` placeholder from `deployments/1.json` at go-live; never type an address.

Title: `Add WiBX (WBX v2 token, Migrator and reserve vault)`

```markdown
Adds clear-signing descriptors for WiBX (https://wibx.io) on Ethereum mainnet, in `registry/wibx/`:

- `calldata-WBX.json`: WBX v2 ERC-20 (`transfer`, `approve`, `transferFrom`, `permit`, `multicall` with nested
  calldata) at `<deployments/1.json .wbx>`
- `eip712-permit-WBX.json`: EIP-2612 `Permit` for the same token (domain `WiBX Utility Token`, version `1`)
- `calldata-Migrator.json`: `claim` on the migration contract at `<deployments/1.json .migrator>`, which burns
  legacy WBX (`0xbB97e381F1d1e94ffa2A5844F6875e6146981009`, already in the Ledger CAL) and mints WBX v2 1:1
- `calldata-ReserveVault.json`: `withdraw`, `setBeneficiary`, `lockBeneficiary` on the reserve vault at
  `<deployments/1.json .reserveVault>`

Verification:
- Etherscan: <link for .wbx>, <link for .migrator>, <link for .reserveVault>
- Sourcify: <link for .wbx>, <link for .migrator>, <link for .reserveVault>

`testsv2/` has one case per function. Descriptors pass `erc7730 lint --require-verified` with the registry's linter
and were checked on a physical Ledger with the ERC-7730 Tester.
```
