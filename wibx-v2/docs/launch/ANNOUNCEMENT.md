# Anúncio anti-phishing — WiBX 2.0

Este documento traz o texto pronto do anúncio da migração, em português (`pt-BR`) e em inglês (`en`). A WiBX escolhe os canais. O MB publica o mesmo texto nos canais dele, no calendário do item 6 de `docs/launch/MB-CHECKLIST.md`. A redação é revisada pela WiBX antes de publicar.

O anúncio tem duas partes:

- **Parte A**, publicada no Passo 1 de `docs/launch/RUNBOOK.md`, quando N é combinado com o MB. O operador preenche `{{N}}`, `{{DATA_N}}` e `{{CANAIS_OFICIAIS}}`.
- **Parte B**, publicada no Passo 14 do runbook. O operador preenche os demais placeholders com a saída de `jq -r '.wbx, .migrator, .reserveVault, .oldToken, .safe, .root, .snapshotBlock' packages/contracts/deployments/1.json`, com os endereços inteiros, e `{{SITE_URL}}` com a URL do site oficial.

Os placeholders `{{…}}` são preenchidos **só no texto a publicar**, nunca neste arquivo. O texto publicado não tem nenhum `{{` e as duas línguas trazem exatamente os mesmos valores. O CI (`packages/snapshot/src/docs.test.ts`) garante que as duas seções têm as duas partes, os mesmos endereços e os mesmos placeholders.

## pt-BR

### Parte A — Aviso prévio (antes do bloco N)

**Migração do WiBX (WBX) para o WiBX 2.0**

- Só contam os saldos de WBX antigo no bloco **{{N}}** da Ethereum, previsto para **{{DATA_N}}**. WBX antigo comprado ou recebido depois desse bloco não dá direito ao token novo.
- Mantenha seu WBX antigo no mesmo endereço até migrar: a migração queima o WBX antigo do mesmo endereço que tinha o saldo no bloco {{N}}.
- Os endereços oficiais do token novo e do contrato de migração serão publicados **somente** em {{CANAIS_OFICIAIS}}. Qualquer outro endereço, site ou perfil é falso.
- Clientes do Mercado Bitcoin não precisam fazer nada: o Mercado Bitcoin migra o saldo deles.
- Ninguém da WiBX vai pedir sua chave privada, sua frase de recuperação (seed) ou acesso à sua carteira, nem por mensagem direta, nem por e-mail, nem por telefone.

### Parte B — Lançamento

**A migração do WiBX 2.0 está aberta**

Endereços oficiais, na Ethereum (confira caractere por caractere):

- WBX novo (token): `{{WBX}}`
- Migrator (o contrato que você aprova): `{{MIGRATOR}}`
- WBX antigo (token legado): `0xbB97e381F1d1e94ffa2A5844F6875e6146981009`
- Safe da WiBX (administra o token): `{{SAFE}}`
- Raiz Merkle do snapshot: `{{ROOT}}`
- Bloco do snapshot: `{{N}}`
- Site oficial: {{SITE_URL}}

Como funciona:

- O site pede uma ou duas transações: um `approve` do Migrator `{{MIGRATOR}}` no WBX antigo, **no valor exato** que você vai migrar, e depois o `claim` no Migrator. Carteiras com envio em lote mostram as duas num único pedido. O WBX antigo é queimado e o novo é emitido na mesma transação.
- O site **nunca** pede assinatura de mensagem, frase de recuperação (seed), `permit` nem aprovação ilimitada. Se aparecer qualquer um desses pedidos, feche a página: não é o site oficial. Exceção: os owners de um Safe{Wallet} assinam a própria transação do Safe (o `approve` e o `claim`), nunca uma mensagem pedida pelo site.
- O supply máximo do WBX novo é 13,2B: 12B da migração (holders e tesouraria) e 1,2B num cofre de reserva imutável, `{{VAULT}}`, que só paga um destino fixo. Quem migra recebe exatamente o mesmo saldo de antes.
- Clientes do Mercado Bitcoin não precisam fazer nada.

Proteja-se:

- Confira no Etherscan que o código dos contratos está verificado: https://etherscan.io/address/{{WBX}}#code e https://etherscan.io/address/{{MIGRATOR}}#code.
- Cuidado com tokens falsos com o mesmo nome e com sites parecidos. Só vale o endereço `{{WBX}}`, e só o site {{SITE_URL}}.
- Depois de migrar, revogue aprovações que tenham sobrado para contratos que você não reconhece.

## en

### Part A — Advance notice (before block N)

**WiBX (WBX) migration to WiBX 2.0**

- Only old WBX balances at Ethereum block **{{N}}**, expected on **{{DATA_N}}**, count. Old WBX bought or received after that block does not entitle you to the new token.
- Keep your old WBX at the same address until you migrate: the migration burns the old WBX from the same address that held the balance at block {{N}}.
- The official addresses of the new token and of the migration contract will be published **only** on {{CANAIS_OFICIAIS}}. Any other address, site or profile is fake.
- Mercado Bitcoin customers do not need to do anything: Mercado Bitcoin migrates their balances.
- No one from WiBX will ever ask for your private key, your recovery phrase (seed) or access to your wallet, whether by direct message, e-mail or phone.

### Part B — Launch

**The WiBX 2.0 migration is open**

Official addresses, on Ethereum (check every character):

- New WBX (token): `{{WBX}}`
- Migrator (the contract you approve): `{{MIGRATOR}}`
- Old WBX (legacy token): `0xbB97e381F1d1e94ffa2A5844F6875e6146981009`
- WiBX Safe (administers the token): `{{SAFE}}`
- Snapshot Merkle root: `{{ROOT}}`
- Snapshot block: `{{N}}`
- Official site: {{SITE_URL}}

How it works:

- The site asks for one or two transactions: an `approve` of the Migrator `{{MIGRATOR}}` on the old WBX, **for the exact amount** you are migrating, and then the `claim` on the Migrator. Wallets with batched sending show both as a single request. The old WBX is burned and the new one is minted in the same transaction.
- The site **never** asks for a message signature, a recovery phrase (seed), a `permit` or an unlimited approval. If any of these requests shows up, close the page: it is not the official site. Exception: Safe{Wallet} owners sign the Safe transaction itself (the `approve` and the `claim`), never a message requested by the site.
- The new WBX's maximum supply is 13.2B: 12B from the migration (holders and treasury) and 1.2B in an immutable reserve vault, `{{VAULT}}`, which pays a single fixed destination. Whoever migrates receives exactly the same balance as before.
- Mercado Bitcoin customers do not need to do anything.

Stay safe:

- Check on Etherscan that the contracts' source code is verified: https://etherscan.io/address/{{WBX}}#code and https://etherscan.io/address/{{MIGRATOR}}#code.
- Beware of fake tokens with the same name and of look-alike sites. Only the address `{{WBX}}` is valid, and only the site {{SITE_URL}}.
- After migrating, revoke any leftover approvals to contracts you do not recognize.
