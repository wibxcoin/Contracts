#!/usr/bin/env bash
# DEP-04 mainnet deploy of ReserveVault, WBX and Migrator (pnpm --filter @wibx/contracts deploy:mainnet). Phase 8 runs it; never Nx.
# Signer: the Ledger (--ledger --sender), or the encrypted Foundry keystore named by DEPLOYER_ACCOUNT (forge asks for
# its password). This file reads no signing key, seed or password from the environment or disk.
#
# Normal run: one signed broadcast of script/Deploy.s.sol, which writes a draft (deployments/drafts/),
# then finalize_deployment makes deployments/1.json from that draft and the receipts, then Sourcify + Etherscan V2
# verification, each confirmed independently on the explorer. Any failure exits non-zero. A previous mainnet
# broadcast or an existing deployments/1.json is never broadcast again.
# VERIFY_ONLY=1: re-verify a finalized deployments/1.json without broadcasting.
# RESUME=1: finish a partial broadcast (forge --resume, same signer/flags), then finalize and verify; the draft
# must match the recorded broadcast, checked before the Ledger.
#
# Env: DEPLOYER (deployer address), ETHERSCAN_API_KEY, MAINNET_RPC_URL, optional DEPLOYER_HD_PATH (Ledger path) or
# DEPLOYER_ACCOUNT (keystore name in ~/.foundry/keystores), never both.
# forge's own errors can print the resolved RPC endpoint: do not share this terminal or its log (Phase 8 runbook).
# The URL never reaches argv (visible to every local user through ps): cast reads ETH_RPC_URL and forge the
# foundry.toml alias `mainnet`, which resolves ${MAINNET_RPC_URL}.
set -euo pipefail
: "${DEPLOYER:?set DEPLOYER to the deployer address}" \
  "${ETHERSCAN_API_KEY:?set ETHERSCAN_API_KEY (Etherscan V2)}" \
  "${MAINNET_RPC_URL:?set MAINNET_RPC_URL (mainnet RPC)}"
cd "$(dirname "$0")/.."

fail() { echo "deploy: $*" >&2; exit 1; }
for t in forge cast jq curl; do command -v "$t" >/dev/null 2>&1 || fail "$t not found"; done
if [ -n "${DEPLOYER_ACCOUNT:-}" ]; then
  [ -z "${DEPLOYER_HD_PATH:-}" ] || fail "set DEPLOYER_ACCOUNT (keystore) or DEPLOYER_HD_PATH (Ledger), not both"
  SIGNER=(--account "$DEPLOYER_ACCOUNT") SIGNER_NAME="keystore $DEPLOYER_ACCOUNT"
else
  SIGNER=(--ledger ${DEPLOYER_HD_PATH:+--mnemonic-derivation-paths "$DEPLOYER_HD_PATH"}) SIGNER_NAME="Ledger"
fi
# shellcheck source=deploy-lib.sh
source script/deploy-lib.sh
[ "$(ETH_RPC_URL="$MAINNET_RPC_URL" cast chain-id 2>/dev/null)" = 1 ] || fail "MAINNET_RPC_URL does not answer chain id 1"
# A local mainnet fork answers chain id 1 too, and finalize would make its output look authoritative.
case "$MAINNET_RPC_URL" in
  *://localhost[:/]* | *://localhost | *://127.* | *://0.0.0.0* | *://\[::1\]*) fail "MAINNET_RPC_URL is a local host" ;;
esac
case "$(ETH_RPC_URL="$MAINNET_RPC_URL" cast client 2>/dev/null)" in
  "" | anvil* | Hardhat* | *Ganache* | *TestRPC*) fail "MAINNET_RPC_URL is a dev node or hides its client version" ;;
esac

J=deployments/1.json
R=broadcast/Deploy.s.sol/1/run-latest.json

addresses() {
  WBX=$(jq -er .wbx "$J") && MIG=$(jq -er .migrator "$J") && VAULT=$(jq -er .reserveVault "$J") \
    || fail "cannot read wbx/migrator/reserveVault from $J"
}

# Sourcify submission, then independent confirmation on both explorers. Returns 1 if anything is missing.
verify_all() {
  local ok=1
  addresses
  forge verify-contract "$WBX" src/WBX.sol:WBX --chain 1 --verifier sourcify --watch || ok=0
  forge verify-contract "$MIG" src/Migrator.sol:Migrator --chain 1 --verifier sourcify --watch || ok=0
  forge verify-contract "$VAULT" src/ReserveVault.sol:ReserveVault --chain 1 --verifier sourcify --watch || ok=0
  etherscan_verified 1 "$WBX" || ok=0
  etherscan_verified 1 "$MIG" || ok=0
  etherscan_verified 1 "$VAULT" || ok=0
  sourcify_verified 1 "$WBX" || ok=0
  sourcify_verified 1 "$MIG" || ok=0
  sourcify_verified 1 "$VAULT" || ok=0
  [ "$ok" = 1 ]
}

if [ "${VERIFY_ONLY:-}" = 1 ]; then
  # Positive test: a missing, unparsable or deployBlock-less file is not finalized.
  jq -e '(.deployBlock | type) == "string" and (.deployBlock | test("^[1-9][0-9]*$"))' "$J" >/dev/null 2>&1 \
    || fail "VERIFY_ONLY=1 needs a finalized $J"
  addresses
  ok=1
  forge verify-contract "$WBX" src/WBX.sol:WBX --chain 1 --verifier etherscan --watch --guess-constructor-args \
    --rpc-url mainnet || ok=0
  forge verify-contract "$MIG" src/Migrator.sol:Migrator --chain 1 --verifier etherscan --watch --guess-constructor-args \
    --rpc-url mainnet || ok=0
  forge verify-contract "$VAULT" src/ReserveVault.sol:ReserveVault --chain 1 --verifier etherscan --watch --guess-constructor-args \
    --rpc-url mainnet || ok=0
  verify_all || ok=0
  [ "$ok" = 1 ] || fail "verification incomplete for wbx=$WBX migrator=$MIG vault=$VAULT"
  echo "verified wbx=$WBX migrator=$MIG vault=$VAULT on Etherscan and Sourcify"
  exit 0
fi

# Capture forge's status: a verification error after a successful broadcast must not skip finalization.
# Extra args (--resume) go to the same signer command, so a resumed run signs exactly like the first.
forge_deploy() {
  FORGE_STATUS=0
  forge script script/Deploy.s.sol --rpc-url mainnet "${SIGNER[@]}" --sender "$DEPLOYER" \
    --broadcast --slow --verify --verifier etherscan "$@" || FORGE_STATUS=$?
}

# The Ledger shows only an opaque CREATE payload, so the operator confirms the inputs here. They must be
# committed: explorers verify, and anyone reproduces, the bytecode and root of a commit, not a dirty tree.
confirm_inputs() {
  local snap a k s th ow
  [ -z "$(git status --porcelain -- src script foundry.toml soldeer.lock ../snapshot)" ] \
    || fail "uncommitted deploy inputs (src, script, foundry.toml, soldeer.lock, ../snapshot): commit them first"
  snap=$(jq -er .snapshotBlock script/config/1.json) || fail "cannot read script/config/1.json"
  echo "commit $(git rev-parse HEAD), deployer $DEPLOYER"
  jq . script/config/1.json
  # The preflight already compared both Safes with the pinned owner lists; the on-chain owners and threshold shown
  # here are the last look before typing DEPLOY.
  for k in safe vaultSafe; do
    s=$(jq -er ".$k" script/config/1.json) || fail "cannot read $k from script/config/1.json"
    th=$(ETH_RPC_URL="$MAINNET_RPC_URL" cast call "$s" 'getThreshold()(uint256)') \
      || fail "cannot read the threshold of $k $s"
    ow=$(ETH_RPC_URL="$MAINNET_RPC_URL" cast call "$s" 'getOwners()(address[])') \
      || fail "cannot read the owners of $k $s"
    echo "$k $s on-chain threshold $th, owners $ow"
  done
  jq '{block, blockHash, root, treeTotal, treasury}' "../snapshot/out/$snap/meta.json" || fail "cannot read the snapshot meta"
  echo "initially blocked (meta.json excluded):"
  jq -er '.excluded[]' "../snapshot/out/$snap/meta.json" || fail "cannot read the excluded list of the snapshot meta"
  echo "out of the tree, not blocked (meta.json unredeemable):"
  jq -er '.unredeemable[]' "../snapshot/out/$snap/meta.json" || fail "cannot read the unredeemable list of the snapshot meta"
  read -r -p "type DEPLOY to sign with the $SIGNER_NAME: " a || a=""
  [ "$a" = DEPLOY ] || fail "aborted by the operator"
}

RESUME_HINT="finish it with RESUME=1, or re-verify with VERIFY_ONLY=1"
if [ "${RESUME:-}" = 1 ]; then
  # --resume does not re-simulate: what counts is the draft the recorded broadcast wrote, checked against $R here,
  # before the operator is taken to the Ledger.
  [ -f "$R" ] || fail "RESUME=1 needs a previous mainnet broadcast ($R)"
  [ ! -e "$J" ] || fail "$J already exists; never broadcast twice: re-verify with VERIFY_ONLY=1"
  D=$(draft_path_for_run 1 "$R") || fail "RESUME=1 refused: cannot name the draft of the broadcast in $R"
  draft_matches_run "$D" "$R" 1 || fail "RESUME=1 refused: $D does not match the recorded broadcast $R"
  confirm_inputs
  forge_deploy --resume
else
  [ ! -e "$R" ] || fail "a mainnet broadcast already exists ($R); never broadcast twice: $RESUME_HINT"
  [ ! -e "$J" ] || fail "$J already exists; never broadcast twice: $RESUME_HINT"
  confirm_inputs
  forge_deploy
fi

finalize_deployment 1 "$MAINNET_RPC_URL" || fail "finalize refused the broadcast; $J is not authoritative"
VERIFY_STATUS=0
verify_all || VERIFY_STATUS=1
[ "$FORGE_STATUS" = 0 ] \
  || fail "deployment finalized, forge reported an error (exit $FORGE_STATUS): inspect it and run VERIFY_ONLY=1"
[ "$VERIFY_STATUS" = 0 ] || fail "deployment finalized, verification incomplete: run VERIFY_ONLY=1"

echo "deployed vault=$VAULT wbx=$WBX migrator=$MIG (deployBlock $(jq -r .deployBlock "$J"))"
echo "Next: commit $J and broadcast/Deploy.s.sol/1/ as the audit trail (Phase 8)."
