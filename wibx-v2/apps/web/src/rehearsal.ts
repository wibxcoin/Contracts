// The rehearsal's content: one list of steps per wallet, with every screen. MetaMask walks the page and its own windows;
// a Ledger or Trezor list is what happens on that device (the page and MetaMask parts are the MetaMask list). The device
// screens are in English, so `screen` (their own words) is the alt text in both languages.
import type { Key } from './i18n.ts';
import type { SafeKey } from './components/ui.tsx';
import type { WalletId } from './wallets.ts';

export type Request = 'approve' | 'claim';
type Note = readonly [tone: 'info' | 'ok' | 'warn', title: Key, body: Key];
type DeviceShot = readonly [file: string, screen: string, caption: Key];
export type Step = {
  title: Key;
  safe: SafeKey;
  request?: Request; // the wallet request this step rehearses: "Ver este passo no ensaio" opens at the first one
  body?: Key;
  notes?: readonly Note[];
  page?: readonly [file: string, alt: Key];
  metamask?: readonly [file: string, alt: Key, vars?: Record<string, string>];
  device?: readonly DeviceShot[];
};

const MM = { wallet: 'MetaMask' };
const ADDRESS: Note = ['ok', 'reh.check', 'reh.address'];
const ZERO: Note = ['info', 'reh.normal', 'dev.zeroEth'];

export const REHEARSAL: Record<WalletId, readonly Step[]> = {
  metamask: [
    { title: 'reh.1.title', safe: 'safe.readOnly', body: 'reh.1.body', page: ['01-inicio', 'reh.1.alt'] },
    { title: 'reh.2.title', safe: 'safe.readOnly', body: 'reh.2.body', notes: [['info', 'reh.normal', 'reh.2.normal']], metamask: ['conectar', 'reh.2.alt'] },
    { title: 'reh.3.title', safe: 'safe.unsent', body: 'reh.3.body' },
    { title: 'reh.4.title', safe: 'safe.unsigned', body: 'reh.4.body', notes: [['ok', 'reh.check', 'reh.4.check'], ['info', 'reh.normal', 'reh.4.normal']], page: ['02-painel-aprovar', 'reh.4.alt'] },
    { title: 'reh.5.title', safe: 'safe.confirm', request: 'approve', notes: [['info', 'reh.normal', 'reh.5.normal'], ['ok', 'reh.check', 'reh.5.check'], ADDRESS], metamask: ['aprovar', 'preview.altApprove', MM] },
    { title: 'reh.6.title', safe: 'safe.unsigned', body: 'reh.6.body', page: ['03-passo1-concluido', 'reh.6.alt'] },
    { title: 'reh.7.title', safe: 'safe.unsigned', body: 'reh.7.body', notes: [['warn', 'reh.warn', 'reh.7.warn']], page: ['04-painel-migrar', 'reh.7.alt'] },
    { title: 'reh.8.title', safe: 'safe.final', request: 'claim', notes: [['info', 'reh.normal', 'reh.8.normal'], ['ok', 'reh.check', 'reh.8.check'], ADDRESS], metamask: ['migrar', 'preview.altClaim', MM] },
    { title: 'reh.9.title', safe: 'safe.confirm', body: 'reh.9.body', notes: [['ok', 'success.heading', 'reh.9.done']], page: ['05-concluido', 'reh.9.altPage'], metamask: ['adicionar-token', 'reh.9.alt'] },
  ],
  'ledger-nano': [
    { title: 'nano.1.title', safe: 'safe.unsigned', body: 'nano.1.body', device: [['01-home', 'Ethereum app is ready', 'cap.home']] },
    {
      title: 'nano.2.title', safe: 'safe.unsigned', body: 'nano.2.body', notes: [['info', 'dev.why', 'nano.2.why']],
      device: [['10-settings', 'App settings', 'cap.settings'], ['11-settings-blind-off', 'Blind signing Disabled', 'cap.off'], ['12-settings-blind-on', 'Blind signing Enabled', 'cap.on'], ['09-claim-blind-off', 'Blind signing must be enabled in settings', 'cap.forgot']],
    },
    { title: 'nano.3.title', safe: 'safe.readOnly', body: 'nano.3.body' },
    {
      title: 'nano.4.title', safe: 'safe.confirm', request: 'approve', body: 'nano.4.body', notes: [ADDRESS],
      device: [['02-approve', 'Review transaction to approve ERC20 token', 'cap.start'], ['04-approve', 'Approve 1000 WBX', 'cap.amount'], ['05-approve', 'Approve to: the Migrator address', 'cap.address'], ['06-approve', 'Max fees', 'cap.fee'], ['07-approve', 'Sign transaction', 'cap.both']],
    },
    { title: 'nano.5.title', safe: 'safe.unsent', body: 'nano.5.body' },
    {
      title: 'nano.6.title', safe: 'safe.final', request: 'claim', notes: [['info', 'reh.normal', 'nano.6.normal'], ADDRESS],
      device: [['13-claim-warning', 'Blind signing ahead', 'cap.bothGo'], ['16-claim', 'To: the Migrator address', 'cap.address'], ['17-claim', 'Max fees', 'cap.fee'], ['18-claim', 'Tx hash', 'cap.hash'], ['20-claim', 'Accept risk and sign transaction', 'cap.both']],
    },
    { title: 'dev.done.title', safe: 'safe.confirm', body: 'nano.7.body', notes: [['ok', 'success.heading', 'nano.7.done']] },
  ],
  'ledger-flex': [
    {
      title: 'flex.1.title', safe: 'safe.unsigned', body: 'flex.1.body', notes: [['info', 'cap.forgot', 'flex.1.forgot']],
      device: [['01-home', 'Ethereum app', 'cap.gear'], ['02-settings-blind-off', 'Blind signing off', 'cap.offTouch'], ['08-settings-blind-on', 'Blind signing on', 'cap.onTouch'], ['07-claim-blind-off', 'This transaction cannot be clear-signed', 'cap.forgot']],
    },
    {
      title: 'flex.2.title', safe: 'safe.confirm', request: 'approve', notes: [ADDRESS],
      device: [['03-approve', 'Review transaction', 'cap.swipe'], ['04-approve', 'Approve 1000 WBX, Approve to: the Migrator address', 'cap.amountAddress'], ['05-approve', 'Max fees', 'cap.fee'], ['06-approve', 'Hold to sign', 'cap.hold']],
    },
    { title: 'flex.3.title', safe: 'safe.unsent', request: 'claim', notes: [['warn', 'reh.warn', 'flex.3.warn']], device: [['09-claim-warning', 'Blind signing ahead', 'cap.accept']] },
    {
      title: 'flex.4.title', safe: 'safe.final', request: 'claim', notes: [ADDRESS],
      device: [['11-claim', 'To: the Migrator address', 'cap.address'], ['12-claim', 'Transaction hash', 'cap.hash'], ['13-claim', 'Hold to sign', 'cap.hold']],
    },
    { title: 'dev.done.title', safe: 'safe.confirm', notes: [['ok', 'success.heading', 'flex.5.done']] },
  ],
  'trezor-safe3': [
    {
      title: 'trezor.approve', safe: 'safe.confirm', request: 'approve', body: 'safe3.setup', notes: [ADDRESS],
      device: [['aprovar-1', 'Token approval', 'cap.start'], ['aprovar-2-endereco', 'Approve to: the Migrator address', 'cap.address'], ['aprovar-3-valor', 'Amount allowance', 'cap.amount'], ['aprovar-5-segure', 'Summary, hold to confirm', 'cap.holdButton']],
    },
    {
      title: 'safe3.2.title', safe: 'safe.unsent', request: 'claim', body: 'safe3.2.body', notes: [['info', 'reh.normal', 'safe3.2.normal']],
      device: [['migrar-1-dados', 'Data 36 / 580 bytes', 'cap.dataFirst'], ['migrar-2-dados-fim', 'Data 580 / 580 bytes', 'cap.dataLast']],
    },
    { title: 'safe3.3.title', safe: 'safe.final', request: 'claim', notes: [ZERO, ADDRESS], device: [['migrar-3-contrato', 'Contract address: the Migrator address', 'cap.address'], ['migrar-4-valor', 'Amount 0 Wei ETH', 'cap.holdButton']] },
    { title: 'dev.done.title', safe: 'safe.confirm', notes: [['ok', 'success.heading', 'trezor.done']] },
  ],
  'trezor-safe5': [
    {
      title: 'trezor.approve', safe: 'safe.confirm', request: 'approve', body: 'safe5.setup', notes: [ADDRESS],
      device: [['aprovar-1', 'Token approval', 'cap.start'], ['aprovar-2-endereco', 'Approve to: the Migrator address', 'cap.address'], ['aprovar-3-valor', 'Amount allowance', 'cap.amount'], ['aprovar-4-taxa', 'Summary', 'cap.holdSign']],
    },
    {
      title: 'safe5.2.title', safe: 'safe.final', request: 'claim', notes: [ZERO, ADDRESS],
      device: [['migrar-1-dados', 'Data, 580 bytes', 'cap.dataTap'], ['migrar-2-contrato', 'Contract address: the Migrator address', 'cap.address'], ['migrar-3-valor', 'Amount 0 Wei ETH', 'cap.holdSign'], ['assinado', 'Transaction signed', 'cap.signed']],
    },
    { title: 'dev.done.title', safe: 'safe.confirm', notes: [['ok', 'success.heading', 'trezor.done']] },
  ],
};

// Where the rehearsal opens for a wallet: at its first step of that request, else at the beginning.
export const stepAt = (wallet: WalletId, request?: Request) => (request ? REHEARSAL[wallet].findIndex((s) => s.request === request) : 0);

// "Se algo der errado": [question, answer].
export const TROUBLE: readonly (readonly [Key, Key])[] = [
  ['err.rejected.title', 'err.rejected.body'],
  ['trouble.eth', 'trouble.ethBody'],
  ['err.disconnected.title', 'trouble.disconnectedBody'],
  ['err.wrongNetwork.title', 'trouble.networkBody'],
  ['trouble.blind', 'trouble.blindBody'],
  ['trouble.closed', 'trouble.closedBody'],
  ['trouble.missing', 'trouble.missingBody'],
];
