# Shared helpers for script/rehearse.sh and script/deploy.sh. Source it; never execute it.
# bash 3.2-safe. No top-level side effects. Functions never rely on errexit: every check ends in an
# explicit `|| { ...; return 1; }`, so they also fail correctly inside `!`, `if` or `||`.
# Run from packages/contracts (both wrappers cd there first). The RPC URL reaches cast through ETH_RPC_URL,
# never argv: a keyed URL in argv is visible to every local user through ps.

# finalize_deployment CHAIN_ID RPC_URL [JSON] [RUN]
# Makes deployments/<chainId>.json authoritative. Deploy.s.sol writes deployBlock "0" during simulation;
# this accepts the file only when the chain's own receipts (re-read from the RPC, never trusted from the
# editable run-latest.json) prove that exact deployment by .deployer (ReserveVault, WBX, Migrator), then sets
# deployBlock from the WBX receipt (never from the script's simulated block.number).
finalize_deployment() {
  local chain="$1" rpc="$2"
  local json="${3:-deployments/$chain.json}"
  local run="${4:-broadcast/Deploy.s.sol/$chain/run-latest.json}"
  local wbx mig dep vault vsafe a h r blk tmp res

  # Structural checks first, no network.
  [ -f "$json" ] || { echo "finalize: $json not found" >&2; return 1; }
  [ -f "$run" ] || { echo "finalize: $run not found" >&2; return 1; }
  jq -e --arg c "$chain" '(.chainId | tostring) == $c' "$json" >/dev/null \
    || { echo "finalize: $json chainId is not $chain" >&2; return 1; }
  jq -e '.deployBlock == "0"' "$json" >/dev/null \
    || { echo "finalize: $json deployBlock is not \"0\" (stale or already finalized)" >&2; return 1; }
  jq -e --arg c "$chain" '(.chain | tostring) == $c and ((.pending // []) | length) == 0' "$run" >/dev/null \
    || { echo "finalize: $run is for another chain or has pending transactions" >&2; return 1; }
  wbx=$(jq -er '.wbx | ascii_downcase' "$json") && mig=$(jq -er '.migrator | ascii_downcase' "$json") \
    && dep=$(jq -er '.deployer | ascii_downcase' "$json") && vault=$(jq -er '.reserveVault | ascii_downcase' "$json") \
    && vsafe=$(jq -er '.vaultSafe | ascii_downcase' "$json") \
    || { echo "finalize: $json lacks wbx/migrator/deployer/reserveVault/vaultSafe" >&2; return 1; }
  jq -e --arg w "$wbx" --arg m "$mig" --arg v "$vault" '
    [.transactions[] | select(.transactionType == "CREATE")] as $c
    | ($c | length) == 3
      and ([$c[] | select(.contractName == "ReserveVault" and (.contractAddress | ascii_downcase) == $v)] | length) == 1
      and ([$c[] | select(.contractName == "WBX" and (.contractAddress | ascii_downcase) == $w)] | length) == 1
      and ([$c[] | select(.contractName == "Migrator" and (.contractAddress | ascii_downcase) == $m)] | length) == 1
  ' "$run" >/dev/null \
    || { echo "finalize: the CREATE transactions in $run do not match the reserveVault/wbx/migrator addresses in $json" >&2; return 1; }

  # Chain checks: the RPC's receipts, not the local file's.
  [ "$(ETH_RPC_URL="$rpc" cast chain-id 2>/dev/null)" = "$chain" ] \
    || { echo "finalize: the RPC chain id is not $chain" >&2; return 1; }
  for a in "$vault" "$wbx" "$mig"; do
    h=$(jq -er --arg a "$a" 'first(.transactions[] | select(.transactionType == "CREATE" and ((.contractAddress // "") | ascii_downcase) == $a)) | .hash' "$run") \
      && r=$(ETH_RPC_URL="$rpc" cast receipt "$h" --json 2>/dev/null) \
      && jq -e --arg a "$a" --arg d "$dep" \
        '.status == "0x1" and (.from | ascii_downcase) == $d and ((.contractAddress // "") | ascii_downcase) == $a' \
        <<<"$r" >/dev/null \
      || { echo "finalize: the chain has no successful CREATE of $a by $dep" >&2; return 1; }
    [ "$a" != "$wbx" ] || blk=$(jq -r .blockNumber <<<"$r")
  done
  [ "$(ETH_RPC_URL="$rpc" cast call "$mig" 'MERKLE_ROOT()(bytes32)' 2>/dev/null)" = "$(jq -r .root "$json")" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$wbx" 'defaultAdmin()(address)' 2>/dev/null | tr 'A-F' 'a-f')" \
      = "$(jq -r '.safe | ascii_downcase' "$json")" ] \
    || { echo "finalize: the on-chain root or admin differs from $json" >&2; return 1; }
  # The vault, as the deploy's postflight saw it but re-read after mining: wired to this WBX, owned by the vault
  # Safe (not the treasury Safe), no pending owner, beneficiary as in the JSON and unlocked, the whole reserve
  # (WBX's own RESERVE_SUPPLY) still in it.
  [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'TOKEN()(address)' 2>/dev/null | tr 'A-F' 'a-f')" = "$wbx" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'owner()(address)' 2>/dev/null | tr 'A-F' 'a-f')" = "$vsafe" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'pendingOwner()(address)' 2>/dev/null)" = 0x0000000000000000000000000000000000000000 ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'beneficiary()(address)' 2>/dev/null | tr 'A-F' 'a-f')" \
      = "$(jq -r '.beneficiary | ascii_downcase' "$json")" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'beneficiaryLocked()(bool)' 2>/dev/null)" = false ] \
    && res=$(ETH_RPC_URL="$rpc" cast call "$wbx" 'RESERVE_SUPPLY()(uint256)' 2>/dev/null | awk '{print $1}') \
    && [ -n "$res" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$wbx" 'balanceOf(address)(uint256)' "$vault" 2>/dev/null | awk '{print $1}')" = "$res" ] \
    || { echo "finalize: the on-chain vault state differs from $json" >&2; return 1; }
  blk=$(cast to-dec "$blk") || { echo "finalize: cannot read the WBX receipt block" >&2; return 1; }
  tmp=$(mktemp "$json.XXXXXX") || { echo "finalize: mktemp failed" >&2; return 1; }
  # chmod: mktemp makes the file 0600 and mv keeps it; a dev server or static host must read it.
  jq --arg b "$blk" '.deployBlock = $b' "$json" > "$tmp" && chmod 644 "$tmp" && mv "$tmp" "$json" \
    || { rm -f "$tmp"; echo "finalize: cannot write $json" >&2; return 1; }
  echo "finalized chain=$chain wbx=$(jq -r .wbx "$json") migrator=$(jq -r .migrator "$json") deployBlock=$blk"
}

# sourcify_verified CHAIN_ID ADDRESS: Sourcify v2 lookup, match must be exact_match or match.
sourcify_verified() {
  local chain="$1" addr="$2" body
  body=$(curl -fsS "https://sourcify.dev/server/v2/contract/$chain/$addr" 2>/dev/null) \
    && jq -e '.match == "exact_match" or .match == "match"' <<<"$body" >/dev/null \
    || { echo "Sourcify: $addr NOT verified" >&2; return 1; }
  echo "Sourcify: $addr verified"
}

# etherscan_verified CHAIN_ID ADDRESS: Etherscan V2 getsourcecode. An unverified address still answers
# status "1" with an empty SourceCode, so both are required. The key reaches curl as a config line on stdin
# (printf is a builtin), never argv, and is never echoed; curl's own errors are discarded because they can
# quote the request.
etherscan_verified() {
  local chain="$1" addr="$2" body
  body=$(printf 'data-urlencode = "apikey=%s"\n' "${ETHERSCAN_API_KEY:-}" | curl -fsS -K - --get https://api.etherscan.io/v2/api \
    --data-urlencode "chainid=$chain" --data-urlencode module=contract --data-urlencode action=getsourcecode \
    --data-urlencode "address=$addr" 2>/dev/null) \
    && jq -e '.status == "1" and ((.result[0].SourceCode // "") | length) > 0' <<<"$body" >/dev/null 2>&1 \
    || { echo "Etherscan: $addr NOT verified" >&2; return 1; }
  echo "Etherscan: $addr verified"
}
