# Assinatura no Safe — WiBX 2.0

Este documento é o procedimento de cada signer do Safe que administra o WBX. Ele vale para toda transação do Safe: o grant do `MINTER_ROLE` no go-live (Passo 11 de `docs/launch/RUNBOOK.md`), os bloqueios, a parada de emergência e as transações de governança de `docs/launch/GOVERNANCE.md`. Vale também para o Safe do cofre (`$VSAFE`), que opera o `ReserveVault`: a seção "Catálogo do cofre" lista as operações dele, inclusive as do Passo 12a de `docs/launch/RUNBOOK.md`. A regra central é uma só: **você assina um hash que você mesmo calculou a partir da intenção, nunca um hash, calldata ou nonce copiado da UI do Safe{Wallet} ou do Safe Transaction Service.** Foi exatamente isso que falhou no incidente da Bybit (fevereiro de 2025): a UI mostrou uma transação e os signers assinaram outra.

O CI (`packages/snapshot/src/docs.test.ts`) prova que o modelo EIP-712 deste documento gera o hash do exemplo verificável, que o `data` e o `safeTxHash` do exemplo do cofre são recalculados a partir de `packages/contracts/deployments/31337.json`, que o endereço do MultiSendCallOnly citado aqui é o mesmo da ferramenta e que nenhum endereço, caminho ou link fere as regras dos documentos de launch.

## Princípios

- **Monte o `data` a partir da intenção.** Use `cast calldata "<assinatura>" <argumentos>` com os endereços de `packages/contracts/deployments/1.json` (e de `docs/launch/RUNBOOK.md`). Nunca use o botão de copiar da UI como fonte.
- **Compare os 32 bytes inteiros.** Um hash confere só quando todos os 64 dígitos hexadecimais são iguais. Comparar o começo e o fim não basta.
- **Uma transação por vez** durante o go-live. Uma fila com várias transações muda o nonce e confunde a conferência.
- **Recuse tudo o que não estiver no catálogo** (seção "Catálogo de operações"). Na dúvida, recuse e escale.
- **Rode as ferramentas na sua máquina**, a partir do seu clone do repo no commit do Passo 9 de `docs/launch/RUNBOOK.md` (a tag de launch mais os commits de dados: só nele existem `packages/contracts/deployments/1.json` e `packages/snapshot/out/$N/`, e `packages/contracts/script/config/1.json` deixa de ser o modelo), com `pnpm install --frozen-lockfile` e `pnpm --filter @wibx/contracts run deps` já rodados. Nunca use a saída de outra pessoa.
- **Confira que depois da tag só entraram dados:** `git diff --name-only "$(git describe --tags --abbrev=0)" HEAD` lista só caminhos que começam com `packages/snapshot/excluded.json`, `packages/snapshot/out/`, `packages/contracts/script/config/1.json`, `packages/contracts/deployments/1.json` ou `packages/contracts/broadcast/Deploy.s.sol/1/`. No `wibxcoin/Contracts`, onde o Wibx 2.0 fica em `wibx-v2/`, o `git diff --name-only` devolve caminhos a partir da raiz do repo: cada um desses vem com o prefixo `wibx-v2/` (por exemplo `wibx-v2/packages/snapshot/out/`), e qualquer caminho fora de `wibx-v2/` também é STOP. Qualquer outro caminho (código, scripts, documentos): STOP e escale.
- **`cast safe sign` e `cast safe propose` não são verificação.** Eles assinam o hash que o Safe Transaction Service devolve, que é justamente o valor que não se confia.
- **Toda assinatura é na Ledger.** Uma chave privada nunca é passada em flag, arquivo ou variável de ambiente. Seed nunca sai do dispositivo.

## Ferramenta SafeTxHash

`packages/contracts/script/SafeTxHash.s.sol` recalcula, offline, o hash EIP-712 de uma transação do Safe 1.4.1. Ele não lê RPC, arquivo nem variável de ambiente, e nunca assina nem envia nada.

**Comando:**

```sh
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$SAFE" "$TO" 0 "$DATA" 0 "$NONCE")
```

- Os argumentos, na ordem: `chainId`, Safe, `to`, `value`, `data`, `operation`, `nonce`.
- O primeiro argumento é o `chainId` e na mainnet é sempre `1`. Sem RPC, o `forge script` roda na chain 31337. Se você passar outro número, o hash sai diferente da UI e da Ledger, e a resposta certa é corrigir o argumento, nunca "confiar na UI".
- `value` é `0` e `operation` é `0` (CALL) em toda operação do catálogo. A única exceção é o batch da seção "Delegatecall".
- `safeTxGas`, `baseGas`, `gasPrice`, `gasToken` e `refundReceiver` são sempre zero por regra do projeto. A ferramenta já fixa esses campos em zero: uma transação da UI com qualquer um deles diferente de zero dá outro hash e deve ser recusada.

**Saída esperada:** depois de `== Logs ==`, quatro linhas completas:

```text
  Safe: <o endereço do Safe>
  Domain hash: 0x<64 dígitos>
  Message hash: 0x<64 dígitos>
  safeTxHash: 0x<64 dígitos>
```

**Recusas:** se a ferramenta terminar com erro e não imprimir `safeTxHash:`, **não assine**. Um `safeTxHash:` impresso não basta para `operation` 1: enquanto a exceção da seção "Delegatecall" estiver **pendente de confirmação**, recuse toda transação com `operation` 1, mesmo com o hash impresso. Os erros possíveis são:

- `OperationRefused` (operation diferente de 0 e de 1);
- `DelegateCallRefused` (delegatecall para qualquer alvo que não seja o MultiSendCallOnly v1.4.1 `0x9641d764fc13c8B624c04430C7356C1C7C8102e2`, inclusive o MultiSend `0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526`);
- `DelegateCallWithValue` (delegatecall com value);
- `MultiSendMalformed` (batch vazio ou fora da codificação canônica);
- `MultiSendInnerDelegateCall` (uma entrada do batch que não é CALL);
- `MultiSendCallsSafe` (uma entrada do batch que chama o próprio Safe: owners, threshold, módulos, guard).

## Exemplo verificável (pratique antes do go-live)

Todo signer reproduz este exemplo na própria máquina antes do Passo 0 do runbook. É uma concessão de `MINTER_ROLE` com endereços de prática fixos, calculada para o singleton do Safe 1.4.1 na mainnet, e o mesmo hash foi reproduzido de três formas independentes (`getTransactionHash` do singleton na mainnet, um pipeline com `cast` e o `hashTypedData` do viem).

| Campo | Valor |
|-------|-------|
| chainId | `1` |
| Safe (`verifyingContract`) | `0x41675C099F32341bf84BFc5382aF534df5C7461a` (o singleton do Safe 1.4.1) |
| to | `0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D` (endereço fixo do vetor de prática, sem relação com `packages/contracts/deployments/31337.json`) |
| value, operation, nonce | `0`, `0`, `0` |
| data | `grantRole(keccak256("MINTER_ROLE"), 0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c)` |

**Comando:**

```sh
cast calldata "grantRole(bytes32,address)" "$(cast keccak MINTER_ROLE)" 0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 0x41675C099F32341bf84BFc5382aF534df5C7461a 0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D 0 0x2f2ff15d9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c 0 0)
```

**Resultado esperado:**

- `cast calldata` imprime exatamente o `data` usado na segunda linha: `0x2f2ff15d9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c`.
- `Domain hash: 0xc4864056e21022913a49884ba9fb4035364d5c2ab8b40f0305583ae419c72f86`
- `Message hash: 0xabd735af9fd6654485f9c612923233c75fc81ffafa74240d0ca5e22664c82639`
- `safeTxHash: 0x33548db481355195175cf849ebfca1815d419441dacd487d95e46fc59e4c8e7a`

Qualquer diferença, em qualquer dígito: STOP. O seu clone, o seu toolchain ou o seu comando está diferente e precisa ser corrigido antes do go-live.

**Modelo EIP-712 (`safetx.json`).** É a mesma transação no formato JSON que `cast wallet sign --data --from-file` lê. O caminho privado (seção "Caminho privado") usa este modelo, trocando só `domain.verifyingContract` pelo `$SAFE` e os campos `to`, `data`, `operation` e `nonce` da transação real (`operation` é 0 em todo o catálogo). Os outros campos ficam exatamente como estão: `chainId` 1, `value` 0, e os campos de gás e reembolso em zero ou no endereço zero.

```json
{
  "types": {
    "EIP712Domain": [
      { "name": "chainId", "type": "uint256" },
      { "name": "verifyingContract", "type": "address" }
    ],
    "SafeTx": [
      { "name": "to", "type": "address" },
      { "name": "value", "type": "uint256" },
      { "name": "data", "type": "bytes" },
      { "name": "operation", "type": "uint8" },
      { "name": "safeTxGas", "type": "uint256" },
      { "name": "baseGas", "type": "uint256" },
      { "name": "gasPrice", "type": "uint256" },
      { "name": "gasToken", "type": "address" },
      { "name": "refundReceiver", "type": "address" },
      { "name": "nonce", "type": "uint256" }
    ]
  },
  "primaryType": "SafeTx",
  "domain": {
    "chainId": 1,
    "verifyingContract": "0x41675C099F32341bf84BFc5382aF534df5C7461a"
  },
  "message": {
    "to": "0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D",
    "value": 0,
    "data": "0x2f2ff15d9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c",
    "operation": 0,
    "safeTxGas": 0,
    "baseGas": 0,
    "gasPrice": 0,
    "gasToken": "0x0000000000000000000000000000000000000000",
    "refundReceiver": "0x0000000000000000000000000000000000000000",
    "nonce": 0
  }
}
```

**Prática opcional na Ledger:** salve o bloco acima como `safetx.json` e rode `cast wallet sign --data --from-file safetx.json --ledger`. Confira que o que a Ledger mostra é igual ao Domain hash e ao Message hash acima (ver seção "Ledger") e descarte a assinatura impressa. Ela não serve para nada: o domínio é o singleton do Safe 1.4.1, que não tem owners e nunca executa uma transação.

## Nonce

O nonce de uma transação é o `nonce()` on-chain do Safe mais o número de transações na fila que vão executar antes dela:

```sh
ETH_RPC_URL="$MEU_RPC" cast call "$SAFE" "nonce()(uint256)"
```

O valor é o primeiro número da linha: a partir de 10000 o cast 1.9.0 acrescenta a forma científica entre colchetes (por exemplo `12345 [1.234e4]`), e por isso toda captura em variável usa `| cut -d' ' -f1`. No go-live a fila fica vazia, então o nonce é o valor on-chain. Se a UI mostrar outro nonce, **STOP**: não assine, descubra qual transação está na fila e reconcilie com os outros signers antes de seguir. O nonce errado gera outro hash, e uma transação antiga na fila pode executar no lugar da que você revisou.

## Ledger

A Ledger mostra, conforme o modelo e o app, o Domain hash e o Message hash, o endereço do Safe no lugar do Domain hash, ou um único hash (o `safeTxHash`) quando a carteira cai para `eth_sign`. A regra vale para todos os casos: **todo valor que a Ledger mostrar tem de ser igual, nos 32 bytes, a um valor impresso pela ferramenta** (`Safe:`, `Domain hash:`, `Message hash:` ou `safeTxHash:`). Se a Ledger mostrar um valor que não está na saída da ferramenta, ou se você não conseguir ver o valor inteiro, recuse a assinatura.

## Catálogo de operações

Estas são as únicas transações que um signer assina. `$WBX`, `$MIG`, `$SAFE`, `$VAULT` e `$VSAFE` vêm de `packages/contracts/deployments/1.json` (seção "Variáveis" de `docs/launch/RUNBOOK.md`). A tabela abaixo é do Safe da tesouraria (`$SAFE`): nela o `to` é o WBX, `value` é 0 e `operation` é 0, exceto o batch de rotação de admin. As operações do cofre estão em "Catálogo do cofre", com o Safe `$VSAFE`, o `to` `$VAULT` e o nonce do `$VSAFE`.

| Operação | Quando | Como montar o `data` | Caminho |
|----------|--------|----------------------|---------|
| `grantRole(MINTER_ROLE, migrator)` | Go-live (Passo 11 do runbook) ou abertura de uma rodada | `cast calldata "grantRole(bytes32,address)" "$(cast keccak MINTER_ROLE)" "$MIG"` | UI do Safe{Wallet} permitida, com a conferência abaixo |
| `blockAccount(address)` | Bloquear um endereço novo | `cast calldata "blockAccount(address)" "$X"` | Só o caminho privado |
| `unblockAccount(address)` | Desbloquear um endereço | `cast calldata "unblockAccount(address)" "$X"` | Só o caminho privado |
| `blockAccount(migrator)` | Parada de emergência | `cast calldata "blockAccount(address)" "$MIG"` | Só o caminho privado |
| `unblockAccount(migrator)` | Retomar os claims | `cast calldata "unblockAccount(address)" "$MIG"` | Só o caminho privado |
| `revokeRole(MINTER_ROLE, migrator)` | Encerrar uma rodada | `cast calldata "revokeRole(bytes32,address)" "$(cast keccak MINTER_ROLE)" "$MIG"` | Só o caminho privado |
| `destroyBlackFunds(address)` | Só para um endereço já bloqueado (`cast call "$WBX" "isBlocked(address)(bool)" "$X"` imprime `true`), segundo a regra de headroom de `docs/launch/GOVERNANCE.md`. Nunca para o cofre: `destroyBlackFunds(vault)` é proibido (seção "Cofre de reserva" de `docs/launch/GOVERNANCE.md`) | `cast calldata "destroyBlackFunds(address)" "$X"` | Só o caminho privado |
| `transfer(address,uint256)` da tesouraria | Movimentação da tesouraria decidida pela governança. Depois dela o `CheckLive` não vale mais; as checagens passam a ser `hasRole`/`isBlocked` diretos (seção "Em caso de problema" do runbook) | `cast calldata "transfer(address,uint256)" "$PARA" "$VALOR_WEI"` | UI do Safe{Wallet} permitida, com a conferência abaixo |
| `beginDefaultAdminTransfer`, `cancelDefaultAdminTransfer` e o batch de rotação | Rotação de admin | Ver `docs/launch/GOVERNANCE.md` | UI do Safe{Wallet} permitida, com a conferência abaixo |

### Catálogo do cofre

O Safe do cofre (`$VSAFE`) assina só estas operações, sempre com `to` `$VAULT`, `value` 0, `operation` 0 e o nonce do `$VSAFE`. Exceção: `acceptOwnership()` é assinada pelo novo Safe (`$NEW_VSAFE`), com o nonce dele.

| Operação | Safe que assina | Quando | Como montar o `data` | Caminho |
|----------|-----------------|--------|----------------------|---------|
| `withdraw(amount)` | `$VSAFE` | O saque de teste do Passo 12a de `docs/launch/RUNBOOK.md` e os saques decididos pela governança. Paga sempre o beneficiary atual. Depois do primeiro saque o `CheckLive` não vale mais | `cast calldata "withdraw(uint256)" "$AMOUNT_WEI"` | UI do Safe{Wallet} permitida, com a conferência abaixo |
| `setBeneficiary(address)` | `$VSAFE` | Só antes da trava, entre os sub-passos 1 e 2 do Passo 12a. O saque de teste e a reconfirmação em dois provedores do Passo 12a se repetem para o novo destino, registrado como "Beneficiary final", antes de qualquer trava | `cast calldata "setBeneficiary(address)" "$NOVO_BENEFICIARY"` | UI do Safe{Wallet} permitida, com a conferência abaixo |
| `lockBeneficiary()` | `$VSAFE` | Uma única vez, numa tx própria, só no Passo 12a, depois do saque de teste e da releitura em dois provedores. Irreversível | `cast calldata "lockBeneficiary()"` | UI do Safe{Wallet} permitida, com a conferência abaixo |
| `transferOwnership(address)` | `$VSAFE` | Propor um novo dono do cofre, um Safe conferido conforme a subseção "Troca de dono do cofre" de `docs/launch/GOVERNANCE.md` | `cast calldata "transferOwnership(address)" "$NEW_VSAFE"` | UI do Safe{Wallet} permitida, com a conferência abaixo |
| `transferOwnership(address(0))` (cancelar) | `$VSAFE` | Cancelar a proposta antes do aceite | `cast calldata "transferOwnership(address)" 0x0000000000000000000000000000000000000000` | UI do Safe{Wallet} permitida, com a conferência abaixo |
| `acceptOwnership()` | `$NEW_VSAFE` | O novo Safe aceita a proposta, com o nonce dele | `cast calldata "acceptOwnership()"` | UI do Safe{Wallet} permitida, com a conferência abaixo |

O `safeTxHash` de cada uma sai da ferramenta, para o Safe e o nonce de quem assina:

```sh
DATA="$(cast calldata "withdraw(uint256)" "$AMOUNT_WEI")"
NONCE="$(ETH_RPC_URL="$MEU_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
```

Para o `acceptOwnership()` o Safe e o nonce são os do novo Safe:

```sh
DATA="$(cast calldata "acceptOwnership()")"
NONCE="$(ETH_RPC_URL="$MEU_RPC" cast call "$NEW_VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$NEW_VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
```

- O Safe e o `to` que a UI mostra têm de ser o `$VSAFE` (ou o `$NEW_VSAFE`, no aceite) e o `$VAULT`. Qualquer outro: recuse.
- `cast decode-calldata` não confere o seletor. Compare também os 4 primeiros bytes do `DATA` com `cast sig "<assinatura da linha>"`.
- Fora deste catálogo o Safe do cofre não assina nada: em especial `renounceOwnership()`, que sempre reverte, e qualquer chamada ao próprio Safe.
- Exemplos com valores calculados: seção "Exemplo do cofre (ensaio)".

**Conferência do que a UI mostra.** Para as transações que passam pela UI, copie o `data` que ela mostra para `UI_DATA` e compare com o `DATA` que você montou:

```sh
[ "$(printf '%s' "$UI_DATA" | tr 'A-F' 'a-f')" = "$DATA" ] && echo IGUAL
cast decode-calldata "grantRole(bytes32,address)" "$DATA"
```

- A primeira linha tem de imprimir `IGUAL`. Esse é o teste: o `data` da UI é, byte a byte, o que você montou a partir da intenção. Sem `IGUAL`, recuse.
- `cast decode-calldata` (offline) mostra os argumentos em forma legível; use a assinatura da linha do catálogo. Atenção: no cast 1.9.0 ele **não** confere o seletor e decodifica sem erro um `data` de outra função. Por isso ele serve só para ler, nunca como prova.
- Além do `data`, o `to`, o `value`, o `operation`, os campos de gás e o nonce da UI têm de ser os mesmos que você passou ao `SafeTxHash`, e o hash da UI tem de ser igual ao `safeTxHash:` impresso.

**Fora do catálogo:** qualquer outra transação, e em especial qualquer chamada ao próprio Safe (owners, threshold, módulos, guard, fallback handler, `changeDefaultAdminDelay` do WBX), é recusada. Uma mudança dessas exige uma decisão de governança nova e uma nova versão deste documento.

## Exemplo do cofre (ensaio)

Pratique antes do go-live com os endereços do ensaio (chainId `1`, nonce `0`). Os valores vêm de `packages/contracts/deployments/31337.json` e de `packages/contracts/script/VaultRehearsal.s.sol`, e o CI recalcula todos com o viem. Uma operação real do cofre na mainnet usa `$VSAFE`, `$VAULT` e o nonce real, nunca estes valores.

| Campo | Valor |
|-------|-------|
| chainId | `1` |
| Safe do cofre (`verifyingContract`) | `0xe10d54FB65988bD998a863663Fa7c24b06b0fA10` (`vaultSafe`) |
| to | `0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c` (`reserveVault`) |
| value, operation, nonce | `0`, `0`, `0` |

**Comando:**

```sh
cast calldata "withdraw(uint256)" 1000000000000000000000
cast calldata "setBeneficiary(address)" 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955
cast calldata "lockBeneficiary()"
cast calldata "transferOwnership(address)" 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720
cast calldata "transferOwnership(address)" 0x0000000000000000000000000000000000000000
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 0xe10d54FB65988bD998a863663Fa7c24b06b0fA10 0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c 0 "$DATA" 0 0)
```

A última linha roda uma vez por operação, com o `data` impresso pela linha de `cast calldata` correspondente em `DATA`.

**Resultado esperado:**

| Operação | `data` | `safeTxHash` |
|----------|--------|--------------|
| `withdraw(1000e18)` | `0x2e1a7d4d00000000000000000000000000000000000000000000003635c9adc5dea00000` | `0x2ccf3c8e86bd91c6d35113ad90ec072023851f25b905eb1635ca678803a8b424` |
| `setBeneficiary(0x14dC79964da2C08b23698B3D3cc7Ca32193d9955)` | `0x1c31f71000000000000000000000000014dc79964da2c08b23698b3d3cc7ca32193d9955` | `0x453b776e60386f53c1568e5221fb26235b40f584656165d45b21895d4f5e4e1a` |
| `lockBeneficiary()` | `0x65c85fd5` | `0xa607c961b15e1714a230434569172fc399bbb242355cd8a98e7db59258a62cd4` |
| `transferOwnership(0xa0Ee7A142d267C1f36714E4a8F75612F20a79720)` | `0xf2fde38b000000000000000000000000a0ee7a142d267c1f36714e4a8f75612f20a79720` | `0xdbe2f31c1fdaad3c689672baad2e448cdfaa4be3c4fb0556f6582533d2b4778b` |
| `transferOwnership(address(0))` (cancelar) | `0xf2fde38b0000000000000000000000000000000000000000000000000000000000000000` | `0xb2bc98477a7a76b96ba229e103798c1560cb7edf447c12d71d571c8137457f4f` |

`acceptOwnership()` (`0x79ba5097`) não tem linha: quem assina é o novo Safe, então o hash usa o `$NEW_VSAFE` e o nonce dele. Qualquer diferença, em qualquer dígito: STOP.

## Delegatecall

- **Recuse toda transação com `operation` diferente de 0**, com uma única exceção: o MultiSendCallOnly v1.4.1 `0x9641d764fc13c8B624c04430C7356C1C7C8102e2`, com `value` 0. Nesse caso a ferramenta decodifica o batch e imprime cada entrada (`call <índice> <to> <value>` e o `data` dela). Toda entrada tem de ser um CALL (a ferramenta recusa outra coisa com `MultiSendInnerDelegateCall`) e cada uma tem de bater com a intenção, na ordem.
- **Recuse sempre o MultiSend `0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526`** e qualquer outro alvo de delegatecall. O MultiSend permite um delegatecall dentro do batch, o que daria a um contrato externo o controle total do Safe.
- O Safe Protocol Kit e algumas UIs montam batches com o MultiSend por padrão (`onlyCalls: false`). Um batch montado assim é recusado e refeito contra o MultiSendCallOnly.
- Hoje o único batch previsto é a rotação de admin de `docs/launch/GOVERNANCE.md`.
- **Status: pendente de confirmação.** A regra em vigor é recusar `operation != 0`. A exceção acima ainda não foi confirmada pelos signers do Safe da tesouraria nem pelo operador do go-live. A ferramenta já aceita o batch, mas, **enquanto este parágrafo disser "pendente", recuse toda transação com `operation` 1**, mesmo quando a ferramenta imprimir `safeTxHash:`, e faça a rotação pela "Alternativa sem batch" de `docs/launch/GOVERNANCE.md`. Se a exceção for confirmada, um commit apaga estes avisos (aqui, em `docs/launch/GOVERNANCE.md` e no comentário de `_checkOperation`). Se for recusada, o mesmo commit remove o ramo de `operation` 1 de `packages/contracts/script/SafeTxHash.s.sol`, conforme o comentário de `_checkOperation`, e a ferramenta passa a recusar todo delegatecall com `OperationRefused`.

## Caminho privado (blockAccount e parada de emergência)

`blockAccount`, `unblockAccount`, `destroyBlackFunds` e a parada de emergência nunca são propostos no Safe{Wallet}: a fila do Safe Transaction Service fica visível antes da execução, e quem vai ser bloqueado pode mover os fundos antes. Esses casos são assinados fora da UI e enviados por um RPC privado, sem passar pelo mempool público.

1. **Cada signer** monta a transação a partir da intenção e calcula o hash:

   ```sh
   TO="$WBX"
   OP=0
   DATA="$(cast calldata "blockAccount(address)" "$X")"
   NONCE="$(ETH_RPC_URL="$MEU_RPC" cast call "$SAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$SAFE" "$TO" 0 "$DATA" "$OP" "$NONCE")
   export SAFE_TX_HASH=<o safeTxHash impresso, inteiro>
   ```

   `TO` e `OP` ficam em `$WBX` e `0` em toda operação do catálogo. Só o batch de rotação de `docs/launch/GOVERNANCE.md` usa `TO=0x9641d764fc13c8B624c04430C7356C1C7C8102e2` (MultiSendCallOnly) e `OP=1`, e só depois que a exceção da seção "Delegatecall" for confirmada. Os passos seguintes leem as mesmas variáveis, então nada é editado à mão. Os signers combinam por um canal privado o endereço `X` e o `safeTxHash`. Hashes diferentes entre signers: STOP.

2. **Cada signer** preenche o modelo `safetx.json` da seção "Exemplo verificável" (salvo como `safetx-modelo.json`) com os valores desta transação e assina na Ledger:

   ```sh
   jq --arg safe "$SAFE" --arg to "$TO" --arg data "$DATA" --argjson op "$OP" --argjson nonce "$NONCE" '.domain.verifyingContract = $safe | .message.to = $to | .message.data = $data | .message.operation = $op | .message.nonce = $nonce' safetx-modelo.json > safetx.json
   cast wallet sign --data --from-file safetx.json --ledger
   ```

   Todo valor que a Ledger mostrar tem de ser igual ao Domain hash, ao Message hash ou ao `safeTxHash` do passo 1 (seção "Ledger"). Fora do caminho de derivação padrão, acrescente `--mnemonic-derivation-path "<caminho>"`. O comando imprime a assinatura (65 bytes, terminando em `1b` ou `1c`). O signer manda o próprio endereço de owner e a assinatura para o executor pelo canal privado.

3. **O executor** confere cada assinatura e as ordena:

   ```sh
   cast wallet verify --address "$OWNER" --no-hash "$SAFE_TX_HASH" "$SIG"
   ETH_RPC_URL="$MEU_RPC" cast call "$SAFE" "getOwners()(address[])"
   printf '%s %s\n' "$OWNER_1" "$SIG_1" "$OWNER_2" "$SIG_2" | tr 'A-F' 'a-f' | LC_ALL=C sort
   SIGS="$(cast concat-hex <assinatura da 1ª linha> <assinatura da 2ª linha>)"
   ```

   - `cast wallet verify` imprime `Validation succeeded` para cada par owner/assinatura, e cada owner está na lista de `getOwners()`. Qualquer falha: STOP.
   - Use exatamente o número de assinaturas do threshold.
   - `SIGS` concatena as assinaturas **na ordem crescente do endereço do owner**, a ordem impressa pelo `sort` (a mesma de `packages/contracts/script/GrantMinter.s.sol`). Fora de ordem, o Safe recusa.

4. **Dry run** (o executor, com o próprio RPC):

   ```sh
   ETH_RPC_URL="$MEU_RPC" cast call "$SAFE" "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)(bool)" "$TO" 0 "$DATA" "$OP" 0 0 0 0x0000000000000000000000000000000000000000 0x0000000000000000000000000000000000000000 "$SIGS" --from "$EXECUTOR"
   ```

   Tem de imprimir `true`. Um revert (por exemplo `GS026`: assinatura fora de ordem, de quem não é owner ou sobre outro hash) ou `false`: STOP, não envie.

5. **Envio** pelo Flashbots Protect com privacidade total, assinado na Ledger do executor:

   ```sh
   cast send "$SAFE" "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)" "$TO" 0 "$DATA" "$OP" 0 0 0 0x0000000000000000000000000000000000000000 0x0000000000000000000000000000000000000000 "$SIGS" --rpc-url "https://rpc.flashbots.net?hint=hash" --ledger --from "$EXECUTOR"
   ```

   O `EXECUTOR` é qualquer endereço da Ledger com ETH para o gás; ele não precisa ser owner. Anote o hash da tx que o `cast send` imprime.

6. **Status** em `https://protect.flashbots.net/tx/<hash da tx>`: `PENDING` (o builder ainda está tentando), `INCLUDED` (na chain) ou `FAILED` (não entrou em 25 blocos). O Protect não inclui uma transação que reverte, então uma tx que reverteria nunca aparece na chain. Em `FAILED`, nada foi executado: refaça o dry run e reenvie com uma gorjeta maior, por exemplo `--priority-gas-price 2000000000` (2 gwei, em wei). Depois de `INCLUDED`, `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$X"` imprime `true`.

Use o `?hint=hash` sempre pela `--rpc-url`. Nunca use a flag `--flashbots` do cast: ela envia para o endpoint `/fast`, que compartilha os dados da transação com searchers. E nunca proponha estas transações no Safe{Wallet}, nem para "conferir".

## Parada de emergência

- **Parar:** `blockAccount(migrator)`, pelo caminho privado acima com `X="$MIG"`. Com o Migrator bloqueado, todo claim reverte de forma atômica: o `_update` de `packages/contracts/src/WBX.sol` recusa o mint porque o Migrator é o `_msgSender()`, e a queima no token antigo é desfeita junto (provado por `test_claim_migratorBlocked_reverts` em `packages/contracts/test/Migrator.t.sol`). Confira com `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"`, que imprime `true`.
- **Retomar:** `unblockAccount(migrator)`, pelo mesmo caminho. Depois, `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"` imprime `false` e `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$(cast keccak MINTER_ROLE)" "$MIG"` imprime `true`. O `CheckLive` não serve aqui: ele vale só no go-live (seção "Em caso de problema" de `docs/launch/RUNBOOK.md`).
- **Freio do cofre:** `blockAccount(vault)` assinado pelo Safe da tesouraria (`$SAFE`), pelo caminho privado acima com `X="$VAULT"`. Com o cofre bloqueado, todo `withdraw` reverte. Confira com `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$VAULT"`, que imprime `true`. Retome com `unblockAccount(vault)`, pelo mesmo caminho: o mesmo comando imprime `false`. Nunca `destroyBlackFunds(vault)` (seção "Cofre de reserva" de `docs/launch/GOVERNANCE.md`).
- **Encerrar a rodada:** `revokeRole(MINTER_ROLE, migrator)`, pelo mesmo caminho, trocando o `DATA` do passo 1 por `cast calldata "revokeRole(bytes32,address)" "$(cast keccak MINTER_ROLE)" "$MIG"`. Todo claim passa a reverter (provado por `test_claim_minterRevoked_reverts`). Uma nova rodada segue `docs/launch/GOVERNANCE.md`.

## Aceite dos signers

Cada signer preenche uma linha depois de reproduzir o exemplo verificável na própria máquina e de conferir a tela da Ledger com a prática opcional (ou numa assinatura real do go-live). Assinar aqui significa: li este procedimento, reproduzi o vetor e vou recusar toda transação que não passe nestas checagens.

| Signer (endereço do owner) | Vetor reproduzido (`safeTxHash` igual) | Tela da Ledger igual à ferramenta | Quando (UTC) |
|----------------------------|----------------------------------------|-----------------------------------|--------------|
| ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ |

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit: ____

Cada signer do Safe do cofre reproduz o vetor e a linha `withdraw` do "Exemplo do cofre (ensaio)" na própria máquina e confere a tela da Ledger.

| Signer do Safe do cofre (endereço do owner) | Vetor reproduzido | Exemplo do cofre reproduzido (withdraw) | Tela da Ledger igual à ferramenta | Quando (UTC) |
|---------------------------------------------|-------------------|------------------------------------------|-----------------------------------|--------------|
| ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ |

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit: ____
