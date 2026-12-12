#!/usr/bin/env bash
# DEP-03 rehearsal of the whole go-live on an anvil mainnet fork that this script starts itself:
# two real Safes 1.4.1 (RehearsalSafe: treasury and vault), the unchanged Deploy.s.sol (vault, WBX, Migrator),
# receipt finalization, the vault driven by its own Safe (VaultRehearsal), then a real legacy approve + claim by an
# impersonated holder. Claims open at deploy (WBX's MIGRATOR is the Migrator): the holder claims right after it,
# with no treasury Safe tx. The read-only CheckLive.check() runs on the fork as the signers' review after the deploy.
# Writes script/config/31337.json and deployments/31337.json (both committed: the Phase 7 dApp input).
# A run that stops before "rehearsal OK" (failure, Ctrl-C, SIGTERM) puts both files back as they were at its start.
# Touches no chain-1 file: anvil runs with --chain-id 31337 and it deletes only 31337-named drafts and dry-runs. It also
# refuses to start while a mainnet broadcast (broadcast/Deploy.s.sol/1/run-latest.json) has no deployments/1.json: that
# run and its draft are the only input finalize and RESUME=1 accept. The run-latest.json is untracked until deploy.sh's
# audit-trail commit and the draft is gitignored; neither can be regenerated. The draft alone does not count (see the
# RUNBOOK, Step 11, for the orphan draft).
#
# Env: MAINNET_RPC_URL / ARCHIVE_RPC_URL (archive RPC, empty = unset), FORK_BLOCK (number or "finalized";
# default = RECENT in test/Migrator.fork.t.sol), ANVIL_PORT (default 8545), SNAPSHOT_BLOCK (default 26438039),
# HOLD (non-empty: after the unchanged assertions, revert the claim and keep anvil serving until SIGTERM, for E2E).
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "rehearse: $*" >&2; exit 1; }
for t in forge cast anvil jq node; do command -v "$t" >/dev/null 2>&1 || fail "$t not found"; done

# Advisory: rehearse deletes only 31337 paths, so it could not damage a mainnet broadcast. The guard keeps the
# rehearsal from running on top of a half-finished mainnet deploy. The message gives no removal advice: see RUNBOOK Step 11.
MAINNET_RUN=broadcast/Deploy.s.sol/1/run-latest.json
if [ -e "$MAINNET_RUN" ] && [ ! -e deployments/1.json ]; then
  fail "unfinalized mainnet broadcast: $MAINNET_RUN exists but deployments/1.json does not. Treat it as a real broadcast: STOP and escalate (finalize with RESUME=1 only as RUNBOOK Step 11 says). Never delete the draft or broadcast/Deploy.s.sol/1/ (rehearse never deletes them)"
fi

RPC="${MAINNET_RPC_URL:-${ARCHIVE_RPC_URL:-https://mainnet.gateway.tenderly.co}}"
case "${FORK_BLOCK:-}" in
  "") BLOCK=$(sed -n 's/.*constant RECENT = \([0-9]*\);.*/\1/p' test/Migrator.fork.t.sol) ;;
  # URL via env, errors discarded: a keyed archive URL must not reach argv or the CI log.
  finalized) BLOCK=$(ETH_RPC_URL="$RPC" cast block finalized -f number 2>/dev/null) || fail "cannot read the finalized block" ;;
  *) BLOCK="$FORK_BLOCK" ;;
esac
case "$BLOCK" in "" | *[!0-9]*) fail "fork block '$BLOCK' is not a number" ;; esac
SNAP="${SNAPSHOT_BLOCK:-26438039}"
case "$SNAP" in "" | *[!0-9]*) fail "snapshot block '$SNAP' is not a number" ;; esac
META="../snapshot/out/$SNAP/meta.json"
[ -f "$META" ] || fail "$META not found"

PORT="${ANVIL_PORT:-8545}"
LOCAL="http://127.0.0.1:$PORT"
# Never talk to a node this script did not start.
if cast chain-id --rpc-url "$LOCAL" >/dev/null 2>&1; then fail "something already answers on $LOCAL"; fi

# Output silenced: anvil errors can echo the upstream RPC URL. anvil takes it only as --fork-url (no env), so it
# stays visible to local users through ps: run this on a single-user machine or CI runner.
# HYG-02: the two committed rehearsal files come back byte for byte unless the run reaches "rehearsal OK".
KEEP=(deployments/31337.json script/config/31337.json)
BAK=$(mktemp -d "${TMPDIR:-/tmp}/rehearse.XXXXXX")
for i in 0 1; do [ ! -e "${KEEP[i]}" ] || cp -p "${KEEP[i]}" "$BAK/$i"; done
OK=""
# Waits for anvil to exit so :8545 is free before the next target (the e2e HOLD run refuses a busy port).
cleanup() {
  # A second Ctrl-C/SIGTERM would run 'exit' and skip the rest (bash never re-runs the EXIT trap), so ignore
  # both during the restore and restore before the slow anvil shutdown.
  trap '' INT TERM
  set +e # an anvil that already died makes kill fail; errexit would then skip the restore
  local kept=0 # a failed restore keeps the backup: it may be the only copy of uncommitted local edits
  if [ -z "$OK" ]; then
    for i in 0 1; do
      if [ -e "$BAK/$i" ]; then cp -p "$BAK/$i" "${KEEP[i]}" || kept=1; else rm -f "${KEEP[i]}" || kept=1; fi
    done
  fi
  if [ "$kept" = 0 ]; then rm -rf "$BAK"; else echo "rehearse: restore failed, backup kept in $BAK" >&2; fi
  trap 'exit' INT TERM # restore done: a further Ctrl-C/SIGTERM may abandon the anvil wait (an anvil ignoring TERM)
  kill "$ANVIL_PID" 2>/dev/null; wait "$ANVIL_PID" 2>/dev/null
}
anvil --fork-url "$RPC" --fork-block-number "$BLOCK" --chain-id 31337 --port "$PORT" --quiet >/dev/null 2>&1 &
ANVIL_PID=$!
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
CHAIN=""
for _ in $(seq 1 120); do
  kill -0 "$ANVIL_PID" 2>/dev/null || fail "anvil exited during startup"
  if CHAIN=$(cast chain-id --rpc-url "$LOCAL" 2>/dev/null); then break; fi
  sleep 0.5
done
[ "$CHAIN" = 31337 ] || fail "anvil chain id is '$CHAIN', expected 31337"

# Keyless deployer (a hash prefix: nobody holds its key), impersonated on the fork. It can never send a mainnet
# tx, so its nonce stays 0, the WBX/Migrator addresses are the same on every run, and nobody can deploy
# anything at the addresses committed in deployments/31337.json on mainnet.
DEPLOYER=$(cast keccak "wibx.rehearsal.deployer" | cut -c1-42)
[ "$(cast nonce "$DEPLOYER" --rpc-url "$LOCAL")" = 0 ] || fail "deployer $DEPLOYER nonce is not 0 on the fork"
cast rpc anvil_setBalance "$DEPLOYER" 0x56BC75E2D63100000 --rpc-url "$LOCAL" >/dev/null
cast rpc anvil_impersonateAccount "$DEPLOYER" --rpc-url "$LOCAL" >/dev/null
SIGNER=(--unlocked --sender "$DEPLOYER")

# The Safes' salts and owners are public: anyone can create these exact Safes on mainnet, and then a fork past
# that block fails RehearsalSafe's CREATE2. Say so instead of a bare "Create2 call failed".
for K in safe vaultSafe; do
  if S=$(jq -er ".$K" script/config/31337.json 2>/dev/null); then
    [ "$(cast code "$S" --rpc-url "$LOCAL")" = 0x ] \
      || fail "the rehearsal $K $S already exists at block $BLOCK: change its SALT_NONCE in script/RehearsalSafe.s.sol"
  fi
done

# Safe owners = anvil dev accounts #1-#3 (public keys), threshold 2.
OWNER1=0x70997970C51812dc3A010C7d01b50e0d17dc79C8
OWNER2=0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC
OWNER3=0x90F79bf6EB2c4f870365E785982E1f101E93b906
# Vault Safe owners = anvil dev accounts #4-#6 (public keys), threshold 2: a set visibly different from the above.
VOWNER1=0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65
VOWNER1_KEY=0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a
VOWNER2=0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc
VOWNER2_KEY=0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba
VOWNER3=0x976EA74026E726554dB657fA54763abd0C3a0aa9

# Each run starts on a fresh fork: drop the previous rehearsal broadcasts (gitignored) so every
# run-latest.json read below comes from this run, and the committed finalized deployments/31337.json, which
# finalize_deployment refuses to overwrite (this run regenerates it; the CI drift check compares). The old 31337 draft
# and dry-run files go too, so the draft finalized below is this run's. Chain-1 files are never listed here.
rm -rf broadcast/RehearsalSafe.s.sol/31337 broadcast/Deploy.s.sol/31337 broadcast/VaultRehearsal.s.sol/31337
rm -f deployments/31337.json deployments/drafts/31337-*.json deployments/dry-run/31337.json

forge script script/RehearsalSafe.s.sol --sig "run(address[],address[],uint256)" "[$OWNER1,$OWNER2,$OWNER3]" \
  "[$VOWNER1,$VOWNER2,$VOWNER3]" "$SNAP" \
  --rpc-url "$LOCAL" "${SIGNER[@]}" --broadcast
forge script script/Deploy.s.sol --rpc-url "$LOCAL" "${SIGNER[@]}" --broadcast --slow

# shellcheck source=deploy-lib.sh
source script/deploy-lib.sh
finalize_deployment 31337 "$LOCAL"

DEP=deployments/31337.json
SAFE=$(jq -er .safe "$DEP")
VSAFE=$(jq -er .vaultSafe "$DEP")
VAULT=$(jq -er .reserveVault "$DEP")
BENEFICIARY=$(jq -er .beneficiary "$DEP")
WBX=$(jq -er .wbx "$DEP")
MIG=$(jq -er .migrator "$DEP")
OLD=$(jq -er .oldToken "$DEP")
forge script script/CheckLive.s.sol --tc CheckLive --sig "check()" --rpc-url "$LOCAL" \
  || fail "CheckLive failed"

# The vault, through its own Safe: withdraw, setBeneficiary, lock, a refused set after the lock, two-step ownership.
forge script script/VaultRehearsal.s.sol --sig "run(uint256,uint256)" "$VOWNER1_KEY" "$VOWNER2_KEY" \
  --rpc-url "$LOCAL" "${SIGNER[@]}" --broadcast --slow

# Big numbers: decimal strings compared exactly; arithmetic only in node BigInt.
bn() { node -e 'const [op,a,b]=[process.argv[1],BigInt(process.argv[2]),BigInt(process.argv[3])];console.log(String(op==="min"?(a<b?a:b):op==="add"?a+b:a-b))' "$@"; }
u256() { local to="$1" sig="$2"; shift 2; cast call "$to" "$sig" "$@" --rpc-url "$LOCAL" | cut -d' ' -f1; }
eq() { [ "$1" = "$2" ] || fail "$3: got $1, expected $2"; }
send() { [ "$(cast send "$@" --unlocked --rpc-url "$LOCAL" --json | jq -r .status)" = 0x1 ] || fail "tx failed: $2"; }

# Real claim by MB Cold 1 (snapshot leaf), min(cap, balance at the fork) like the fork test.
H=0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00
SHARD="../snapshot/out/$SNAP/proofs/8c.json"
CAP=$(jq -er --arg a "$H" '.[$a].cap' "$SHARD")
PROOF=$(jq -ec --arg a "$H" '.[$a].proof' "$SHARD" | tr -d '"')
BAL=$(u256 "$OLD" "balanceOf(address)(uint256)" "$H")
AMT=$(bn min "$CAP" "$BAL")
[ "$AMT" != 0 ] || fail "holder $H has nothing to claim at block $BLOCK"
cast rpc anvil_impersonateAccount "$H" --rpc-url "$LOCAL" >/dev/null
cast rpc anvil_setBalance "$H" 0xDE0B6B3A7640000 --rpc-url "$LOCAL" >/dev/null # ETH for gas only
[ -z "${HOLD:-}" ] || EVM_SNAPSHOT=$(cast rpc evm_snapshot --rpc-url "$LOCAL" | tr -d '"')
send "$OLD" "approve(address,uint256)" "$MIG" "$AMT" --from "$H"
send "$MIG" "claim(uint256,uint256,bytes32[])" "$CAP" "$AMT" "$PROOF" --from "$H"

eq "$(u256 "$WBX" "balanceOf(address)(uint256)" "$H")" "$AMT" "WBX balanceOf(holder)"
eq "$(u256 "$OLD" "balanceOf(address)(uint256)" "$H")" "$(bn sub "$BAL" "$AMT")" "legacy balanceOf(holder)"
eq "$(u256 "$MIG" "claimed(address)(uint256)" "$H")" "$AMT" "migrator.claimed(holder)"
RESERVE=1200000000000000000000000000 # RESERVE_SUPPLY: minted to the vault at deploy, outside the snapshot; keep in sync with WBX.RESERVE_SUPPLY
WITHDRAWN=1000000000000000000000 # VaultRehearsal.WITHDRAW (1,000 WBX)
ck() { cast to-check-sum-address "$1"; }
# Vault wiring, as the deploy created it (config and deployments JSON agree, the vault is the deployer's CREATE at the pinned nonce).
eq "$(cast compute-address "$DEPLOYER" --nonce "$(jq -er .deployerNonce script/config/31337.json)" | sed 's/.*: //')" "$(ck "$VAULT")" "vault address"
eq "$(ck "$(cast call "$VAULT" "TOKEN()(address)" --rpc-url "$LOCAL")")" "$(ck "$WBX")" "vault TOKEN"
# After VaultRehearsal: the vault Safe moved 1,000 WBX to the original beneficiary, re-pointed and locked the
# beneficiary, then handed the vault to anvil #9 (the late set after the lock was refused inside the script).
eq "$(ck "$(cast call "$VAULT" "beneficiary()(address)" --rpc-url "$LOCAL")")" "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955" "vault beneficiary after setBeneficiary"
eq "$(cast call "$VAULT" "beneficiaryLocked()(bool)" --rpc-url "$LOCAL")" true "vault beneficiaryLocked"
eq "$(ck "$(cast call "$VAULT" "owner()(address)" --rpc-url "$LOCAL")")" "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720" "vault owner after the two-step change"
eq "$(cast call "$VAULT" "pendingOwner()(address)" --rpc-url "$LOCAL")" 0x0000000000000000000000000000000000000000 "vault pendingOwner"
eq "$(u256 "$WBX" "balanceOf(address)(uint256)" "$VAULT")" "$(bn sub "$RESERVE" "$WITHDRAWN")" "WBX balanceOf(vault)"
eq "$(u256 "$WBX" "balanceOf(address)(uint256)" "$BENEFICIARY")" "$WITHDRAWN" "WBX balanceOf(beneficiary)"
# A withdraw moves no supply: the formula keeps the RESERVE constant.
eq "$(u256 "$WBX" "totalSupply()(uint256)")" "$(bn add "$(bn add "$(jq -er .treasury "$META")" "$RESERVE")" "$AMT")" "WBX totalSupply"
# SC1: the claim went through with no treasury Safe tx at all.
eq "$(u256 "$SAFE" "nonce()(uint256)")" 0 "treasury Safe nonce"

OK=1
echo "rehearsal OK fork=$BLOCK safe=$SAFE vaultSafe=$VSAFE vault=$VAULT wbx=$WBX migrator=$MIG claimed=$AMT"

# HOLD: hand the deployed-but-unclaimed fork to the E2E. SIGTERM → 'exit 143' trap → EXIT trap kills and reaps anvil.
if [ -n "${HOLD:-}" ]; then
  [ "$(cast rpc evm_revert "$EVM_SNAPSHOT" --rpc-url "$LOCAL")" = true ] || fail "evm_revert failed"
  eq "$(u256 "$MIG" "claimed(address)(uint256)" "$H")" 0 "migrator.claimed(holder) after revert"
  cast rpc anvil_stopImpersonatingAccount "$H" --rpc-url "$LOCAL" >/dev/null
  echo "rehearsal ready on $LOCAL"
  wait "$ANVIL_PID"
fi
