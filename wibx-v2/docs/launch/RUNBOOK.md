# Runbook de launch — WiBX 2.0

Este documento é o go-live do WiBX 2.0 escrito como uma sequência de checagens que não se pulam. Cada passo tem um objetivo, o comando exato do repo, uma checagem de saída (um comando e o resultado esperado) e uma linha de sign-off. Um passo só começa quando o anterior tem sign-off. Se uma checagem falhar, a regra é **STOP**: não siga para o próximo passo, anote o que aconteceu no sign-off e escale. Alguns passos nomeiam uma recuperação específica; fora delas, não improvise.

O CI (`packages/snapshot/src/docs.test.ts`) garante que cada passo tem os quatro campos, que a numeração não pula, que todo endereço está em EIP-55, que os endereços do hacker, do sink, do token antigo e do BCH handler e o codehash do proxy do Safe, lidos das constantes do código, aparecem aqui, junto com o beneficiary do cofre, que o Passo 12 ordena o gate do cofre (`CheckLive`, saque de teste, o beneficiary lido em dois provedores e só então a trava, numa tx própria) sem que nenhum passo que roda o deploy toque na trava, que o supply máximo aparece como 13,2B, que todo caminho citado existe no repo e que nenhum link aponta para um host fora da allowlist.

## Antes de começar

- Rode a partir de um commit com tag de launch e árvore limpa. A tag marca o código. Os Passos 3, 4, 6 e 9 acrescentam só commits de dados (`packages/snapshot/excluded.json`, `packages/snapshot/out/$N/`, `packages/contracts/script/config/1.json` e os artefatos do deploy).
- Nunca compartilhe o terminal nem o log dele (tela, gravação, CI, chat). Os erros do `forge` podem imprimir a URL resolvida do RPC (aviso em `packages/contracts/script/deploy.sh`).
- Uma pessoa executa (operador) e uma segunda lê junto e confere cada saída (revisor). Os dois assinam cada passo.
- Os comandos rodam na raiz do repo. Os que precisam de `packages/contracts` rodam em subshell: `(cd packages/contracts && …)`.
- Nenhum segredo entra neste documento ou no histórico do shell, e só o Passo 7 põe um na linha de comando de um processo. URLs de RPC e chaves de API vivem só em variáveis de ambiente lidas com `read -rs`. A exceção: o `anvil` do ensaio só aceita a URL do RPC archive como `--fork-url`, então ela fica visível no `ps` para outros usuários da máquina (aviso em `packages/contracts/script/rehearse.sh`). Rode o Passo 7 numa máquina em que só você tem conta. Toda assinatura é na Ledger. Uma chave privada nunca é passada em flag, arquivo ou variável.

## Endereços de referência

Copiados das constantes do código. Confira caractere por caractere antes de usar.

| O quê | Endereço | Fonte |
|-------|----------|-------|
| Carteira do incidente (hacker) | `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` | `packages/snapshot/excluded.json`, `HACKER` em `packages/contracts/script/Deploy.s.sol` |
| Destino dos fundos do hacker (sink) | `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` | `packages/snapshot/excluded.json` |
| Token antigo (WBX legado) | `0xbB97e381F1d1e94ffa2A5844F6875e6146981009` | `LEGACY_TOKEN` em `packages/snapshot/src/rpc.ts` |
| Mercado Bitcoin: Cold 1 | `0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00` | `packages/snapshot/known-labels.json` |
| BCH handler do token antigo | `0x4261cDfEA93118677c04f880380d9b86b79C9b6a` | `BCH_HANDLER` em `packages/snapshot/src/legacy-state.ts` |
| Beneficiary do cofre (destino fixo) | `0xC1AB0c708aA638aD492D99383217C033f0eeaB95` | `BENEFICIARY` em `packages/contracts/script/Deploy.s.sol` e `beneficiary` em `packages/contracts/script/config/1.json` |

Codehash do proxy canônico Safe 1.4.1 (`SAFE_PROXY_CODEHASH` em `packages/contracts/script/Deploy.s.sol`): `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c`.

## Variáveis

Todo passo usa estas variáveis de shell. Nenhum valor é colado neste documento: cada um vem de um comando, de um arquivo do repo ou de `read -rs` (não ecoa e não grava no histórico).

| Variável | O que é | Como definir |
|----------|---------|--------------|
| `N` | Bloco do snapshot combinado com o Mercado Bitcoin (Passo 1) | `export N=<número decimal>` |
| `RPC_A` | URL do provedor archive A (snapshot, deploy) | `read -rs RPC_A && export RPC_A` |
| `RPC_B` | URL do provedor archive B, de **outra empresa** que o A (cross-check) | `read -rs RPC_B && export RPC_B` |
| `DEPLOYER` | Endereço do deployer na Ledger | `export DEPLOYER="$(cast wallet address --ledger)"`, com a Ledger conectada e o app Ethereum aberto. Para outro caminho de derivação, acrescente `--mnemonic-derivation-path "$DEPLOYER_HD_PATH"` e exporte `DEPLOYER_HD_PATH` (lido por `deploy.sh`) |
| `SAFE` | Safe que administra o token, aceito por todos em `docs/launch/GOVERNANCE.md` | `export SAFE=<endereço EIP-55>`. A partir do Passo 6, confira com `jq -r .safe packages/contracts/script/config/1.json` |
| `MAINNET_RPC_URL` | RPC usado por `deploy.sh`, pelo `forge script --rpc-url mainnet` e pelo `ci` | `export MAINNET_RPC_URL="$RPC_A"` |
| `ETHERSCAN_API_KEY` | Chave da API Etherscan V2 (verificação) | `read -rs ETHERSCAN_API_KEY && export ETHERSCAN_API_KEY` |
| `VSAFE` | Safe do cofre, 2-de-3, **outro** Safe que o `SAFE`, aceito na tabela do cofre de `docs/launch/GOVERNANCE.md` | `export VSAFE=<endereço EIP-55>`. A partir do Passo 6, confira com `jq -r .vaultSafe packages/contracts/script/config/1.json` |
| `BENEFICIARY` | Destino fixo do cofre (tabela "Endereços de referência") | `export BENEFICIARY="$(jq -er .beneficiary packages/contracts/script/config/1.json)"` |
| `WBX`, `MIG` | Token novo e Migrator, só depois do Passo 8 | `export WBX="$(jq -er .wbx packages/contracts/deployments/1.json)" MIG="$(jq -er .migrator packages/contracts/deployments/1.json)"` |
| `VAULT` | ReserveVault, só depois do Passo 8 | `export VAULT="$(jq -er .reserveVault packages/contracts/deployments/1.json)"` |
| `NOVO_BENEFICIARY` | Novo destino do cofre, só se o destino mudar antes da trava (Passo 12a) | `export NOVO_BENEFICIARY=<endereço EIP-55>` |
| `AMOUNT_WEI` | Valor do saque de teste do Passo 12a: 1 WBX | `export AMOUNT_WEI=1000000000000000000` |
| `NEW_VSAFE` | Novo Safe do cofre, só numa troca de dono do cofre (`docs/launch/GOVERNANCE.md`) | `export NEW_VSAFE=<endereço EIP-55>` |
| `MEU_RPC` | RPC próprio de cada signer (Passo 10), nunca o do operador. Archive para quem reconstrói a root no Passo 10 | `read -rs MEU_RPC && export MEU_RPC` |
| `REOWN_PROJECT_ID`, `SITE_RPC_URL` | projectId do Reown restrito à origem do site e RPC público do dApp com chave restrita à origem (Passo 13) | `read -rs REOWN_PROJECT_ID && export REOWN_PROJECT_ID`, idem para `SITE_RPC_URL` |
| `SITE_URL` | URL https do site oficial do dApp | `export SITE_URL='<URL https do site oficial>'` |

Depois de definir, confira sem imprimir segredo: `printf '%s\n' "$N" "$DEPLOYER" "$SAFE" "$VSAFE"` mostra só os valores públicos.

## Formato de cada passo

Cada passo é um título `### Passo <n> — <título>` seguido de:

- `**Objetivo:**` o que o passo prova ou produz;
- `**Comando:**` o comando exato, copiável;
- `**Checagem de saída:**` o comando de checagem e o resultado esperado;
- `**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____`, preenchido pelo operador e pelo revisor.

### Passo 0 — Pré-voo

**Objetivo:** confirmar, antes de qualquer ação irreversível, que o repo está no commit de launch, que o toolchain é o fixado, que o CI passa sem cache, que o Safe é um Safe 1.4.1 canônico com os owners e o threshold combinados, que o Safe do cofre é outro Safe 1.4.1 canônico, 2-de-3, com os 3 owners aceitos, com o registro explícito de qualquer owner que ele divida com o Safe, e que as pré-condições humanas estão assinadas.

**Comando:**

```sh
git status --porcelain
git describe --tags --exact-match HEAD
forge --version
NX_SKIP_NX_CACHE=true pnpm run ci
ETH_RPC_URL="$RPC_A" cast codehash "$SAFE"
ETH_RPC_URL="$RPC_A" cast call "$SAFE" "getOwners()(address[])"
ETH_RPC_URL="$RPC_A" cast call "$SAFE" "getThreshold()(uint256)"
ETH_RPC_URL="$RPC_A" cast codehash "$VSAFE"
ETH_RPC_URL="$RPC_A" cast call "$VSAFE" "getOwners()(address[])"
ETH_RPC_URL="$RPC_A" cast call "$VSAFE" "getThreshold()(uint256)"
owners() { ETH_RPC_URL="$RPC_A" cast call "$1" "getOwners()(address[])" | tr -d '[] ' | tr ',' '\n' | tr 'A-F' 'a-f' | LC_ALL=C sort; }
echo "owners lidos: SAFE=$(owners "$SAFE" | wc -l) VSAFE=$(owners "$VSAFE" | wc -l)"
comm -12 <(owners "$SAFE") <(owners "$VSAFE")
```

**Checagem de saída:**

- `git status --porcelain` não imprime nada, e `git describe --tags --exact-match HEAD` imprime a tag de launch (anote no sign-off).
- A primeira linha de `forge --version` é `forge Version: 1.9.0`.
- `NX_SKIP_NX_CACHE=true pnpm run ci` termina com código 0 (`echo $?` imprime `0`). O `ci` inclui o fork test e o ensaio, que leem `MAINNET_RPC_URL`. Depois dele, `git status --porcelain` continua vazio.
- `cast codehash "$SAFE"` imprime `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c`. Módulos, guard e singleton são checados no Passo 6 pelo preflight do `packages/contracts/script/Deploy.s.sol`.
- `getOwners()` lista exatamente os owners aceitos em `docs/launch/GOVERNANCE.md`, nem mais nem menos (a ordem pode variar). `getThreshold()` imprime um número ≥ 2, igual ao combinado.
- `cast codehash "$VSAFE"` imprime o mesmo codehash do proxy. O `getOwners()` de `$VSAFE` lista exatamente os 3 owners da tabela do cofre de `docs/launch/GOVERNANCE.md`, e `getThreshold()` imprime `2`. `$VSAFE` é diferente de `$SAFE`.
- A linha `owners lidos:` imprime, para `SAFE` e `VSAFE`, o mesmo número de owners que os `getOwners()` acima listaram (o do cofre é 3). `0` é falha de RPC (provedor, `$RPC_A` ou endereço errado), não ausência de owner em comum: STOP, corrija e refaça o passo inteiro. Só com os dois números corretos vale a linha seguinte.
- O `comm -12` não imprime nada (recomendado), ou cada endereço que ele imprime (um owner dos dois Safes) está registrado na linha "Owners em comum entre `$SAFE` e `$VSAFE` (quem, por quê): ____". O preflight do Passo 6 só recusa um conjunto de owners idêntico (`VaultSafeSameOwners`); um owner comum a dois Safes de threshold 2 assina nos dois, por isso a decisão fica escrita aqui.
- As pré-condições humanas estão assinadas: itens 1 a 4 de `docs/launch/MB-CHECKLIST.md`; o vetor de prática de `docs/launch/SAFE-SIGNING.md`, feito por cada signer na própria Ledger; e o aceite de `docs/launch/GOVERNANCE.md` por todos os signers, incluindo a tabela do cofre assinada pelos signers do Safe do cofre.
- Qualquer item diferente: STOP.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 1 — Combinar N com o Mercado Bitcoin e publicar o aviso prévio

**Objetivo:** fixar um bloco N **futuro** junto com o Mercado Bitcoin, com o congelamento de depósitos e saques do token antigo confirmado por escrito, e avisar os holders antes de N (só saldos em N contam).

**Comando:**

```sh
ETH_RPC_URL="$RPC_A" cast block-number
```

**Checagem de saída:**

- O número impresso é menor que `N` (N ainda não chegou). Um bloco leva cerca de 12 s; use isso para combinar data e hora com o MB.
- A confirmação escrita do MB sobre o congelamento antes de N está registrada no item 3 de `docs/launch/MB-CHECKLIST.md`.
- A "Parte A" de `docs/launch/ANNOUNCEMENT.md` foi publicada nos canais oficiais, com N e a data prevista (anote o link no sign-off).
- Se N já passou ou o MB não confirmou: STOP e combine outro N.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 2 — Congelar N

**Objetivo:** só seguir quando N estiver finalizado nos dois provedores e os dois concordarem no hash do bloco N. Um provedor mentindo ou quebrado aparece aqui, antes de qualquer snapshot.

**Comando:**

```sh
ETH_RPC_URL="$RPC_A" cast block finalized -f number
ETH_RPC_URL="$RPC_B" cast block finalized -f number
ETH_RPC_URL="$RPC_A" cast block "$N" -f hash
ETH_RPC_URL="$RPC_B" cast block "$N" -f hash
```

**Checagem de saída:**

- Os dois números de `finalized` são ≥ `N`. Se não forem, espere e rode de novo (N ainda não está finalizado).
- Os dois hashes do bloco `N` são idênticos byte a byte. Para comparar sem erro de leitura: `[ "$(ETH_RPC_URL="$RPC_A" cast block "$N" -f hash)" = "$(ETH_RPC_URL="$RPC_B" cast block "$N" -f hash)" ] && echo IGUAL` imprime `IGUAL`.
- Anote o hash no sign-off: os Passos 4 e 5 conferem contra ele.
- Hashes diferentes: STOP (um dos provedores está errado; troque de provedor e refaça este passo).

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 3 — Exclusões em N

**Objetivo:** reavaliar em N o estado legado (pausers, BCH handler) e o rastro dos fundos do hacker, e só então fechar a lista `packages/snapshot/excluded.json`, revisada por uma pessoa e confirmada pelo MB.

**Comando:**

```sh
ARCHIVE_RPC_URL="$RPC_A" node packages/snapshot/src/bin.ts legacy-state --block "$N"
ARCHIVE_RPC_URL="$RPC_A" node packages/snapshot/src/bin.ts taint --block "$N"
```

Cada um imprime `wrote …/legacy-state.json and …/legacy-state.md` (ou `taint.*`) e uma linha de resumo (`block=$N activePausers=… bchActive=…` e `block=$N hops=… flagged=…`). Uma pessoa lê `packages/snapshot/out/analysis/$N/taint.md` e `packages/snapshot/out/analysis/$N/legacy-state.md`. Todo hop novo do rastro precisa de confirmação escrita do MB (item 1 de `docs/launch/MB-CHECKLIST.md`). Só depois disso edite `packages/snapshot/excluded.json`. Cada entrada tem exatamente as chaves `address` (EIP-55), `evidence` e `reason`, e a lista fica ordenada pelo endereço em minúsculas, como valida `packages/snapshot/src/exclusions.ts`. Todo endereço novo entra também na tabela "Endereços de referência" deste runbook (o lint exige). Commit de `packages/snapshot/out/analysis/$N/` e, se mudou, de `packages/snapshot/excluded.json`.

**Checagem de saída:**

- Os dois comandos terminam com código 0, e o `block=` dos resumos é `N`.
- `jq -r '.[].address' packages/snapshot/excluded.json` ainda lista `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` (hacker) e `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` (sink).
- `pnpm --filter @wibx/snapshot test` termina com código 0 (valida o formato da lista e este runbook).
- `NX_SKIP_NX_CACHE=true pnpm run ci` termina com código 0.
- Se o `ci` quebrar depois de mudar a lista: o CI continua fixado no candidato 26438039. Corrija para frente em um commit separado e nunca edite `packages/snapshot/out/26438039/`. O artefato do launch é `packages/snapshot/out/$N/`, gerado no Passo 4.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 4 — Snapshot final no provedor A

**Objetivo:** gerar o artefato do launch em N (Merkle tree, provas, `meta.json` e o relatório de conferência) a partir do provedor A, e versioná-lo.

**Comando:**

```sh
ARCHIVE_RPC_URL="$RPC_A" node packages/snapshot/src/bin.ts snapshot --block "$N"
```

Leva cerca de 14 minutos e termina com `wrote … files to …/out/$N` e o resumo `block=$N leaves=… treeTotal=… treasury=… root=0x… eoa=… eoa-7702=… contract=…`. Revise `packages/snapshot/out/$N/report.md` (a reconciliação da tesouraria e os saldos do hacker, do sink e dos inresgatáveis). Depois faça o commit de `packages/snapshot/out/$N/`.

**Checagem de saída:**

- `jq -r '.block, .blockHash, .root, .treeTotal, .treasury' packages/snapshot/out/$N/meta.json` imprime `N` na primeira linha e, na segunda, o mesmo hash anotado no Passo 2.
- O revisor confirma em `report.md` que a tesouraria fecha (o próprio script recusa gerar um relatório inconsistente).
- `git status --porcelain packages/snapshot` está vazio depois do commit.
- Hash diferente do Passo 2 ou erro no comando: STOP.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 5 — Cross-check da root no provedor B

**Objetivo:** provar que um segundo provedor reconstrói da chain, byte a byte, o mesmo `packages/snapshot/out/$N/` (incluindo o `blockHash` de `meta.json`). Não há código novo: é o `verify --block` existente apontado para o provedor B.

**Comando:**

```sh
ARCHIVE_RPC_URL="$RPC_B" node packages/snapshot/src/bin.ts verify --block "$N"
```

**Checagem de saída:**

- Código de saída 0 e a linha `OK block=$N leaves=… treeTotal=… treasury=… root=0x…`.
- A root dessa linha é igual a `jq -r .root packages/snapshot/out/$N/meta.json`.
- Opcional: rode o mesmo comando com `ARCHIVE_RPC_URL="$RPC_A"` e espere a mesma linha.
- Qualquer linha `… differs from the chain at block $N` ou `… does not match meta.json root …`: STOP. Não edite o artefato; descubra qual provedor diverge (refaça o Passo 2 com um terceiro provedor).

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 6 — Preencher `packages/contracts/script/config/1.json` (só o operador)

**Objetivo:** escrever a configuração de mainnet do deploy e provar, com uma simulação sem broadcast e sem Ledger, que todo o preflight do `packages/contracts/script/Deploy.s.sol` (inclusive o do Safe do cofre) passa com ela. Este arquivo é preenchido só pelo operador, nunca por automação.

**Comando:**

```sh
ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER"
cast to-check-sum-address <endereço de cada owner>
```

Abasteça antes o deployer com ETH para o gás, a partir de outra carteira (isso não muda o nonce dele). Edite `packages/contracts/script/config/1.json` com exatamente estas sete chaves:

```json
{
  "beneficiary": "0xC1AB0c708aA638aD492D99383217C033f0eeaB95",
  "deployerNonce": <número impresso por cast nonce>,
  "owners": ["<owner 1 em EIP-55>", "<owner 2 em EIP-55>", "<…>"],
  "safe": "<o mesmo $SAFE do Passo 0>",
  "snapshotBlock": "<N, como string>",
  "threshold": <o threshold do Passo 0>,
  "vaultSafe": "<o mesmo $VSAFE do Passo 0>"
}
```

O `beneficiary` já vem fixado no arquivo (é o da tabela "Endereços de referência") e nunca muda. Os owners vêm da tabela de aceite de `docs/launch/GOVERNANCE.md`, não da leitura do Safe: a simulação compara os dois. Os owners do Safe do cofre não estão no arquivo: a simulação lê 3 owners e o threshold 2 da chain. Faça o commit do arquivo. Depois rode a simulação:

```sh
(cd packages/contracts && forge script script/Deploy.s.sol --rpc-url mainnet --sender "$DEPLOYER")
```

**Checagem de saída:**

- A simulação termina com código 0, sem `--broadcast` e sem Ledger. A seção `== Return ==` mostra os endereços previstos de `wbx`, `migrator` e do cofre. Eles batem com `cast compute-address "$DEPLOYER" --nonce <deployerNonce>` (cofre), `--nonce <deployerNonce + 1>` (WBX) e `--nonce <deployerNonce + 2>` (Migrator).
- `(cd packages/contracts && test ! -e broadcast/Deploy.s.sol/1/run-latest.json)` passa. Uma simulação só escreve em `dry-run/`, então a trava "nunca broadcast duas vezes" do `deploy.sh` continua livre.
- Limpe as sobras da simulação. Assim o broadcast real fica como a única trilha de auditoria: `(cd packages/contracts && jq -e '.deployBlock == "0"' deployments/1.json && rm deployments/1.json && rm -rf broadcast/Deploy.s.sol/1/dry-run)`. Depois, `git status --porcelain packages/contracts` fica vazio.
- Um revert do preflight nomeia o campo a corrigir, por exemplo `DeployerNonceMismatch` (nonce), `OwnerNotExpected` ou `OwnerCountMismatch` (owners; no Safe do cofre, um número de owners diferente de 3), `ThresholdMismatch` (inclusive um threshold do cofre diferente de 2), `SafeNotCanonicalProxy`, `SafeHasModules` ou `SafeHasGuard` (Safe), `SnapshotBlockMismatch` (N), `VaultSafeIsTreasurySafe` (`vaultSafe` igual a `safe`), `VaultSafeSameOwners` (o cofre com os mesmos owners da tesouraria), `BeneficiaryNotPinned` (`beneficiary` diferente do fixado) e `BeneficiaryExcluded`. Corrija o arquivo, faça um novo commit e rode a simulação de novo. Nenhuma tx pode sair do deployer entre este passo e o Passo 8: se sair, o Passo 8 recusa com `DeployerNonceMismatch` e este passo precisa ser refeito.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 7 — (Recomendado) Ensaio no fork com o artefato final

**Objetivo:** ensaiar o go-live inteiro num fork local da mainnet, com o artefato final de N: Safe real 1.4.1, o `Deploy.s.sol` sem mudanças, finalização pelos receipts, `CheckLive` antes e depois do grant, o Safe do cofre fazendo saque, troca de destino, trava, a recusa depois da trava e a troca de dono em dois passos (`packages/contracts/script/VaultRehearsal.s.sol`), e um claim real do MB Cold 1.

**Comando:**

```sh
SNAPSHOT_BLOCK="$N" FORK_BLOCK=finalized MAINNET_RPC_URL="$RPC_A" pnpm --filter @wibx/contracts rehearse
git checkout -- packages/contracts/script/config/31337.json packages/contracts/deployments/31337.json
```

**Checagem de saída:**

- A saída do ensaio contém `CheckLive OK minterGranted false`, depois `CheckLive OK minterGranted true` e termina com `rehearsal OK fork=… safe=… vaultSafe=… vault=… wbx=… migrator=… claimed=…`.
- O ensaio em N reescreve os arquivos 31337 versionados (o CI continua fixado em 26438039). Depois do `git checkout` acima, `git status --porcelain packages/contracts` fica vazio.
- Falha no ensaio: STOP. O deploy real usa o mesmo script.
- Durante o ensaio, a URL de `RPC_A` aparece no `ps` (argumento `--fork-url` do `anvil`): rode só numa máquina em que só você tem conta.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 8 — Deploy

**Objetivo:** fazer o deploy do ReserveVault, do WBX e do Migrator na mainnet (três CREATEs) com um único broadcast assinado na Ledger, finalizar `packages/contracts/deployments/1.json` a partir dos receipts e verificar os três contratos nos exploradores.

**Comando:**

```sh
DEPLOYER="$DEPLOYER" ETHERSCAN_API_KEY="$ETHERSCAN_API_KEY" MAINNET_RPC_URL="$MAINNET_RPC_URL" pnpm --filter @wibx/contracts deploy:mainnet
```

Antes de pedir a assinatura, o `deploy.sh` imprime o commit, o deployer, o `script/config/1.json`, `block/root/treeTotal/treasury` do `meta.json` de N e a lista de bloqueados iniciais. O revisor confere cada valor com os Passos 4 a 6. O `deploy.sh` imprime também `safe … on-chain threshold …, owners …` e `vaultSafe … on-chain threshold …, owners …`, lidos da chain: o revisor compara as duas linhas com as duas tabelas de `docs/launch/GOVERNANCE.md` (o conjunto de owners do cofre não está fixado no código, então essa leitura é a checagem). Só então o operador digita `DEPLOY` e confirma cada tx na Ledger (a Ledger mostra só um payload de CREATE opaco, por isso a conferência é na tela do terminal). Nunca compartilhe o terminal nem o log.

**Checagem de saída:**

- A última linha é `deployed vault=… wbx=… migrator=… (deployBlock …)`, seguida de `Next: commit deployments/1.json and broadcast/Deploy.s.sol/1/ …`.
- `jq -r '.reserveVault, .wbx, .migrator' packages/contracts/deployments/1.json` imprime os três endereços previstos no Passo 6. Exporte `VAULT`, `WBX` e `MIG` (seção Variáveis). A trava do destino do cofre não faz parte deste passo: ela é o Passo 12a.
- Recuperação, exatamente como o `deploy.sh` documenta:
  - broadcast parcial (por exemplo, a Ledger desconectou depois da primeira tx): rode o mesmo comando com `RESUME=1` na frente. Ele termina o broadcast com `--resume`, o mesmo signer e as mesmas flags, depois finaliza e verifica;
  - `deployment finalized, verification incomplete: run VERIFY_ONLY=1` ou `deployment finalized, forge reported an error …`: o deploy está feito; siga para o Passo 9;
  - nunca rode o comando de novo sem uma dessas flags. O `deploy.sh` recusa (`never broadcast twice`) e, mesmo que não recusasse, um segundo deploy criaria outro token.
- Qualquer outra falha antes do broadcast: STOP, nada foi para a chain. Corrija a causa e recomece do passo indicado pelo erro.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 9 — Verificação nos exploradores

**Objetivo:** confirmar, de forma independente, o código-fonte verificado do ReserveVault, do WBX e do Migrator no Etherscan (API V2) e no Sourcify, e versionar a trilha de auditoria do deploy.

**Comando:**

```sh
VERIFY_ONLY=1 DEPLOYER="$DEPLOYER" ETHERSCAN_API_KEY="$ETHERSCAN_API_KEY" MAINNET_RPC_URL="$MAINNET_RPC_URL" pnpm --filter @wibx/contracts deploy:mainnet
git add packages/contracts/deployments/1.json packages/contracts/broadcast/Deploy.s.sol/1/
git commit -m "deploy: mainnet ReserveVault, WBX and Migrator"
```

**Checagem de saída:**

- A saída termina com `verified wbx=… migrator=… vault=… on Etherscan and Sourcify`.
- `jq -r .deployBlock packages/contracts/deployments/1.json` imprime um número maior que zero, o bloco do receipt do WBX.
- Conferência sem chave, por qualquer pessoa: `curl -fsS "https://sourcify.dev/server/v2/contract/1/$WBX" | jq -r .match` imprime `exact_match` ou `match`, e o mesmo vale para `$MIG` e `$VAULT`. Na página `https://etherscan.io/address/<WBX>#code` (e nas do Migrator e do cofre) o código aparece verificado.
- `packages/contracts/deployments/1.json` e `packages/contracts/broadcast/Deploy.s.sol/1/` estão no commit (o `.gitignore` ignora só `broadcast/*/31337/`), e `git status --porcelain packages/contracts` fica vazio.
- Este passo fecha a verificação real no Etherscan V2 (`etherscan_verified` ainda não foi exercitado com uma `ETHERSCAN_API_KEY` real) e a prova do deploy real assinado na Ledger. Verificação incompleta: rode o comando de novo (não faz broadcast). Se persistir, STOP.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 10 — Revisão da root pelos signers

**Objetivo:** cada signer do Safe confirma sozinho, com o próprio RPC e o próprio clone do repo no commit do Passo 9, que o deploy é exatamente o revisado: Safe, wiring, roles (ainda sem `MINTER_ROLE`), saldos, bloqueios, o cofre (dono, destino e saldo) e a mesma root do snapshot.

**Comando:** cada signer, com `pnpm install --frozen-lockfile` e `pnpm --filter @wibx/contracts run deps` já rodados:

```sh
FIN="$(ETH_RPC_URL="$MEU_RPC" cast block finalized -f number)"
jq -r .deployBlock packages/contracts/deployments/1.json
(cd packages/contracts && MAINNET_RPC_URL="$MEU_RPC" forge script script/CheckLive.s.sol --tc CheckLive --sig "check(bool)" false --rpc-url mainnet --fork-block-number "$FIN")
ETH_RPC_URL="$MEU_RPC" cast call "$MIG" "MERKLE_ROOT()(bytes32)"
jq -r .root packages/snapshot/out/$N/meta.json
```

**Checagem de saída:**

- `FIN` (o bloco finalizado) é ≥ `deployBlock`. Se não for, espere o deploy finalizar e rode de novo. O `CheckLive` roda fixado em `FIN` porque a prova de que não há membro extra nos papéis vem do `eth_getLogs`, e um índice de logs atrasado em relação ao estado poderia esconder um grant recente. Em `FIN`, logs e estado são do mesmo bloco já finalizado.
- O `forge script` termina com código 0 e imprime `CheckLive OK minterGranted false`. Ele é só leitura: não envia nada nem escreve arquivo. Um revert `IncompleteRoleLogs` significa que o provedor devolveu logs incompletos (por exemplo, receipts podados): troque de provedor e rode de novo. Nunca trate esse erro como um falso alarme.
- `MERKLE_ROOT()` imprime exatamente a root de `meta.json` (todos os 32 bytes).
- O signer leu `packages/snapshot/out/$N/report.md`.
- **Reconstrução independente da root (obrigatória para pelo menos um signer que não é o operador).** Os Passos 4 e 5 são do operador, e o `CheckLive` e o `meta.json` vêm do repo dele: comparar a chain com esse repo não prova que a árvore é a da chain. Pelo menos um signer que não é o operador reconstrói a árvore da chain com o próprio RPC archive e confere a root. O `verify` usa o código e o `packages/snapshot/excluded.json` do clone, então o signer também confere que a lista é exatamente a confirmada pelo MB no item 1 de `docs/launch/MB-CHECKLIST.md`:

  ```sh
  ARCHIVE_RPC_URL="$MEU_RPC" node packages/snapshot/src/bin.ts verify --block "$N"
  ```

  Termina com código 0 e a linha `OK block=$N … root=0x…`, com a mesma root de `MERKLE_ROOT()`. Qualquer `… differs from the chain at block $N` ou `… does not match meta.json root …`: STOP. Os outros signers podem rodar o mesmo comando (recomendado). Se o `MEU_RPC` do signer não for archive, ele usa outro RPC archive próprio, nunca o `RPC_A` nem o `RPC_B` do operador.
- O `CheckLive` exige que o Safe tenha exatamente `MIGRATION_SUPPLY − treeTotal`: nenhuma movimentação da tesouraria até o Passo 11 passar. Rode logo depois do deploy, enquanto o intervalo de logs desde o `deployBlock` é pequeno.
- O `CheckLive` prova também o Safe do cofre e o cofre: dono = `vaultSafe`, sem `pendingOwner`, destino não travado e igual ao fixado, `TOKEN` = WBX, cofre e beneficiary não bloqueados e saldo ≥ 1,2B. Nenhuma tx do cofre pode acontecer antes do Passo 12a: o primeiro saque, uma troca de destino, a trava ou um passo de troca de dono fazem o `CheckLive` reverter de propósito.
- Qualquer revert ou root diferente: STOP. O signer não assina o grant.

| Signer (endereço) | Commit | `CheckLive OK minterGranted false` | Root igual | Root reconstruída (verify) | `report.md` lido | Quando (UTC) |
|-------------------|--------|------------------------------------|------------|----------------------------|------------------|--------------|
| ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ |

A coluna "Root reconstruída (verify)" fica preenchida com `OK` por pelo menos um signer que não é o operador. Sem isso o Passo 11 não começa.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 11 — Concessão do `MINTER_ROLE`

**Objetivo:** o Safe concede `MINTER_ROLE` ao Migrator, e só a ele. A partir daí os claims funcionam. Cada signer calcula o hash da tx a partir da intenção, nunca da UI. Pré-condição: a tabela do Passo 10 tem a coluna "Root reconstruída (verify)" com `OK` de pelo menos um signer que não é o operador.

**Comando:** cada signer:

```sh
DATA="$(cast calldata "grantRole(bytes32,address)" "$(cast keccak MINTER_ROLE)" "$MIG")"
NONCE="$(ETH_RPC_URL="$MEU_RPC" cast call "$SAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$SAFE" "$WBX" 0 "$DATA" 0 "$NONCE")
```

Depois, assinatura e execução seguem `docs/launch/SAFE-SIGNING.md` passo a passo: todo valor que a Ledger mostrar tem de ser igual a um valor impresso pelo `SafeTxHash`; se não for, recuse.

**Checagem de saída:**

- Depois da execução, espere a tx do grant finalizar: `ETH_RPC_URL="$MEU_RPC" cast receipt <hash da tx> blockNumber` tem de ser ≤ `FIN="$(ETH_RPC_URL="$MEU_RPC" cast block finalized -f number)"`. Então `(cd packages/contracts && MAINNET_RPC_URL="$MEU_RPC" forge script script/CheckLive.s.sol --tc CheckLive --sig "check(bool)" true --rpc-url mainnet --fork-block-number "$FIN")` termina com código 0 e imprime `CheckLive OK minterGranted true`. Sem a espera, um grant extra no mesmo bloco ou no seguinte pode ainda não estar no índice de logs do provedor (Passo 10).
- `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$(cast keccak MINTER_ROLE)" "$MIG"` imprime `true`.
- Este `check(true)` tem de passar. O próximo e último `CheckLive` que pode passar roda no início do Passo 12a.
- Anote o hash da tx de execução no sign-off.
- `CheckLive` falha: STOP e vá para "Em caso de problema".

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 12 — Gate do cofre e claim de fumaça

**Objetivo:** 12a (obrigatório, antes do Passo 13): provar que o cofre paga o beneficiary de verdade e só então travar o destino, depois de reconfirmá-lo em dois provedores, numa tx própria do Safe do cofre, nunca junto do deploy. 12b (opcional): provar o caminho real de claim na mainnet antes de abrir para o público, com um holder controlado pela WiBX fazendo um claim parcial pequeno (claims acumulam até o cap da folha).

**Comando:**

#### 12a — Gate do cofre (obrigatório)

Quatro sub-passos, nesta ordem. Nenhuma tx do cofre acontece antes do sub-passo 1, e a trava só vem no sub-passo 4. O signer lê `docs/launch/SAFE-SIGNING.md` (seção "Catálogo do cofre") antes de assinar.

1. O último `CheckLive` que pode passar, fixado em `FIN`:

   ```sh
   FIN="$(ETH_RPC_URL="$MEU_RPC" cast block finalized -f number)"
   (cd packages/contracts && MAINNET_RPC_URL="$MEU_RPC" forge script script/CheckLive.s.sol --tc CheckLive --sig "check(bool)" true --rpc-url mainnet --fork-block-number "$FIN")
   ```

2. Saque de teste de `AMOUNT_WEI` (1 WBX) do cofre para o beneficiary, assinado pelos signers do cofre:

   ```sh
   B0="$(ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "balanceOf(address)(uint256)" "$BENEFICIARY" | cut -d' ' -f1)"
   DATA="$(cast calldata "withdraw(uint256)" "$AMOUNT_WEI")"
   NONCE="$(ETH_RPC_URL="$MEU_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
   ```

   Assinatura e execução seguem `docs/launch/SAFE-SIGNING.md`: todo valor que a Ledger mostrar tem de ser igual a um valor impresso pelo `SafeTxHash`; se não for, recuse. Depois que a tx finalizar (o mesmo teste do Passo 11):

   ```sh
   B1="$(ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "balanceOf(address)(uint256)" "$BENEFICIARY" | cut -d' ' -f1)"
   node -e 'console.log(String(BigInt(process.argv[1]) - BigInt(process.argv[2])))' "$B1" "$B0"
   ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "balanceOf(address)(uint256)" "$VAULT" | cut -d' ' -f1
   ```

3. Reconfirmação do destino em dois provedores, por duas pessoas que leem a tela:

   ```sh
   ETH_RPC_URL="$RPC_A" cast call "$VAULT" "beneficiary()(address)"
   ETH_RPC_URL="$RPC_B" cast call "$VAULT" "beneficiary()(address)"
   ETH_RPC_URL="$RPC_A" cast code "$BENEFICIARY"
   ETH_RPC_URL="$RPC_B" cast code "$BENEFICIARY"
   ETH_RPC_URL="$RPC_A" cast call "$WBX" "isBlocked(address)(bool)" "$BENEFICIARY"
   ```

4. A trava do destino, **numa tx separada** do Safe do cofre, com um nonce novo. Este sub-passo só roda se o sub-passo 3 imprimiu o mesmo endereço nos dois provedores, `0x` nos dois `cast code` e `false` em `isBlocked`. O `lockBeneficiary()` não leva argumento: o que a Ledger mostra não diz qual destino ele congela, e ele congela o `beneficiary()` do momento da execução. Por isso a comparação abaixo é mecânica e roda duas vezes, logo depois da leitura do `NONCE` e de novo imediatamente antes de o executor enviar a tx. Qualquer `DIFERENTE`: STOP, nunca trave.

   ```sh
   DATA="$(cast calldata "lockBeneficiary()")"
   NONCE="$(ETH_RPC_URL="$MEU_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   for R in "$RPC_A" "$RPC_B"; do [ "$(ETH_RPC_URL="$R" cast call "$VAULT" "beneficiary()(address)")" = "$BENEFICIARY" ] && echo IGUAL || echo DIFERENTE; done
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
   ```

   Os dois `IGUAL` são obrigatórios. Assinatura e execução como no sub-passo 2; repita o `for` imediatamente antes do envio. Depois da execução:

   ```sh
   ETH_RPC_URL="$MEU_RPC" cast call "$VAULT" "beneficiaryLocked()(bool)"
   ETH_RPC_URL="$MEU_RPC" cast logs --address "$VAULT" --from-block "$(jq -er .deployBlock packages/contracts/deployments/1.json)" "BeneficiaryLocked(address indexed beneficiary)"
   ```

**Se o destino mudar antes da trava:** o `setBeneficiary` (catálogo do cofre de `docs/launch/SAFE-SIGNING.md`, `"$NOVO_BENEFICIARY"`) é uma tx própria do Safe do cofre, feita entre os sub-passos 1 e 2, nunca antes do `CheckLive` (depois dela o `CheckLive` reverte `VaultWrongBeneficiary`). Depois que ela finalizar, rode `export BENEFICIARY="$NOVO_BENEFICIARY"` e anote o endereço novo na linha "Beneficiary final: ____" do sign-off. Os sub-passos 2, 3 e 4 valem então para o endereço novo: o saque de teste tem de pagar o destino novo (o do destino antigo não prova nada sobre ele) e a reconfirmação do sub-passo 3 compara os dois provedores com o endereço registrado, não com o `config/1.json` nem com o `deployments/1.json`, que continuam listando o endereço do deploy. Sem esse saque e essa reconfirmação sobre o endereço novo, nunca trave.

#### 12b — Claim de fumaça (opcional)

```sh
export HOLDER=<endereço EIP-55 do holder da WiBX, na Ledger>
SHARD="packages/snapshot/out/$N/proofs/$(printf '%s' "$HOLDER" | cut -c3-4 | tr 'A-F' 'a-f').json"
CAP="$(jq -er --arg a "$HOLDER" '.[$a].cap' "$SHARD")"
PROOF="$(jq -ec --arg a "$HOLDER" '.[$a].proof' "$SHARD" | tr -d '"')"
AMT=<valor pequeno em wei, menor que CAP>
ETH_RPC_URL="$RPC_A" cast send 0xbB97e381F1d1e94ffa2A5844F6875e6146981009 "approve(address,uint256)" "$MIG" "$AMT" --ledger --from "$HOLDER"
ETH_RPC_URL="$RPC_A" cast send "$MIG" "claim(uint256,uint256,bytes32[])" "$CAP" "$AMT" "$PROOF" --ledger --from "$HOLDER"
```

O `approve` é do valor exato, nunca ilimitado. Se o holder não estiver no caminho de derivação padrão da Ledger, acrescente `--mnemonic-derivation-path` aos dois `cast send`.

**Checagem de saída:**

12a:

- O `CheckLive` do sub-passo 1 termina com código 0 e imprime `CheckLive OK minterGranted true`.
- Depois do saque de teste, a diferença `B1 − B0` imprime exatamente `1000000000000000000` e o saldo do cofre imprime `1199999999000000000000000000` (mais só se alguém doou ao cofre). A partir daqui o `CheckLive` reverte `VaultBalanceMismatch` de propósito: não é falha (veja "Em caso de problema").
- Os dois provedores imprimem `0xC1AB0c708aA638aD492D99383217C033f0eeaB95`, igual a `$BENEFICIARY` e a `jq -r .beneficiary packages/contracts/deployments/1.json`. Se o destino mudou antes da trava, imprimem o endereço novo registrado em "Beneficiary final", igual a `$BENEFICIARY` (a diferença para o `deployments/1.json` é esperada só nesse caso).
- Os dois `cast code` imprimem `0x` (uma EOA). Código `0xef0100…` é uma delegação EIP-7702: STOP e decida na governança antes de qualquer trava.
- `isBlocked` imprime `false`.
- O dono da chave do beneficiary confirma por escrito, por um canal separado, que controla a chave. Só então a trava.
- Depois da trava, `beneficiaryLocked()` imprime `true`, o log mostra o beneficiary e `beneficiary()` continua o mesmo.
- No sub-passo 4, o `for` imprime `IGUAL` duas vezes, tanto depois do `NONCE` quanto imediatamente antes do envio. Um `DIFERENTE` ou um `for` que não imprimiu nada: STOP, nunca trave.
- Qualquer diferença antes da trava: STOP, nunca trave.

12b:

- `ETH_RPC_URL="$RPC_A" cast call "$MIG" "claimed(address)(uint256)" "$HOLDER"` imprime `AMT` (o primeiro número da linha).
- `ETH_RPC_URL="$RPC_A" cast call "$WBX" "balanceOf(address)(uint256)" "$HOLDER"` também imprime `AMT` (o primeiro número da linha).
- Claim revertido: STOP e investigue antes da publicação.

| Etapa | Tx ou saída | Quem | Quando (UTC) |
|-------|-------------|------|--------------|
| 12a.1 CheckLive | ____ | ____ | ____ |
| 12a.2 saque de teste | ____ | ____ | ____ |
| 12a.3 reconferência RPC_A / RPC_B | ____ | ____ | ____ |
| 12a.4 trava | ____ | ____ | ____ |

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____  Beneficiary final (só se mudou antes da trava): ____

### Passo 13 — Publicação do dApp

**Objetivo:** publicar o dApp de migração só depois do Passo 11 e do gate do cofre (Passo 12a) (antes do grant todo claim falha na simulação, o que parece um site quebrado e abre espaço para clones de phishing), com proteção contra clickjacking e chaves restritas à origem.

**Comando:**

```sh
VITE_REOWN_PROJECT_ID="$REOWN_PROJECT_ID" VITE_RPC_URL="$SITE_RPC_URL" pnpm --filter @wibx/web build:mainnet
```

Publique `apps/web/dist` só por HTTPS, com o header HTTP `Content-Security-Policy: frame-ancestors 'none'` configurado no host. Uma meta tag não consegue definir `frame-ancestors` (nota em `apps/web/src/inputs.ts`), por isso o header é do host. O `VITE_RPC_URL` vai inteiro para o bundle público: use uma chave do provedor restrita à origem do site, nunca a do archive RPC. Recomendado: restringir também o projectId do Reown à origem do site no painel do Reown Cloud.

**Checagem de saída:**

- O build termina com código 0. O `build:mainnet` falha sem `packages/contracts/deployments/1.json`, sem `VITE_REOWN_PROJECT_ID` ou sem um `VITE_RPC_URL` https.
- O Passo 11 tem sign-off com `CheckLive OK minterGranted true`.
- O Passo 12 tem o sign-off do 12a com a trava executada (`beneficiaryLocked()` imprimiu `true`).
- `curl -sI "$SITE_URL" | grep -i 'frame-ancestors'` mostra a linha `content-security-policy:` com `frame-ancestors 'none'`.
- Uma pessoa abre o site publicado e confirma que a checagem de root aparece como OK e que os endereços de WBX, Migrator e token antigo mostrados são iguais aos de `packages/contracts/deployments/1.json`. O modal do AppKit abre com a lista de carteiras e o pareamento WalletConnect funciona.
- Header ausente ou endereço diferente: tire o site do ar e STOP.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

### Passo 14 — Anúncio e claim do MB

**Objetivo:** publicar o anúncio de launch com os endereços oficiais completos e acompanhar o claim do Mercado Bitcoin (Cold 1, cerca de 43,6% do supply do token antigo em N).

**Comando:**

```sh
jq -r '.wbx, .migrator, .reserveVault, .oldToken, .safe, .root, .snapshotBlock' packages/contracts/deployments/1.json
```

Preencha os placeholders `{{…}}` da "Parte B" de `docs/launch/ANNOUNCEMENT.md` com esses valores, completos (`{{VAULT}}` é um deles), no texto a publicar (pt-BR e en), e mais a URL do site. Publique nos canais oficiais da WiBX. O MB começa o claim do Cold 1 conforme `docs/launch/MB-CHECKLIST.md`: primeiro um claim de teste pequeno, depois o restante.

**Checagem de saída:**

- O texto publicado contém os sete valores acima, inteiros e iguais nas duas línguas, e nenhum `{{`.
- Antes do claim do MB, os quatro comandos do item 9 de `docs/launch/MB-CHECKLIST.md` passam de novo: os dois `cast nonce 0x4261cDfEA93118677c04f880380d9b86b79C9b6a` (em N e agora) imprimem o mesmo número, e `ETH_RPC_URL="$RPC_A" cast code 0x4261cDfEA93118677c04f880380d9b86b79C9b6a` imprime `0x` com `--block "$N"` e sem ele. Código `0xef0100…` (delegação EIP-7702): STOP.
- O claim de teste do MB confirma: `ETH_RPC_URL="$RPC_A" cast call "$MIG" "claimed(address)(uint256)" 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00` imprime (no primeiro número da linha) o valor do teste e, depois do restante, o cap da folha do Cold 1.
- Claims reais por um Safe{Wallet} e por uma carteira EIP-5792 confirmam no dApp.

**Sign-off:** Quem: ____  Quando (UTC): ____  Commit/Tx: ____

## Em caso de problema

Esta seção não é um passo: vale a qualquer momento depois do Passo 11.

- **Parada de emergência:** `blockAccount(migrator)` enviado pelo caminho privado de `docs/launch/SAFE-SIGNING.md` (calldata: `cast calldata "blockAccount(address)" "$MIG"`). Com o Migrator bloqueado, todo claim reverte de forma atômica: o `_update` de `packages/contracts/src/WBX.sol` recusa o mint porque o Migrator é o `_msgSender()`, e a queima no token antigo é desfeita junto. Confira com `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"`, que imprime `true`.
- **Retomar:** `unblockAccount(migrator)`, pelo mesmo caminho privado. Depois, `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"` imprime `false` e `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$(cast keccak MINTER_ROLE)" "$MIG"` imprime `true`.
- **O `CheckLive` vale só no go-live (Passos 10 e 11 e o início do Passo 12a).** Ele exige o saldo exato da tesouraria no Safe, que qualquer `transfer` do catálogo muda, lê todos os logs desde o `deployBlock`, um intervalo que só cresce, e exige o cofre intacto: depois do saque de teste, de uma troca de destino, da trava ou de um passo de troca de dono ele reverte de propósito (`VaultBalanceMismatch`, `VaultWrongBeneficiary`, `VaultBeneficiaryLocked`, `VaultWrongOwner`/`VaultPendingOwner`). Depois disso, as checagens são as chamadas diretas acima (`hasRole`, `isBlocked`) e, no cofre, leituras diretas, cada uma com `ETH_RPC_URL="$MEU_RPC"`: `owner()(address)`, `pendingOwner()(address)`, `beneficiary()(address)` e `beneficiaryLocked()(bool)` em `"$VAULT"`, e `balanceOf(address)(uint256)` de `"$VAULT"` no WBX. Nunca o `CheckLive`: uma falha dele nessa fase não diz nada, e aprender a ignorá-la é o risco.
- **Freio de emergência do cofre:** `blockAccount(vault)` enviado pelo Safe da tesouraria (`$SAFE`, dono do `BLOCKLISTER_ROLE`) pelo caminho privado de `docs/launch/SAFE-SIGNING.md` (calldata: `cast calldata "blockAccount(address)" "$VAULT"`). Com o cofre bloqueado, todo `withdraw` reverte (`AccountBlocked`). Confira com `ETH_RPC_URL="$MEU_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$VAULT"`, que imprime `true`. Para retomar, `unblockAccount(vault)` pelo mesmo caminho; depois o mesmo comando imprime `false`.
- **Nunca `destroyBlackFunds(vault)`:** proibido por política (`docs/launch/GOVERNANCE.md`, seção "Cofre de reserva"): queimaria o 1,2B do cofre e reabriria essa folga sob o teto de 13,2B.
- **Encerrar a rodada:** `revokeRole(MINTER_ROLE, migrator)`, conforme `docs/launch/GOVERNANCE.md` (rodada 2).
- Nunca proponha essas txs pela UI do Safe{Wallet}: a fila do Safe Transaction Service fica visível antes da execução e permite front-running.
- dApp comprometido ou clone de phishing: tire o site do ar, avise nos canais oficiais com os endereços completos e só republique a partir de um build do Passo 13.

## Pendências humanas

Itens humanos, no mundo real, que este runbook fecha. Nenhum é feito por automação.

| Item | Onde fecha |
|------|------------|
| Deploy real assinado na Ledger e verificação no Etherscan V2 e no Sourcify | Passos 8 e 9 |
| `etherscan_verified` do deploy exercitado com uma `ETHERSCAN_API_KEY` real (ainda não rodado) | Passo 9 |
| Revisão visual das telas publicadas | Passo 13 |
| Modal real do Reown AppKit com projectId | Passo 13 |
| Claims reais por Safe{Wallet} e por carteira EIP-5792 | Passo 14 |
| Criação do Safe do cofre (Safe 1.4.1, 3 owners, threshold 2) e aceite dos signers do cofre | Passo 0, via `docs/launch/GOVERNANCE.md` |
| Sign-off de cada signer (revisão da root e assinatura do grant) | Passos 10 e 11 |
| Saque de teste do cofre, beneficiary reconferido em 2 provedores e `lockBeneficiary` em tx separada | Passo 12 |
| Confirmações escritas do MB (carteiras do incidente, Cold 1, congelamento, claim) | Passos 0, 1, 3 e 14, via `docs/launch/MB-CHECKLIST.md` |
| Desafio assinado pela chave do BCH handler `0x4261cDfEA93118677c04f880380d9b86b79C9b6a` e compromisso escrito de não usá-lo depois de N | Passo 3, via `docs/launch/MB-CHECKLIST.md` |
| Publicação do dApp e do anúncio | Passos 13 e 14 |
