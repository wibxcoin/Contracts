# Governança — WiBX 2.0

Este documento traz as regras que os signers do Safe aceitam antes do go-live: quem pode cunhar WBX, como uma segunda rodada de migração acontece sem passar do cap como o admin do token muda de Safe e como o cofre de reserva é operado. Toda transação daqui é assinada pelo procedimento de `docs/launch/SAFE-SIGNING.md`, com o hash calculado pelo próprio signer a partir da intenção.

Os papéis do WBX (`packages/contracts/src/WBX.sol`):

- `DEFAULT_ADMIN_ROLE`: o Safe. Concede e revoga os outros papéis. Só muda de mãos pela transferência em dois passos com atraso de 2 dias (`AccessControlDefaultAdminRules` do OpenZeppelin 5.7.0).
- `BLOCKLISTER_ROLE`: o Safe. `blockAccount` e `unblockAccount`.
- `DESTROYER_ROLE`: o Safe. `destroyBlackFunds`, só sobre endereços bloqueados.
- `MINTER_ROLE`: ninguém no deploy. O Safe concede ao Migrator no Passo 11 de `docs/launch/RUNBOOK.md`.
- O `ReserveVault` não usa nenhum papel do WBX: o dono dele é o Safe do cofre, outro Safe (seção "Cofre de reserva").

## Regra do MINTER_ROLE

- O `MINTER_ROLE` só é concedido a **um** Migrator (`packages/contracts/src/Migrator.sol`) cuja árvore soma, no máximo, as alocações ainda não resgatadas dos endereços dela.
- Nunca a uma EOA, nunca ao próprio Safe e nunca a dois Migrators ao mesmo tempo. Com dois Migrators ativos, o mesmo holder resgataria a mesma alocação duas vezes, uma em cada árvore. A rodada nova só recebe o papel depois que o `revokeRole` da anterior foi executado.
- O headroom que `destroyBlackFunds` reabre no cap (NatSpec de `destroyBlackFunds` em `packages/contracts/src/WBX.sol`) nunca é cunhado. A árvore de uma rodada 2 só contém sobras de alocação da rodada 1 e a invariante da seção "Rodada 2" mantém o headroom destruído fora dela. O maior caso desses é o cofre: `destroyBlackFunds(vault)` é proibido (seção "Cofre de reserva").
- Checagem de máquina depois do grant da rodada 1: o `CheckLive` `"check(bool)" true` do Passo 11 de `docs/launch/RUNBOOK.md`, fixado com `--fork-block-number` num bloco finalizado depois do grant, termina com `CheckLive OK minterGranted true`. Ela prova que, nesse bloco, o `MINTER_ROLE` está só com o Migrator de `packages/contracts/deployments/1.json`. Se os logs do provedor vierem incompletos, ela falha com `IncompleteRoleLogs` em vez de passar. Ela vale só no go-live: depois de qualquer movimentação da tesouraria ou qualquer transação do cofre, a mesma conferência é feita com `hasRole` diretos (seção "Em caso de problema" de `docs/launch/RUNBOOK.md`).
- Qualquer grant de `MINTER_ROLE` fora destas regras é recusado pelos signers (catálogo de `docs/launch/SAFE-SIGNING.md`).

## Cofre de reserva

- **O cofre:** `packages/contracts/src/ReserveVault.sol` (`Ownable2Step`, imutável, só WBX, sem `receive`, sem `fallback` e sem resgate) guarda os 1,2B (`RESERVE_SUPPLY`) cunhados no deploy. O supply máximo do WBX novo é 13,2B (`MAX_SUPPLY`) = `MIGRATION_SUPPLY` 12B (holders e tesouraria) + `RESERVE_SUPPLY` 1,2B (cofre).
- **Safe do cofre:** um Safe 1.4.1 próprio, 2-de-3 (3 owners, threshold 2), diferente do Safe da tesouraria. O preflight `_checkVaultSafe` de `packages/contracts/script/Deploy.s.sol` recusa o deploy se ele não for assim (`VaultSafeIsTreasurySafe`, `OwnerCountMismatch`, `VaultSafeSameOwners`), e o `CheckLive` confere de novo.
- **O que o dono pode e não pode:**
  - `withdraw(uint256 amount)` sempre paga ao `beneficiary` (`TOKEN.safeTransfer`) e reverte com `ZeroAmount` se `amount` for 0. Não há limite por transação: dois signers movem os 1,2B de uma vez. Só o destino é fixo. O `beneficiary` começa em `0xC1AB0c708aA638aD492D99383217C033f0eeaB95` (`BENEFICIARY` em `packages/contracts/script/Deploy.s.sol`).
  - `setBeneficiary(address)` só antes da trava (`BeneficiaryIsLocked` depois dela). Reverte com `InvalidBeneficiary` para o endereço zero, o próprio cofre ou o token, e com `BeneficiaryUnchanged` para o mesmo endereço.
  - `lockBeneficiary()` é de mão única: uma segunda chamada reverte com `AlreadyLocked`, e o evento `BeneficiaryLocked(address indexed beneficiary)` registra o destino travado.
  - `transferOwnership(address)`, `acceptOwnership()` e o cancelamento com `transferOwnership(address(0))` seguem o `Ownable2Step` (subseção "Troca de dono do cofre"). `renounceOwnership()` sempre reverte com `RenounceOwnershipDisabled`.
- **Modelo de confiança aceito:** o Safe da tesouraria, que tem o `BLOCKLISTER_ROLE`, pode chamar `blockAccount(vault)` como freio de emergência: todo `withdraw` reverte com `AccountBlocked` até o `unblockAccount(vault)`. O cofre não é isento da blocklist (decisão), e um `beneficiary` bloqueado também para os saques. Quem aceita este documento aceita que o Safe da tesouraria tem esse poder.
- **`destroyBlackFunds(vault)` é proibido por política:** ele exige o `DESTROYER_ROLE` (Safe da tesouraria) e um cofre bloqueado, e queimaria os 1,2B. O cap vale sobre o supply corrente, então a queima reabriria 1,2B de headroom que um minter poderia cunhar de novo. Nada on-chain impede isso: quem impede são os signers, que recusam a transação (ela fica fora do catálogo de `docs/launch/SAFE-SIGNING.md`).
- **A trava (`lockBeneficiary`):** só é executada depois do gate do Passo 12a de `docs/launch/RUNBOOK.md`, em transação própria, nunca no deploy. Consequências: um `beneficiary` errado ou sem chave deixa a reserva presa; um `beneficiary` bloqueado depois da trava congela a reserva até ser desbloqueado; `transferOwnership` continua valendo depois da trava (muda quem decide quando, não para onde vai).
- **Owners entre os dois Safes:** o recomendado é nenhum owner em comum. O preflight recusa só um conjunto idêntico (`VaultSafeSameOwners`). Com threshold 2, dois owners em comum assinam nos dois Safes. Qualquer sobreposição parcial é registrada (quem e por quê) no Passo 0 de `docs/launch/RUNBOOK.md`, antes do deploy.

### Troca de dono do cofre

**(0) Conferir o Safe novo.** O Safe novo do cofre (`$NEW_VSAFE`) já tem de estar deployado na mainnet e passa pelas mesmas conferências do item (0) de "Rotação de admin", com `$NEW_VSAFE` no lugar de `$NEW_SAFE`, e pela política de owners acima.

**(1) Iniciar.** O Safe do cofre (`$VSAFE`) assina `transferOwnership(address)` para `$NEW_VSAFE` no cofre (`$VAULT`), com o hash do procedimento de `docs/launch/SAFE-SIGNING.md`:

```sh
DATA="$(cast calldata "transferOwnership(address)" "$NEW_VSAFE")"
ETH_RPC_URL="$MEU_RPC" cast call "$VAULT" "pendingOwner()(address)"
```

Depois da execução, `pendingOwner()` imprime `$NEW_VSAFE`. Antes do aceite, o Safe do cofre desiste assinando `transferOwnership(address(0))` (`cast calldata "transferOwnership(address)" 0x0000000000000000000000000000000000000000`).

**(2) Aceitar.** O Safe novo assina `acceptOwnership()` com o endereço e o nonce dele:

```sh
DATA="$(cast calldata "acceptOwnership()")"
ETH_RPC_URL="$MEU_RPC" cast call "$VAULT" "owner()(address)"
ETH_RPC_URL="$MEU_RPC" cast call "$VAULT" "pendingOwner()(address)"
```

Depois da execução, `owner()` imprime `$NEW_VSAFE` e `pendingOwner()` imprime o endereço zero. Daí em diante o `CheckLive` não vale mais sem mudança, porque ele compara com o `vaultSafe` de `packages/contracts/script/config/1.json`. As variáveis `$VAULT`, `$VSAFE` e `$NEW_VSAFE` vêm da seção "Variáveis" de `docs/launch/RUNBOOK.md`.

## Rodada 2

Uma segunda rodada existe para quem não migrou na primeira. O `Migrator` é reutilizável (`constructor(WBXToken token, bytes32 root)`, com o token antigo fixo em `OLD`), então a rodada 2 é um Migrator novo com uma árvore nova. O protocolo:

1. **Encerrar a v1.** O Safe envia `revokeRole(MINTER_ROLE, v1)` pelo caminho privado de `docs/launch/SAFE-SIGNING.md`. `R` é o bloco em que essa tx entrou. A partir de R todo claim na v1 reverte.

   ```sh
   cast calldata "revokeRole(bytes32,address)" "$(cast keccak MINTER_ROLE)" "$MIG"
   ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$(cast keccak MINTER_ROLE)" "$MIG"
   ```

   Depois da execução a segunda linha imprime `false`.

2. **Alocações restantes.** Para cada folha `(endereço, cap)` da árvore da rodada 1 (`packages/snapshot/out/$N/`), leia o resgatado na v1 em R e calcule `alloc' = cap − claimed`:

   ```sh
   ETH_RPC_URL="$MEU_RPC" cast call "$MIG" "claimed(address)(uint256)" "$A" --block "$R"
   ```

   Tire da lista os `alloc'` iguais a zero e os endereços bloqueados em R (`cast call "$WBX" "isBlocked(address)(bool)" "$A" --block "$R"` imprime `true`). A sobra de um endereço bloqueado fica reservada, sem mint.

3. **Invariante.** Com `Σdestroyed(≤R)` = a soma dos eventos `BlackFundsDestroyed` até R e `Σdropped` = a soma das sobras dos endereços bloqueados retirados no item 2:

   `Σalloc' + Σdropped + Σdestroyed(≤R) == MAX_SUPPLY − totalSupply(R)`

   ```sh
   ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "totalSupply()(uint256)" --block "$R"
   ETH_RPC_URL="$MEU_RPC" cast logs --address "$WBX" --from-block "$(jq -er .deployBlock packages/contracts/deployments/1.json)" --to-block "$R" "BlackFundsDestroyed(address indexed account, uint256 amount)"
   ```

   A igualdade vale porque nada além do Migrator cunha. Se ela não fechar, houve um mint fora das regras: STOP e investigue antes de qualquer outro passo. Como `Σdropped` e `Σdestroyed` ficam de fora da árvore, a rodada 2 nunca cunha mais que as sobras da rodada 1 e o `totalSupply` nunca passa de `MAX_SUPPLY` (13,2B).

4. **Árvore, deploy e grant, com o mesmo regime da rodada 1.** A árvore da rodada 2 é gerada por uma execução própria da ferramenta e revisada como o snapshot (dois provedores de empresas diferentes, como nos Passos 2 a 5 do runbook). Depois vêm o deploy de `Migrator(wbx, root2)`, a verificação nos exploradores, a revisão da root por cada signer e o grant (Passos 8 a 11 do runbook), sempre com o `revokeRole` da v1 já executado.

- Alocações de contratos (pools e outros contratos sem chave) continuam reservadas até uma pesquisa própria sobre como cada um pode resgatar.
- O repo ainda não tem o comando que gera a árvore da rodada 2 a partir de `claimed` em R, e o `CheckLive` lê só o Migrator e a root de `packages/contracts/deployments/1.json`. Os dois são planejados e revisados quando a rodada 2 for decidida, antes do item 4. Até lá, a checagem depois do grant é manual: `hasRole(MINTER_ROLE, v1)` imprime `false` e `hasRole(MINTER_ROLE, v2)` imprime `true`.

## Rotação de admin

A rotação move o `DEFAULT_ADMIN_ROLE` do Safe atual (`$SAFE`, o antigo) para um Safe novo (`$NEW_SAFE`) e leva junto o `BLOCKLISTER_ROLE` e o `DESTROYER_ROLE`. A transferência do OpenZeppelin move só o admin: o Safe antigo continua com os outros papéis até que alguém os revogue. Por isso o Safe novo concede os papéis a si mesmo e os revoga do antigo no mesmo batch em que aceita o admin.

**(0) Conferir o Safe novo antes de qualquer transação.** Ele já tem de estar deployado na mainnet (lição do caso Wintermute: um endereço de Safe ainda sem contrato na chain pode acabar com outro dono).

```sh
ETH_RPC_URL="$MEU_RPC" cast codehash "$NEW_SAFE"
ETH_RPC_URL="$MEU_RPC" cast storage "$NEW_SAFE" 0
ETH_RPC_URL="$MEU_RPC" cast call "$NEW_SAFE" "getModulesPaginated(address,uint256)(address[],address)" 0x0000000000000000000000000000000000000001 10
ETH_RPC_URL="$MEU_RPC" cast storage "$NEW_SAFE" 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8
ETH_RPC_URL="$MEU_RPC" cast call "$NEW_SAFE" "getOwners()(address[])"
ETH_RPC_URL="$MEU_RPC" cast call "$NEW_SAFE" "getThreshold()(uint256)"
```

- `cast codehash` imprime `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c` (proxy canônico do Safe 1.4.1, `SAFE_PROXY_CODEHASH` em `packages/contracts/script/Deploy.s.sol`).
- O slot 0 contém o singleton do Safe 1.4.1, `0x41675C099F32341bf84BFc5382aF534df5C7461a`, ou o SafeL2 1.4.1, `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762`, completado com zeros à esquerda até 32 bytes.
- `getModulesPaginated` imprime uma lista vazia `[]`: nenhum módulo.
- O slot do guard imprime 32 bytes zero: nenhum guard.
- `getOwners()` lista exatamente os owners aceitos para o Safe novo, e `getThreshold()` imprime um número ≥ 2.
- Qualquer diferença: STOP. Um módulo ou um guard deixaria uma única chave agir como o Safe, que vai ser o admin.

Ensaie a rotação inteira (as transações dos itens 1 e 3, com o atraso) num fork local da mainnet antes da execução real. O repo ainda não tem script para esse ensaio: ele é escrito e revisado quando a rotação for decidida.

**(1) Iniciar.** O Safe antigo chama `beginDefaultAdminTransfer(newSafe)` no WBX (`operation` 0), pelo procedimento de `docs/launch/SAFE-SIGNING.md`:

```sh
DATA="$(cast calldata "beginDefaultAdminTransfer(address)" "$NEW_SAFE")"
ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "pendingDefaultAdmin()(address,uint48)"
ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "defaultAdminDelay()(uint48)"
```

Depois da execução, `pendingDefaultAdmin()` imprime `$NEW_SAFE` e o `schedule` (timestamp Unix), e `defaultAdminDelay()` imprime `172800 [1.728e5]` (2 dias em segundos; o cast 1.9.0 anota todo inteiro ≥ 10000 com a forma científica entre colchetes, e o valor é o primeiro número da linha).

**(2) Esperar.** O aceite só passa quando o `schedule` já ficou estritamente no passado (`schedule < block.timestamp`). Confira com `ETH_RPC_URL="$MEU_RPC" cast block latest -f timestamp`, que tem de imprimir um número maior que o `schedule`. Durante a espera, o Safe antigo pode desistir com `cancelDefaultAdminTransfer()` (`cast calldata "cancelDefaultAdminTransfer()"`), por exemplo se aparecer qualquer dúvida sobre o Safe novo.

**(3) Aceitar e mover os papéis num só batch.** Este caminho depende da exceção de delegatecall de `docs/launch/SAFE-SIGNING.md`, que ainda está **pendente de confirmação** pelos signers do Safe da tesouraria e pelo operador do go-live (o status vigente está na seção "Delegatecall" desse documento). Enquanto ela estiver pendente, não execute este batch: use a "Alternativa sem batch" abaixo. O Safe novo executa um batch MultiSendCallOnly v1.4.1 (`0x9641d764fc13c8B624c04430C7356C1C7C8102e2`) com cinco CALLs ao WBX, nesta ordem:

1. `acceptDefaultAdminTransfer()`;
2. `grantRole(BLOCKLISTER_ROLE, newSafe)`;
3. `grantRole(DESTROYER_ROLE, newSafe)`;
4. `revokeRole(BLOCKLISTER_ROLE, oldSafe)`;
5. `revokeRole(DESTROYER_ROLE, oldSafe)`.

Cada signer do Safe novo monta o batch sozinho (cada entrada é o cabeçalho empacotado de 85 bytes, `operation` 0, `to`, `value` 0 e o tamanho do `data`, seguido do `data` montado com `cast calldata`):

```sh
BL="$(cast keccak BLOCKLISTER_ROLE)"
DE="$(cast keccak DESTROYER_ROLE)"
C0="$(cast calldata "acceptDefaultAdminTransfer()")"
C1="$(cast calldata "grantRole(bytes32,address)" "$BL" "$NEW_SAFE")"
C2="$(cast calldata "grantRole(bytes32,address)" "$DE" "$NEW_SAFE")"
C3="$(cast calldata "revokeRole(bytes32,address)" "$BL" "$SAFE")"
C4="$(cast calldata "revokeRole(bytes32,address)" "$DE" "$SAFE")"
E0="$(cast abi-encode --packed "f(uint8,address,uint256,uint256,bytes)" 0 "$WBX" 0 "$(( (${#C0} - 2) / 2 ))" "$C0")"
E1="$(cast abi-encode --packed "f(uint8,address,uint256,uint256,bytes)" 0 "$WBX" 0 "$(( (${#C1} - 2) / 2 ))" "$C1")"
E2="$(cast abi-encode --packed "f(uint8,address,uint256,uint256,bytes)" 0 "$WBX" 0 "$(( (${#C2} - 2) / 2 ))" "$C2")"
E3="$(cast abi-encode --packed "f(uint8,address,uint256,uint256,bytes)" 0 "$WBX" 0 "$(( (${#C3} - 2) / 2 ))" "$C3")"
E4="$(cast abi-encode --packed "f(uint8,address,uint256,uint256,bytes)" 0 "$WBX" 0 "$(( (${#C4} - 2) / 2 ))" "$C4")"
DATA="$(cast calldata "multiSend(bytes)" "$(cast concat-hex "$E0" "$E1" "$E2" "$E3" "$E4")")"
NONCE="$(ETH_RPC_URL="$MEU_RPC" cast call "$NEW_SAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$NEW_SAFE" 0x9641d764fc13c8B624c04430C7356C1C7C8102e2 0 "$DATA" 1 "$NONCE")
```

- Este é o único caso com `operation` 1: a exceção de delegatecall de `docs/launch/SAFE-SIGNING.md`. A ferramenta imprime exatamente cinco linhas `call 0` a `call 4`, todas com o `$WBX` e value `0`, e depois de cada uma o `data` da entrada, igual a `C0` … `C4` na ordem. Qualquer outra coisa (um erro, quatro ou seis entradas, outro `to`, outro `data`): recuse.
- O delegatecall para o MultiSendCallOnly mantém o Safe novo como `msg.sender` de cada CALL. É por isso que `acceptDefaultAdminTransfer()` passa: ele exige `_msgSender() == pendingDefaultAdmin`.
- O hash que a UI e a Ledger mostram tem de ser igual ao `safeTxHash:` impresso. Se a UI montar o batch contra outro alvo (por exemplo o MultiSend) ou com outro `data`, recuse e use o caminho privado de `docs/launch/SAFE-SIGNING.md` com `TO=0x9641d764fc13c8B624c04430C7356C1C7C8102e2`, `OP=1` e o `DATA` do batch acima no lugar das três linhas do passo 1 dele. Os passos seguintes leem essas variáveis.

Depois da execução, confira:

```sh
ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "defaultAdmin()(address)"
ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$BL" "$NEW_SAFE"
ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$DE" "$NEW_SAFE"
ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$BL" "$SAFE"
ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$DE" "$SAFE"
```

As saídas são `$NEW_SAFE`, `true`, `true`, `false` e `false`. Daí em diante o `CheckLive` não vale mais sem mudança, porque ele compara com o Safe de `packages/contracts/script/config/1.json`.

**(4) Tesouraria.** A tesouraria é uma transação separada do Safe antigo, `transfer(address,uint256)` para o Safe novo, pelo catálogo de `docs/launch/SAFE-SIGNING.md`.

**Proibido, sempre:**

- `grantRole` ou `revokeRole` sobre `DEFAULT_ADMIN_ROLE`. O WBX recusa os dois com `AccessControlEnforcedDefaultAdminRules`, e a única forma de mudar o admin é `beginDefaultAdminTransfer`/`acceptDefaultAdminTransfer`.
- Renunciar ao admin ou transferi-lo para o endereço zero (`beginDefaultAdminTransfer` para `0x0000000000000000000000000000000000000000` seguido de `renounceRole`). Sem admin, ninguém concede nem revoga papéis, e uma parada de emergência deixa de ser possível.
- `changeDefaultAdminDelay`, e iniciar uma transferência para um endereço que não passou na conferência do item (0).

### Alternativa sem batch

Enquanto a exceção de delegatecall estiver pendente de confirmação, ou se ela for recusada, a rotação usa só CALLs (`operation` 0) e nenhum batch:

1. O Safe antigo concede os papéis ao Safe novo e inicia a transferência, em três transações separadas: `grantRole(BLOCKLISTER_ROLE, newSafe)`, `grantRole(DESTROYER_ROLE, newSafe)` e `beginDefaultAdminTransfer(newSafe)`.
2. Depois do atraso (item 2 acima), o Safe novo chama `acceptDefaultAdminTransfer()`.
3. Em seguida, o Safe novo chama `revokeRole(BLOCKLISTER_ROLE, oldSafe)` e `revokeRole(DESTROYER_ROLE, oldSafe)`.

Cada transação segue `docs/launch/SAFE-SIGNING.md` e as conferências deste documento (item 0 antes, o mesmo bloco de `cast call` depois). O custo: entre o item 1 e o item 3, os dois Safes têm `BLOCKLISTER_ROLE` e `DESTROYER_ROLE`, e a rotação deixa de ser "na mesma batch", como pede a NatSpec do `packages/contracts/src/WBX.sol` (os papéis de blocklist e de destruição saem do Safe antigo na mesma batch em que o novo aceita o admin). A escolha entre os dois caminhos ainda está em aberto e precisa ser fechada antes da primeira rotação de admin.

## Aceite dos signers

Cada signer do Safe lê este documento e preenche uma linha. Assinar aqui significa aceitar a regra do `MINTER_ROLE`, o protocolo da rodada 2, a rotação de admin e a seção "Cofre de reserva" (incluindo o freio de emergência `blockAccount(vault)` e a proibição de `destroyBlackFunds(vault)`) como escritos. É o Safe da tesouraria que tem esse poder sobre o cofre, então quem assina aqui aceita o modelo de confiança dessa seção. Esta tabela também é a lista de owners que o Passo 0 e o Passo 6 de `docs/launch/RUNBOOK.md` conferem contra o Safe.

Safe: ____  Threshold: ____

| Signer (endereço do owner) | Li e aceito | Quando (UTC) |
|----------------------------|-------------|--------------|
| ____ | ____ | ____ |
| ____ | ____ | ____ |
| ____ | ____ | ____ |

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit: ____

Os três signers do Safe do cofre fazem o mesmo para o cofre: cada um lê este documento e aceita a seção "Cofre de reserva". Esta tabela é a lista de owners que o Passo 0 de `docs/launch/RUNBOOK.md` confere contra `getOwners()` de `$VSAFE`.

Safe do cofre: ____  Threshold: ____

| Signer (endereço do owner) | Li e aceito | Quando (UTC) |
|----------------------------|-------------|--------------|
| ____ | ____ | ____ |
| ____ | ____ | ____ |
| ____ | ____ | ____ |

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit: ____
