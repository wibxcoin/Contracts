# Wibx 2.0

[![CI](https://github.com/wibxcoin/Contracts/actions/workflows/wibx-v2.yml/badge.svg?branch=feature/wibx-v2)](https://github.com/wibxcoin/Contracts/actions/workflows/wibx-v2.yml)
[![coverage](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg)](https://codecov.io/gh/wibxcoin/Contracts)
[![coverage contracts](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg?flag=contracts)](https://codecov.io/gh/wibxcoin/Contracts)
[![coverage snapshot](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg?flag=snapshot)](https://codecov.io/gh/wibxcoin/Contracts)
[![coverage web](https://codecov.io/gh/wibxcoin/Contracts/branch/feature/wibx-v2/graph/badge.svg?flag=web)](https://codecov.io/gh/wibxcoin/Contracts)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.38-363636?logo=solidity)](https://soliditylang.org)
[![Foundry](https://img.shields.io/badge/Foundry-1.9.0-orange)](https://getfoundry.sh)
[![OpenZeppelin](https://img.shields.io/badge/OpenZeppelin-5.7.0-4E5EE4?logo=openzeppelin)](https://www.openzeppelin.com/contracts)
[![license](https://img.shields.io/badge/license-MIT-blue)](#licença)

Hard fork do token WiBX (WBX): novo ERC-20 (OpenZeppelin v5) com bloqueio de fraude e um `Migrator` que troca o token antigo 1:1 via Merkle tree de snapshot.

## Visão geral

O Wibx 2.0 é um hard fork do token WiBX (WBX) na Ethereum mainnet. São três contratos novos:

- `WBX`: ERC-20 em OpenZeppelin v5 (com `ERC20Permit` e `ERC20Capped`), mais enxuto que o antigo e com uma blocklist contra fraude.
- `Migrator`: troca o WBX antigo pelo novo, 1:1, contra uma Merkle tree gerada de um snapshot da chain. A queima no token antigo e o mint no novo acontecem na mesma transação.
- `ReserveVault`: cofre imutável que guarda a reserva de 1,2B do token novo.

O holder legítimo do snapshot aprova o `Migrator` no token antigo e chama `claim` no dApp (`apps/web`) com a folha e a prova dele. Ele migra exatamente o que tinha, em uma ou mais chamadas, até o limite da folha.

Garantias centrais:

- O supply do token novo nunca passa de 13,2B em nenhum momento: é um teto sobre o supply corrente, não sobre o total já emitido (seção [Supply](#supply)).
- Enquanto estiverem bloqueados, a carteira do hacker e qualquer outro endereço bloqueado não extraem valor: não enviam, não recebem e não migram. O bloqueio é reversível e controlado pelo Safe da tesouraria (modelo de confiança em [Roles e segurança](#roles-e-segurança)).
- Depois do deploy, o deployer não tem papel nem saldo; o controle fica nos Safes.

## Arquitetura

```mermaid
flowchart LR
    OLD["Token antigo (solc 0.5.0)"]
    MIG["Migrator"]
    WBXN["WBX"]
    VAULT["ReserveVault"]
    TSAFE["Safe da tesouraria"]
    VSAFE["Safe do cofre"]
    MIG -->|burnFrom| OLD
    MIG -->|mint com MINTER_ROLE| WBXN
    TSAFE -->|admin, blocklist, destroyer| WBXN
    WBXN -->|mint de 1,2B no constructor| VAULT
    VSAFE -->|owner| VAULT
```

- **WBX** ([`packages/contracts/src/WBX.sol`](packages/contracts/src/WBX.sol)): `ERC20` + `ERC20Permit` + `ERC20Capped` + `AccessControlDefaultAdminRules`. O constructor recebe o Safe da tesouraria, o `ReserveVault`, o total da árvore e a lista inicial de endereços bloqueados; minta a reserva ao cofre e o resto de 12B à tesouraria. Toda transferência passa pela blocklist em `_update`.
- **Migrator** ([`packages/contracts/src/Migrator.sol`](packages/contracts/src/Migrator.sol)): sem admin, sem prazo e sem resgate. O Safe abre uma rodada concedendo o `MINTER_ROLE` e a fecha revogando-o. `claim(cap, amount, proof)` confere a folha `(msg.sender, cap)` contra a raiz, chama `burnFrom` no token antigo e `mint` no novo.
- **ReserveVault** ([`packages/contracts/src/ReserveVault.sol`](packages/contracts/src/ReserveVault.sol)): `Ownable2Step`, sem `receive`, sem `fallback` e sem resgate. Só o dono saca, e sempre para o `beneficiary`.

## Contratos

| Contrato | Rede | Endereço |
|----------|------|----------|
| WBX antigo (solc 0.5.0) | Ethereum mainnet | [`0xbB97e381F1d1e94ffa2A5844F6875e6146981009`](https://etherscan.io/address/0xbB97e381F1d1e94ffa2A5844F6875e6146981009) |
| `WBX` (novo) | Ethereum mainnet | a deployar |
| `Migrator` | Ethereum mainnet | a deployar |
| `ReserveVault` | Ethereum mainnet | a deployar |

Os endereços oficiais dos contratos novos saem de `packages/contracts/deployments/1.json` depois do go-live e são publicados pelo anúncio do [RUNBOOK](docs/launch/RUNBOOK.md) (Passo 14). Até lá, nenhum endereço é oficial: desconfie de qualquer um que apareça antes.

## Roles e segurança

- `DEFAULT_ADMIN_ROLE`: o Safe da tesouraria, por `AccessControlDefaultAdminRules` com atraso de 2 dias na troca de admin (transferência em dois passos). Concede e revoga os outros papéis.
- `MINTER_ROLE`: ninguém no deploy. O Safe concede ao `Migrator` no go-live (Passo 11 do [RUNBOOK](docs/launch/RUNBOOK.md)), a um único `Migrator` por vez.
- `BLOCKLISTER_ROLE`: o Safe. `blockAccount` e `unblockAccount`.
- `DESTROYER_ROLE`: o Safe. `destroyBlackFunds`, só sobre endereços bloqueados.
- Os endereços do incidente são bloqueados desde o constructor (`initiallyBlocked`). Um endereço bloqueado reverte com `AccountBlocked` ao enviar, receber ou ser o `msg.sender` de uma transferência.
- O deployer não recebe papel nem saldo: o constructor concede os papéis ao Safe e minta só para o `ReserveVault` e para o Safe.
- Os contratos são imutáveis: sem proxy e sem upgrade.
- O `claim` é atômico: queima no token antigo e mint no novo na mesma transação, limitado pela folha da árvore e pelo `ERC20Capped`. Se qualquer chamada falha, a transação inteira reverte.
- O `ReserveVault` é `Ownable2Step` e o dono é o Safe do cofre (2-de-3, outro Safe, diferente do da tesouraria). O saque vai só para o `beneficiary`; `lockBeneficiary` trava o destino de forma irreversível, depois do gate do Passo 12 do RUNBOOK. `renounceOwnership` sempre reverte.
- Freio de emergência: o Safe da tesouraria pode chamar `blockAccount` no cofre, e todo saque reverte até o `unblockAccount`. Já `destroyBlackFunds` sobre o cofre é proibido por política: os signers recusam essa transação.

Modelo de confiança: o Safe da tesouraria é o admin e tem `BLOCKLISTER_ROLE` e `DESTROYER_ROLE`. Ele pode bloquear qualquer endereço (não só o do hacker), desbloquear qualquer um (inclusive o do hacker; allowances e permits ainda válidos de antes do bloqueio voltam a valer) e destruir o saldo de qualquer endereço bloqueado com `destroyBlackFunds`. Nenhuma dessas chamadas tem atraso: o atraso de 2 dias vale só para a troca de admin. O contrato também não impede nada disso sobre o `ReserveVault`; a proibição de destruir o saldo do cofre é só política dos signers (veja [GOVERNANCE](docs/launch/GOVERNANCE.md)). Quem confia nas garantias acima confia, portanto, nesse Safe e nos signers dele.

As regras de quem pode cunhar, a rotação de admin e a operação do cofre estão em [GOVERNANCE](docs/launch/GOVERNANCE.md). Cada assinatura segue o procedimento de [SAFE-SIGNING](docs/launch/SAFE-SIGNING.md).

## Supply

`MAX_SUPPLY` é 13,2B e vale como teto do supply total em qualquer momento:

| Parte | Constante | Valor |
|-------|-----------|-------|
| Migração: soma das folhas da árvore mais a tesouraria | `MIGRATION_SUPPLY` | 12B |
| Cofre de reserva, mintado ao `ReserveVault` no constructor | `RESERVE_SUPPLY` | 1,2B |
| Teto | `MAX_SUPPLY` | 13,2B |

A tesouraria recebe `MIGRATION_SUPPLY − treeTotal` no constructor, então folhas mais tesouraria somam exatamente `MIGRATION_SUPPLY`. O teto é garantido pelo `ERC20Capped`, que checa o supply no `_update` de todo mint, inclusive o de qualquer minter futuro.

O teto vale para o supply corrente em cada momento, não para o total já emitido: tokens destruídos por `destroyBlackFunds` liberam espaço, e quem tiver `MINTER_ROLE` pode cunhar esse espaço de novo. Só o Safe da tesouraria concede esse papel (regra em [GOVERNANCE](docs/launch/GOVERNANCE.md)).

## Pré-requisitos

- Node 24 LTS (`.nvmrc`; Node 26 também é aceito pelo `engines`).
- pnpm 12.21.0, fixado em `packageManager`. Qualquer pnpm >= 9.7 troca para essa versão sozinho (ou use `corepack enable`).
- Foundry 1.9.0 estável: `foundryup -i 1.9.0`. Nunca nightly: `pnpm run ci` recusa qualquer outra versão.
- Slither: `uv tool install --python 3.12 slither-analyzer==0.11.6 -c packages/contracts/slither-requirements.txt` (fixa as dependências transitivas; o CI instala o mesmo arquivo com `--require-hashes`).
- Halmos: `uv tool install --python 3.12 halmos==0.3.3 -c packages/contracts/halmos-requirements.txt` (mesmo esquema do Slither; o CI instala o mesmo arquivo com `--require-hashes`).

`foundryup` instala em `~/.foundry/bin` e `uv tool` em `~/.local/bin`. Os dois precisam estar no `PATH`.

## Uso

Todo comando abaixo roda dentro de `wibx-v2/` (no `wibxcoin/Contracts`, faça `cd wibx-v2` antes).

```sh
pnpm install --frozen-lockfile
pnpm exec nx run-many -t build lint test --output-style=static
pnpm exec nx run-many -t coverage --output-style=static
pnpm run ci   # todos os gates em sequência, os mesmos que o workflow wibx-v2.yml divide em jobs
```

O workflow é o [`wibx-v2.yml`](../.github/workflows/wibx-v2.yml).

Targets individuais: `pnpm exec nx run PROJETO:TARGET`.

| Projeto | Targets |
|---------|---------|
| `@wibx/contracts` | `deps`, `build`, `test`, `test:fork`, `lint`, `coverage`, `rehearse` (+ `pnpm --filter @wibx/contracts run slither` e `pnpm --filter @wibx/contracts run halmos`) |
| `@wibx/snapshot` | `build`, `test` |
| `@wibx/web` | `build`, `test`, `e2e` |

### RPC

O `test:fork` (mainnet fork) e os subcomandos on-chain do `@wibx/snapshot` leem o mesmo endpoint: o fork usa `MAINNET_RPC_URL`, senão `ARCHIVE_RPC_URL`; o snapshot usa `ARCHIVE_RPC_URL`. Sem nenhuma (ou vazia), os dois caem no gateway público `https://mainnet.gateway.tenderly.co` (sem SLA). Precisa ser um nó archive. No `ci`, o `test:fork` roda depois do Slither e do Halmos, para uma falha de rede não esconder a análise estática.

### dApp em mainnet (`build:mainnet`)

O build de chain 1 exige `VITE_REOWN_PROJECT_ID` e um `VITE_RPC_URL` `https:`. Esse URL vai inteiro para o bundle público, com path e qualquer chave de API nele: use uma chave restrita por origem (allowlist do domínio do site) no provedor, nunca a chave do archive RPC do CI.

## Gates

- 100% de lines/statements/branches/functions nos três projetos (thresholds do Vitest; no Solidity, o relatório de gaps do `forge coverage` precisa vir vazio).
- `forge lint --deny warnings`.
- Slither: qualquer finding falha.
- Halmos (`test/ReserveVault.halmos.t.sol`): qualquer contraexemplo falha, e o script recusa versão diferente de 0.3.3.

O [`wibx-v2.yml`](../.github/workflows/wibx-v2.yml) roda em push e pull request e divide a verificação em 6 jobs:

| Job | O que roda |
|-----|------------|
| `build-lint-test` | `build`, `lint` e `test` do Nx, os testes de `tools/` e a checagem de drift de `deployments` e `script/config` |
| `coverage` | `coverage` do Nx e os testes de `@wibx/snapshot` e `@wibx/web`; só depois dos gates de 100%, envia os lcov ao Codecov com as flags `contracts`, `snapshot` e `web` |
| `slither` | `pnpm --filter @wibx/contracts run slither` |
| `halmos` | `pnpm --filter @wibx/contracts run halmos` |
| `fork` | `test:fork` e `rehearse` contra a mainnet; lê o secret `MAINNET_RPC_URL` e falha sem ele |
| `e2e` | testes Playwright (Chromium) do dApp contra um fork; lê o secret `MAINNET_RPC_URL` e falha sem ele |

PRs de fork e do Dependabot não recebem secrets, então `fork` e `e2e` falham nelas.

## Deploy

O deploy na mainnet segue o [RUNBOOK](docs/launch/RUNBOOK.md) passo a passo: snapshot e árvore, deploy com Ledger, verificação nos exploradores, grant do `MINTER_ROLE` pelo Safe e anúncio. Não há atalho neste README.

## Documentação

- [RUNBOOK](docs/launch/RUNBOOK.md): o go-live em passos com checagem de saída e sign-off.
- [GOVERNANCE](docs/launch/GOVERNANCE.md): regra do `MINTER_ROLE`, rodada 2, rotação de admin e operação do cofre.
- [SAFE-SIGNING](docs/launch/SAFE-SIGNING.md): como cada signer calcula o hash que assina e o catálogo de operações do Safe.
- [MB-CHECKLIST](docs/launch/MB-CHECKLIST.md): o que a WiBX e o Mercado Bitcoin confirmam por escrito antes e durante o go-live.
- [ANNOUNCEMENT](docs/launch/ANNOUNCEMENT.md): texto do anúncio anti-phishing, em pt-BR e en.

## Layout

- `packages/contracts`: Foundry + Soldeer
- `packages/snapshot`: script Node TS
- `apps/web`: Vite + React
- `docs/launch`: runbook, governança e assinatura no Safe

O Wibx 2.0 vive em `wibx-v2/` do repositório [`wibxcoin/Contracts`](https://github.com/wibxcoin/Contracts), branch `feature/wibx-v2`. A raiz desse repositório guarda o v1 intocado, o workflow `.github/workflows/wibx-v2.yml` e o `codecov.yml`.

Arestas Nx: web → contracts → snapshot.

## Licença

Os contratos em `packages/contracts/src` declaram `SPDX-License-Identifier: MIT`. O [`LICENSE`](../LICENSE) da raiz do `wibxcoin/Contracts` (Apache 2.0) é a licença do repositório. As duas divergem, e a licença final do Wibx 2.0 ainda será decidida pelo dono do repositório. Até lá, o badge de licença reflete só o identificador SPDX dos contratos.
