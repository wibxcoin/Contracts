// The wallets the training and the comparison can show: five models, whose screens (docs/guia-migracao/img, served at
// /guia/img/) are in rehearsal.ts, and `other` (Trust, Safe and the rest), which has written guidance only. Display
// only: the choice never affects what is sent to the wallet.
import type { Key } from './i18n.ts';
import { GUIDE_IMG } from './site.ts';

export type WalletId = 'metamask' | 'ledger-nano' | 'ledger-flex' | 'trezor-safe3' | 'trezor-safe5' | 'other';
export type Brand = 'MetaMask' | 'Ledger' | 'Trezor' | 'other';
export type Wallet = { id: WalletId; brand: Brand; model: string; kind: Key };

export const guideImg = (path: string) => `${GUIDE_IMG}${path}`;

export const WALLETS: readonly Wallet[] = [
  { id: 'metamask', brand: 'MetaMask', model: '', kind: 'wallet.extension' },
  { id: 'ledger-nano', brand: 'Ledger', model: 'Nano S Plus / Nano X', kind: 'wallet.buttons' },
  { id: 'ledger-flex', brand: 'Ledger', model: 'Flex / Stax', kind: 'wallet.touch' },
  { id: 'trezor-safe3', brand: 'Trezor', model: 'Safe 3', kind: 'wallet.buttons' },
  { id: 'trezor-safe5', brand: 'Trezor', model: 'Safe 5', kind: 'wallet.touch' },
  { id: 'other', brand: 'other', model: '', kind: 'wallet.otherKind' },
];

export const BRANDS: readonly Brand[] = ['MetaMask', 'Ledger', 'Trezor', 'other'];
export const walletOf = (id: WalletId): Wallet => WALLETS.find((w) => w.id === id)!;
export const modelsOf = (brand: Brand): Wallet[] => WALLETS.filter((w) => w.brand === brand);
export const isDevice = (id: WalletId) => modelsOf(walletOf(id).brand).length > 1;
export const logoOf = (brand: Brand) => guideImg(`logos/${brand.toLowerCase()}.svg`);
export const brandName = (brand: Brand, tr: (k: Key) => string) => (brand === 'other' ? tr('wallet.other') : brand);
export const walletName = (id: WalletId, tr: (k: Key) => string) => `${brandName(walletOf(id).brand, tr)} ${walletOf(id).model}`.trim();
