# Shared helpers for script/rehearse.sh and script/deploy.sh. Source it; never execute it.
# bash 3.2-safe. No top-level side effects. Functions never rely on errexit: every check ends in an
# explicit `|| { ...; return 1; }`, so they also fail correctly inside `!`, `if` or `||`.
# Run from packages/contracts (both wrappers cd there first). The RPC URL reaches cast through ETH_RPC_URL,
# never argv: a keyed URL in argv is visible to every local user through ps.

# draft_path_for_run CHAIN_ID RUN
# Prints deployments/drafts/<chainId>-<n>.json, where n is the deployer nonce of the run's first CREATE. That is the
# name Deploy.s.sol gives the draft it writes for a broadcast, so every broadcast has its own draft.
draft_path_for_run() {
  local chain="$1" run="$2" n
  n=$(jq -er 'first(.transactions[] | select(.transactionType == "CREATE")) | .transaction.nonce' "$run" 2>/dev/null) \
    && n=$(printf '%d' "$n" 2>/dev/null) \
    || { echo "draft: cannot read the first CREATE nonce from $run" >&2; return 1; }
  echo "deployments/drafts/$chain-$n.json"
}

# draft_matches_run DRAFT RUN CHAIN_ID
# Ties a draft to the sequence recorded in run-latest.json: same chain, exactly three CREATE in the order
# ReserveVault, WBX, Migrator, at the draft's addresses, all sent by the draft's deployer at consecutive nonces.
draft_matches_run() {
  local draft="$1" run="$2" chain="$3" dep v w m n n0 n1 n2
  [ -f "$draft" ] || { echo "draft: $draft not found" >&2; return 1; }
  [ -f "$run" ] || { echo "draft: $run not found" >&2; return 1; }
  jq -e --arg c "$chain" '(.chain | tostring) == $c' "$run" >/dev/null \
    || { echo "draft: $run is for another chain than $chain" >&2; return 1; }
  jq -e '[.transactions[] | select(.transactionType == "CREATE")] | length == 3' "$run" >/dev/null \
    || { echo "draft: $run does not hold exactly 3 CREATE transactions" >&2; return 1; }
  jq -e '[.transactions[] | select(.transactionType == "CREATE") | .contractName] == ["ReserveVault", "WBX", "Migrator"]' "$run" >/dev/null \
    || { echo "draft: the CREATE order in $run is not ReserveVault, WBX, Migrator" >&2; return 1; }
  v=$(jq -er '.reserveVault | ascii_downcase' "$draft") && w=$(jq -er '.wbx | ascii_downcase' "$draft") \
    && m=$(jq -er '.migrator | ascii_downcase' "$draft") && dep=$(jq -er '.deployer | ascii_downcase' "$draft") \
    || { echo "draft: $draft lacks reserveVault/wbx/migrator/deployer" >&2; return 1; }
  jq -e --arg v "$v" --arg w "$w" --arg m "$m" \
    '[.transactions[] | select(.transactionType == "CREATE") | (.contractAddress | ascii_downcase)] == [$v, $w, $m]' "$run" >/dev/null \
    || { echo "draft: the CREATE addresses in $run differ from the reserveVault/wbx/migrator addresses in $draft" >&2; return 1; }
  jq -e --arg d "$dep" '[.transactions[] | select(.transactionType == "CREATE") | ((.transaction.from // "") | ascii_downcase)] | all(. == $d)' "$run" >/dev/null \
    || { echo "draft: a CREATE in $run was not sent by the deployer of $draft" >&2; return 1; }
  n=$(jq -r '[.transactions[] | select(.transactionType == "CREATE") | .transaction.nonce] | join(" ")' "$run") \
    && set -- $n && [ "$#" = 3 ] && n0=$(printf '%d' "$1" 2>/dev/null) && n1=$(printf '%d' "$2" 2>/dev/null) \
    && n2=$(printf '%d' "$3" 2>/dev/null) && [ "$((n0 + 1))" = "$n1" ] && [ "$((n1 + 1))" = "$n2" ] \
    || { echo "draft: the CREATE nonces in $run are not consecutive" >&2; return 1; }
}

# finalize_deployment CHAIN_ID RPC_URL [OUT] [RUN] [DRAFT]
# Writes the authoritative deployments/<chainId>.json (OUT, which must not exist yet) from the broadcast's draft.
# Deploy.s.sol writes the draft with deployBlock "0" while it broadcasts, and a simulation writes elsewhere, so OUT
# is never an edited simulation file. The draft is accepted only when it matches the sequence recorded in RUN and
# the chain's own receipts (re-read from the RPC, never trusted from the editable run-latest.json) prove that exact
# deployment by .deployer (ReserveVault, WBX, Migrator). deployBlock comes from the WBX receipt (never from the
# script's simulated block.number). The draft itself is never edited.
finalize_deployment() {
  local chain="$1" rpc="$2"
  local out="${3:-deployments/$chain.json}"
  local run="${4:-broadcast/Deploy.s.sol/$chain/run-latest.json}"
  local draft="${5:-}"
  local wbx mig dep vault vsafe old a h r blk tmp res

  # Structural checks first, no network.
  [ ! -e "$out" ] || { echo "finalize: $out already exists; it is never overwritten" >&2; return 1; }
  [ -f "$run" ] || { echo "finalize: $run not found" >&2; return 1; }
  [ -n "$draft" ] || draft=$(draft_path_for_run "$chain" "$run") || return 1
  [ -f "$draft" ] || { echo "finalize: $draft not found" >&2; return 1; }
  jq -e --arg c "$chain" '(.chainId | tostring) == $c' "$draft" >/dev/null \
    || { echo "finalize: $draft chainId is not $chain" >&2; return 1; }
  jq -e '.deployBlock == "0"' "$draft" >/dev/null \
    || { echo "finalize: $draft deployBlock is not \"0\" (stale or already finalized)" >&2; return 1; }
  jq -e --arg c "$chain" '(.chain | tostring) == $c and ((.pending // []) | length) == 0' "$run" >/dev/null \
    || { echo "finalize: $run is for another chain or has pending transactions" >&2; return 1; }
  wbx=$(jq -er '.wbx | ascii_downcase' "$draft") && mig=$(jq -er '.migrator | ascii_downcase' "$draft") \
    && dep=$(jq -er '.deployer | ascii_downcase' "$draft") && vault=$(jq -er '.reserveVault | ascii_downcase' "$draft") \
    && vsafe=$(jq -er '.vaultSafe | ascii_downcase' "$draft") \
    || { echo "finalize: $draft lacks wbx/migrator/deployer/reserveVault/vaultSafe" >&2; return 1; }
  draft_matches_run "$draft" "$run" "$chain" || { echo "finalize: $draft does not match the broadcast recorded in $run" >&2; return 1; }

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
  [ "$(ETH_RPC_URL="$rpc" cast call "$mig" 'MERKLE_ROOT()(bytes32)' 2>/dev/null)" = "$(jq -r .root "$draft")" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$wbx" 'defaultAdmin()(address)' 2>/dev/null | tr 'A-F' 'a-f')" \
      = "$(jq -r '.safe | ascii_downcase' "$draft")" ] \
    || { echo "finalize: the on-chain root or admin differs from $draft" >&2; return 1; }
  # oldToken is what the dApp sends approve to, so the draft's copy must be the Migrator's own OLD(). It must be a
  # well-formed address first: an empty draft value and a failed OLD() read would otherwise compare "" with "".
  # snapshotBlock and treeTotal are not compared: they are copied from the draft as is, and the root check above does
  # not bind them. treeTotal is recoverable from the WBX creation (Transfer(0 -> safe) of MIGRATION_SUPPLY - treeTotal in
  # the receipt, or the constructor args in $run); snapshotBlock only from the snapshot meta.json.
  old=$(jq -er '.oldToken | ascii_downcase' "$draft" 2>/dev/null) && [ "${#old}" = 42 ] \
    && case "$old" in 0x*[!0-9a-f]*) false ;; 0x*) ;; *) false ;; esac \
    || { echo "draft: the oldToken in $draft is missing or not a 0x address of 40 hex digits" >&2; return 1; }
  [ "$(ETH_RPC_URL="$rpc" cast call "$mig" 'OLD()(address)' 2>/dev/null | tr 'A-F' 'a-f')" = "$old" ] \
    || { echo "draft: the oldToken in $draft is not the Migrator's OLD() on chain" >&2; return 1; }
  # The vault, as the deploy's postflight saw it but re-read after mining: wired to this WBX, owned by the vault
  # Safe (not the treasury Safe), no pending owner, beneficiary as in the JSON and unlocked, the whole reserve
  # (WBX's own RESERVE_SUPPLY) still in it.
  [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'TOKEN()(address)' 2>/dev/null | tr 'A-F' 'a-f')" = "$wbx" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'owner()(address)' 2>/dev/null | tr 'A-F' 'a-f')" = "$vsafe" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'pendingOwner()(address)' 2>/dev/null)" = 0x0000000000000000000000000000000000000000 ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'beneficiary()(address)' 2>/dev/null | tr 'A-F' 'a-f')" \
      = "$(jq -r '.beneficiary | ascii_downcase' "$draft")" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$vault" 'beneficiaryLocked()(bool)' 2>/dev/null)" = false ] \
    && res=$(ETH_RPC_URL="$rpc" cast call "$wbx" 'RESERVE_SUPPLY()(uint256)' 2>/dev/null | awk '{print $1}') \
    && [ -n "$res" ] \
    && [ "$(ETH_RPC_URL="$rpc" cast call "$wbx" 'balanceOf(address)(uint256)' "$vault" 2>/dev/null | awk '{print $1}')" = "$res" ] \
    || { echo "finalize: the on-chain vault state differs from $draft" >&2; return 1; }
  blk=$(cast to-dec "$blk") || { echo "finalize: cannot read the WBX receipt block" >&2; return 1; }
  tmp=$(mktemp "$out.XXXXXX") || { echo "finalize: mktemp failed" >&2; return 1; }
  # chmod: mktemp makes the file 0600 and mv keeps it; a dev server or static host must read it.
  jq --arg b "$blk" '.deployBlock = $b' "$draft" > "$tmp" && chmod 644 "$tmp" && mv "$tmp" "$out" \
    || { rm -f "$tmp"; echo "finalize: cannot write $out" >&2; return 1; }
  echo "finalized chain=$chain wbx=$(jq -r .wbx "$out") migrator=$(jq -r .migrator "$out") deployBlock=$blk"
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
