// The wallets the rehearsal and the wallet preview can show: five models, whose screens
// (docs/guia-migracao/img, served at /guia/img/) are shown. `approve` and `claim` are the screens where the Migrator
// address shows. Display only: the choice never affects what is sent to the wallet.
import type { Key } from './i18n.ts';
import { GUIDE_IMG } from './site.ts';

export type WalletId = 'metamask' | 'ledger-nano' | 'ledger-flex' | 'trezor-safe3' | 'trezor-safe5';
export type Brand = 'MetaMask' | 'Ledger' | 'Trezor';
export type Wallet = { id: WalletId; brand: Brand; model: string; kind: Key; approve: string; claim: string };

export const guideImg = (path: string) => `${GUIDE_IMG}${path}`;

export const WALLETS: readonly Wallet[] = [
  { id: 'metamask', brand: 'MetaMask', model: 'MetaMask', kind: 'wallet.extension', approve: 'metamask/aprovar.png', claim: 'metamask/migrar.png' },
  { id: 'ledger-nano', brand: 'Ledger', model: 'Nano S Plus / Nano X', kind: 'wallet.buttons', approve: 'ledger-nano/05-approve.png', claim: 'ledger-nano/16-claim.png' },
  { id: 'ledger-flex', brand: 'Ledger', model: 'Flex / Stax', kind: 'wallet.touch', approve: 'ledger-flex/04-approve.png', claim: 'ledger-flex/11-claim.png' },
  { id: 'trezor-safe3', brand: 'Trezor', model: 'Safe 3', kind: 'wallet.buttons', approve: 'trezor-safe3/aprovar-2-endereco.png', claim: 'trezor-safe3/migrar-3-contrato.png' },
  { id: 'trezor-safe5', brand: 'Trezor', model: 'Safe 5', kind: 'wallet.touch', approve: 'trezor-safe5/aprovar-2-endereco.png', claim: 'trezor-safe5/migrar-2-contrato.png' },
];

export const BRANDS: readonly Brand[] = ['MetaMask', 'Ledger', 'Trezor'];
export const walletOf = (id: WalletId): Wallet => WALLETS.find((w) => w.id === id)!;
export const modelsOf = (brand: Brand): Wallet[] => WALLETS.filter((w) => w.brand === brand);
export const logoOf = (brand: Brand) => guideImg(`logos/${brand.toLowerCase()}.svg`);
// Picking a brand keeps the model already chosen in it, else takes its first one.
export const pickBrand = (brand: Brand, current: WalletId): WalletId => (walletOf(current).brand === brand ? current : modelsOf(brand)[0]!.id);
