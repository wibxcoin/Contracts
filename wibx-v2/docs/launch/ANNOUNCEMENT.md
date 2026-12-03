# Anti-phishing announcement — WiBX 2.0

This document holds the ready-to-publish text of the migration announcement, in English (`en`). WiBX chooses the channels. MB publishes the same text on its own channels, on the calendar of item 6 of `docs/launch/MB-CHECKLIST.md`. WiBX reviews the wording before publishing.

The announcement has two parts:

- **Part A**, published in Step 2 of `docs/launch/RUNBOOK.md`, when N is agreed with MB. The operator fills in `{{N}}`, `{{N_DATE}}` and `{{OFFICIAL_CHANNELS}}`.
- **Part B**, published in Step 18 of the runbook. The operator fills in the other placeholders with the output of `jq -r '.wbx, .migrator, .reserveVault, .oldToken, .safe, .root, .snapshotBlock' packages/contracts/deployments/1.json`, with the full addresses, and `{{SITE_URL}}` with the URL of the official site.

The `{{…}}` placeholders are filled in **only in the text to publish**, never in this file. The published text has no `{{` at all, and any translation carries exactly the same values. The CI (`packages/snapshot/src/docs.test.ts`) checks that the `en` section has both parts and the legacy token address.

## en

### Part A — Advance notice (before block N)

**WiBX (WBX) migration to WiBX 2.0**

- Only old WBX balances at Ethereum block **{{N}}**, expected on **{{N_DATE}}**, count. Old WBX bought or received after that block does not increase what you can migrate: each address migrates at most its balance at that block.
- Keep your old WBX at the same address until you migrate: the migration burns the old WBX from the same address that held the balance at block {{N}}.
- The official addresses of the new token and of the migration contract will be published **only** on {{OFFICIAL_CHANNELS}}. Any other address, site or profile is fake.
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
