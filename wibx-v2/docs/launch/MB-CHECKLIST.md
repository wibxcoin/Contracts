# Checklist com o Mercado Bitcoin e o BCH handler — WiBX 2.0

Este documento é a lista do que a WiBX e o Mercado Bitcoin (MB) precisam confirmar **por escrito** antes e durante o go-live de `docs/launch/RUNBOOK.md`. O MB custodia o Cold 1, a maior folha do snapshot (cerca de 43,6% do supply do token antigo em N), e é a fonte da atribuição das carteiras excluídas. Os itens 8 e 9 provam que a WiBX controla a chave do BCH handler do token antigo e se compromete a não usá-la depois de N.

O CI (`packages/snapshot/src/docs.test.ts`) garante que cada item tem os três campos e a linha de sign-off, que a numeração não pula, que todo endereço citado está em EIP-55, que os endereços do hacker, do sink, do Cold 1, do BCH handler e do token antigo, lidos das constantes do código, aparecem aqui, e que todo caminho citado existe no repo. O CI não prova que um outro endereço citado é o certo: confira cada um caractere por caractere.

## Como usar

- Cada item é confirmado por escrito pelos dois lados: um responsável do MB e um da WiBX assinam a linha **Sign-off** e anexam a evidência (e-mail, documento assinado, tx, saída de comando).
- **Prazos:** os itens 1 a 4 têm sign-off antes de terminar o Passo 0 do runbook. O item 3 é reconfirmado no Passo 1, quando N é combinado, e o item 1 no Passo 3, com o rastro em N. Os itens 8 e 9 citam N, então têm sign-off depois do Passo 1 e antes de terminar o Passo 3. Os itens 5, 6 e 7 têm sign-off antes do Passo 14.
- A cópia preenchida, com nomes e contatos, fica **fora do repo**. Nenhum dado pessoal é commitado aqui.
- Os comandos usam as variáveis da seção "Variáveis" de `docs/launch/RUNBOOK.md` (`N`, `RPC_A`, `MIG`). Endereços são copiados deste documento ou das constantes do código, nunca de um chat.
- Qualquer item sem confirmação: o go-live para no passo que depende dele (STOP).

Cada item tem o formato:

- `**O quê:**` o que precisa ser confirmado;
- `**Como confirmar:**` o comando ou a evidência que prova;
- `**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____`.

## Mercado Bitcoin

### Item 1 — Endereços excluídos

**O quê:** o MB confirma que `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` é a carteira do incidente e que `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` é controlada pelo atacante (recebeu o valor roubado inteiro). Os dois ficam fora da árvore e bloqueados no token novo desde o constructor. Todo hop novo que o rastro encontrar em N (Passo 3 do runbook) também precisa desta confirmação antes de entrar na lista.

**Como confirmar:**

```sh
jq -r '.[].address' packages/snapshot/excluded.json
```

Imprime exatamente os endereços confirmados (hoje os dois acima), e cada um tem a mesma evidência de tx que o MB tem nos registros dele. O rastro em N fica em `packages/snapshot/out/analysis/$N/taint.md` (no candidato, `packages/snapshot/out/analysis/26438039/taint.md`: um hop, nenhum endereço novo).

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

### Item 2 — Custódia do Cold 1 consegue `approve` e `claim`

**O quê:** o Cold 1 `0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00` é do MB e é uma EOA. A custódia dele consegue assinar chamadas arbitrárias a contratos (o `approve` no token antigo e o `claim` no Migrator), tem ETH para o gas e aprova **o valor exato** de cada claim, nunca um valor ilimitado.

**Como confirmar:**

```sh
ETH_RPC_URL="$RPC_A" cast code 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00
ETH_RPC_URL="$RPC_A" cast balance 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00 --ether
```

O primeiro imprime `0x` (sem código: EOA). O segundo imprime um saldo de ETH suficiente para duas transações por claim. Reconfira os dois no dia do go-live, porque o estado da conta muda. O MB confirma por escrito que a custódia assina uma tx com `data` arbitrário para um contrato e que a política dela não exige aprovação ilimitada.

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

### Item 3 — Congelamento em torno de N

**O quê:** o MB congela depósitos e saques do token antigo antes de N e mantém o congelamento até o claim do Cold 1 terminar e os clientes serem creditados no token novo. Assim o saldo do Cold 1 em N é o que os clientes têm, e nada sai dele antes do claim.

**Como confirmar:** confirmação escrita do MB com o N combinado e a data e hora previstas (Passo 1 do runbook). No Passo 4, o saldo do Cold 1 em N está na folha dele em `packages/snapshot/out/$N/proofs/8c.json`.

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

### Item 4 — Claim de teste e depois o restante

**O quê:** o MB faz primeiro um claim de teste pequeno e, depois de conferir, o restante. Os claims acumulam até o cap da folha: o Migrator aceita várias chamadas enquanto a soma não passa do cap. A WiBX entrega o calldata exato e a prova de `packages/snapshot/out/$N/proofs/8c.json`, e o MB confere antes de assinar.

**Como confirmar:** o calldata de cada claim é gerado assim, na raiz do repo, no commit do launch:

```sh
SHARD="packages/snapshot/out/$N/proofs/8c.json"
CAP="$(jq -er '."0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00".cap' "$SHARD")"
PROOF="$(jq -ec '."0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00".proof' "$SHARD" | tr -d '"')"
AMOUNT=<valor deste claim em wei: pequeno no teste, depois CAP menos o já reivindicado>
cast calldata "approve(address,uint256)" "$MIG" "$AMOUNT"
cast calldata "claim(uint256,uint256,bytes32[])" "$CAP" "$AMOUNT" "$PROOF"
```

- O `approve` vai para o token antigo `0xbB97e381F1d1e94ffa2A5844F6875e6146981009`, com o valor exato `AMOUNT`.
- O `claim` vai para o Migrator `$MIG`, o endereço `migrator` de `packages/contracts/deployments/1.json`.
- O MB decodifica o que vai assinar antes de assinar: `cast decode-calldata "claim(uint256,uint256,bytes32[])" <calldata>` mostra `CAP`, `AMOUNT` e a prova.

Depois de cada claim:

```sh
ETH_RPC_URL="$RPC_A" cast call "$MIG" "claimed(address)(uint256)" 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00
ETH_RPC_URL="$RPC_A" cast call 0xbB97e381F1d1e94ffa2A5844F6875e6146981009 "allowance(address,address)(uint256)" 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00 "$MIG"
```

O primeiro imprime a soma dos claims (o valor do teste e, no fim, o `CAP`), no primeiro número da linha: o cast anota inteiros grandes com a forma científica entre colchetes. O segundo imprime `0`: o `burnFrom` consumiu a aprovação inteira. Um claim revertido não queima nada no token antigo; pare e investigue antes de tentar de novo.

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

### Item 5 — Plano de crédito e listagem

**O quê:** depois do claim, o MB credita os clientes no token novo, retira o token antigo de negociação e lista o token novo **somente** no endereço oficial, o `wbx` de `packages/contracts/deployments/1.json`. O cap do token novo é 13,2B: 12B da migração (holders e tesouraria) e 1,2B no cofre de reserva, fora do snapshot. O crédito do MB não muda: o Cold 1 recebe exatamente o cap da folha dele.

**Como confirmar:** plano escrito do MB com as datas. O endereço listado é igual ao de `jq -r .wbx packages/contracts/deployments/1.json`, caractere por caractere.

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

### Item 6 — Anúncio conjunto

**O quê:** o MB e a WiBX combinam quando e onde cada um publica o texto de `docs/launch/ANNOUNCEMENT.md`: a Parte A antes de N (Passo 1 do runbook) e a Parte B no lançamento (Passo 14). O MB avisa os próprios clientes de que eles não precisam fazer nada.

**Como confirmar:** calendário escrito com as datas e os canais de cada lado. O texto do MB usa os mesmos endereços da Parte B.

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

### Item 7 — Contatos e escalonamento

**O quê:** cada lado nomeia um responsável e um substituto para o go-live, e os dois combinam um canal de escalonamento para incidentes (por exemplo, um claim revertido ou um site clone).

**Como confirmar:** preenchido só na cópia assinada, fora do repo.

- MB: responsável ____  substituto ____
- WiBX: responsável ____  substituto ____
- Canal de escalonamento: ____

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

## BCH handler

O BCH handler do token antigo é `0x4261cDfEA93118677c04f880380d9b86b79C9b6a`, um argumento do constructor sem setter, numa EOA. Ele move saldos legados de contas que deram `bchAuthorize`, **sem allowance**. No candidato N = 26438039 eram 5531 contas ativas com saldo (`packages/snapshot/out/analysis/26438039/legacy-state.md`, seção "BCH authorizations"). Em N o número é o de `packages/snapshot/out/analysis/$N/legacy-state.md`, gerado no Passo 3. Uma movimentação feita pelo handler depois de N deixaria esses holders sem saldo para queimar no claim.

### Item 8 — A WiBX prova que controla a chave do BCH handler

**O quê:** quem guarda a chave do BCH handler assina um desafio datado, e qualquer pessoa confere a assinatura contra o endereço do handler.

**Como confirmar:** o MB redige o texto do desafio, em uma linha, que não começa com `0x` (o `cast` trataria como bytes hex). Modelo:

```text
WiBX 2.0: a WiBX controla a chave do BCH handler 0x4261cDfEA93118677c04f880380d9b86b79C9b6a do token 0xbB97e381F1d1e94ffa2A5844F6875e6146981009. Data: <AAAA-MM-DD>. Bloco N: <N>. Codigo do MB: <codigo>.
```

Quem guarda a chave assina na própria custódia. O exemplo usa `--ledger`; troque pela opção de signer da custódia que guarda a chave (`--keystore "$KEYSTORE_PATH"` ou `--aws`, por exemplo). A chave nunca é passada em flag, arquivo ou variável:

```sh
export CHALLENGE='<o texto acima, preenchido, exatamente como o MB enviou>'
cast wallet sign "$CHALLENGE" --ledger
```

A assinatura impressa (`SIG`) volta para o MB, que confere:

```sh
cast wallet verify --address 0x4261cDfEA93118677c04f880380d9b86b79C9b6a "$CHALLENGE" "$SIG"
```

Imprime `Validation succeeded. Address 0x4261cDfEA93118677c04f880380d9b86b79C9b6a signed this message.` e termina com código 0. `Validation failed` (código 1): STOP, a WiBX não provou o controle da chave.

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____

### Item 9 — Compromisso de não usar o handler depois de N

**O quê:** a WiBX se compromete por escrito a não usar o BCH handler sobre saldos legados depois de N. O motivo está no topo desta seção: cada movimentação deixaria um holder ativo sem o saldo que a folha dele espera.

**Como confirmar:** documento assinado por um representante da WiBX, entregue ao MB. Qualquer pessoa confere que a chave não enviou nenhuma tx desde N e que o handler não tem código:

```sh
ETH_RPC_URL="$RPC_A" cast nonce 0x4261cDfEA93118677c04f880380d9b86b79C9b6a --block "$N"
ETH_RPC_URL="$RPC_A" cast nonce 0x4261cDfEA93118677c04f880380d9b86b79C9b6a
ETH_RPC_URL="$RPC_A" cast code 0x4261cDfEA93118677c04f880380d9b86b79C9b6a --block "$N"
ETH_RPC_URL="$RPC_A" cast code 0x4261cDfEA93118677c04f880380d9b86b79C9b6a
```

- Os dois `cast nonce` imprimem o mesmo número. Um número maior no segundo: a chave assinou algo depois de N; confira a tx em https://etherscan.io e escale.
- Os dois `cast code` imprimem `0x`. A comparação de nonce só prova o não uso se o handler for uma EOA sem código: com uma delegação EIP-7702 (código `0xef0100…`), qualquer pessoa que chame o endereço do handler roda o código do delegado com o handler como `msg.sender`, e ele pode mover saldos BCH sem mudar o nonce. A assinatura do item 8 também não exclui uma delegação. Qualquer saída diferente de `0x`: STOP e escale.
- Os quatro comandos são repetidos no Passo 14 do runbook, antes do claim do MB.

**Sign-off:** MB: ____  WiBX: ____  Quando (UTC): ____  Evidência: ____
