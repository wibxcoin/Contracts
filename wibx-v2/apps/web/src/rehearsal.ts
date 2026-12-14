// The training's content: the moments of the real migration, per wallet model. A device shows its own screens; the
// MetaMask window of that moment is the collapsed `metamask`. The device screens are in English, so `screen` (their own
// words) is the alt text in both languages; the MetaMask ones are described by MM_ALT. `compare` marks the screens the
// person compares with the page: the real confirmations show only those (compareShots). BLIND is the one list of the
// blind-signing steps per Ledger model: the training, the Gate and the claim reminder all show it.
import type { Key } from './i18n.ts';
import type { WalletId } from './wallets.ts';

export type Request = 'approve' | 'claim';
export type MomentId = 'prepare' | 'connect' | Request | 'see';
type Note = readonly [title: Key, body: Key];
export type Screen = readonly [file: string, screen: string, caption: Key, compare?: true];
export type Moment = { id: MomentId; body: readonly Key[]; notes?: readonly Note[]; screens?: readonly Screen[]; metamask?: string };

export const MM_ALT: Record<string, Key> = {
  'metamask/conectar': 'mm.altConnect',
  'metamask/aprovar': 'mm.altApprove',
  'metamask/migrar': 'mm.altClaim',
  'metamask/adicionar-token': 'mm.altAdd',
};

const ADDRESS: Note = ['reh.check', 'reh.address'];
const ZERO: Note = ['reh.normal', 'dev.zeroEth'];
const TO = 'the Migrator address';

const connect = (body: Key): Moment => ({ id: 'connect', body: [body], metamask: 'metamask/conectar' });
const see = (...body: Key[]): Moment => ({ id: 'see', body, metamask: 'metamask/adicionar-token' });

export type LedgerId = 'ledger-nano' | 'ledger-flex';
// The wallets whose blind-signing steps exist: the only narrowing to LedgerId (no casts at the call sites).
export const isLedger = (w: WalletId): w is LedgerId => w in BLIND;
export const BLIND: Record<LedgerId, readonly Screen[]> = {
  'ledger-nano': [
    ['ledger-nano/blind-1-open', 'Ethereum app is ready', 'cap.home'],
    ['ledger-nano/blind-2-settings', 'App settings', 'cap.settings'],
    ['ledger-nano/blind-3-off', 'Blind signing Disabled', 'cap.off'],
    ['ledger-nano/blind-4-on', 'Blind signing Enabled', 'cap.on'],
    ['ledger-nano/blind-5-forgot', 'Blind signing must be enabled in settings', 'cap.forgot'],
  ],
  'ledger-flex': [
    ['ledger-flex/01-home', 'Ethereum app', 'cap.gear'],
    ['ledger-flex/02-settings-blind-off', 'Blind signing off', 'cap.offTouch'],
    ['ledger-flex/08-settings-blind-on', 'Blind signing on', 'cap.onTouch'],
    ['ledger-flex/07-claim-blind-off', 'This transaction cannot be clear-signed', 'cap.forgot'],
  ],
};

export const REHEARSAL: Record<WalletId, readonly Moment[]> = {
  metamask: [
    { id: 'connect', body: ['mm.connect'], notes: [['reh.normal', 'mm.connectNormal']], screens: [['metamask/conectar', '', 'mm.capConnect']] },
    { id: 'approve', body: ['train.approve'], notes: [['reh.normal', 'mm.approveNormal'], ['reh.check', 'mm.approveCheck'], ADDRESS], screens: [['metamask/aprovar', '', 'mm.capApprove', true]] },
    { id: 'claim', body: ['train.claim', 'train.final'], notes: [['reh.normal', 'mm.claimNormal'], ['reh.check', 'mm.claimCheck'], ADDRESS], screens: [['metamask/migrar', '', 'mm.capClaim', true]] },
    { id: 'see', body: ['mm.see'], screens: [['metamask/adicionar-token', '', 'mm.capAdd']] },
  ],
  'ledger-nano': [
    {
      id: 'prepare', body: ['nano.prepare'], notes: [['nano.blind', 'nano.blindBody'], ['dev.why', 'nano.why']],
      screens: BLIND['ledger-nano'],
    },
    connect('ledger.connect'),
    {
      id: 'approve', body: ['nano.approve'], notes: [ADDRESS], metamask: 'metamask/aprovar',
      screens: [
        ['ledger-nano/02-approve', 'Review transaction to approve ERC20 token', 'cap.start'],
        ['ledger-nano/04-approve', 'Approve 1000 WBX', 'cap.amount', true],
        ['ledger-nano/05-approve', `Approve to: ${TO}`, 'cap.address', true],
        ['ledger-nano/06-approve', 'Max fees', 'cap.fee'],
        ['ledger-nano/07-approve', 'Sign transaction', 'cap.both'],
      ],
    },
    {
      id: 'claim', body: ['nano.claim', 'train.final'], notes: [['reh.normal', 'nano.normal'], ADDRESS], metamask: 'metamask/migrar',
      screens: [
        ['ledger-nano/13-claim-warning', 'Blind signing ahead', 'cap.bothGo'],
        ['ledger-nano/16-claim', `To: ${TO}`, 'cap.address', true],
        ['ledger-nano/17-claim', 'Max fees', 'cap.fee'],
        ['ledger-nano/18-claim', 'Tx hash', 'cap.hash'],
        ['ledger-nano/20-claim', 'Accept risk and sign transaction', 'cap.both'],
      ],
    },
    see('dev.see', 'nano.see'),
  ],
  'ledger-flex': [
    {
      id: 'prepare', body: ['flex.prepare'], notes: [['cap.forgot', 'flex.forgot']],
      screens: BLIND['ledger-flex'],
    },
    connect('ledger.connect'),
    {
      id: 'approve', body: ['flex.approve'], notes: [ADDRESS], metamask: 'metamask/aprovar',
      screens: [
        ['ledger-flex/03-approve', 'Review transaction', 'cap.swipe'],
        ['ledger-flex/04-approve', `Approve 1000 WBX, Approve to: ${TO}`, 'cap.amountAddress', true],
        ['ledger-flex/05-approve', 'Max fees', 'cap.fee'],
        ['ledger-flex/06-approve', 'Hold to sign', 'cap.hold'],
      ],
    },
    {
      id: 'claim', body: ['flex.claim', 'train.final'], notes: [['reh.warn', 'flex.warn'], ADDRESS], metamask: 'metamask/migrar',
      screens: [
        ['ledger-flex/09-claim-warning', 'Blind signing ahead', 'cap.accept'],
        ['ledger-flex/11-claim', `To: ${TO}`, 'cap.address', true],
        ['ledger-flex/12-claim', 'Transaction hash', 'cap.hash'],
        ['ledger-flex/13-claim', 'Hold to sign', 'cap.hold'],
      ],
    },
    see('dev.see', 'flex.see'),
  ],
  'trezor-safe3': [
    connect('trezor.connect'),
    {
      id: 'approve', body: ['safe3.approve'], notes: [ADDRESS], metamask: 'metamask/aprovar',
      screens: [
        ['trezor-safe3/aprovar-1', 'Token approval', 'cap.start'],
        ['trezor-safe3/aprovar-2-endereco', `Approve to: ${TO}`, 'cap.address', true],
        ['trezor-safe3/aprovar-3-valor', 'Amount allowance', 'cap.amount', true],
        ['trezor-safe3/aprovar-5-segure', 'Summary, hold to confirm', 'cap.holdButton'],
      ],
    },
    {
      id: 'claim', body: ['safe3.claim', 'train.final'], notes: [['reh.normal', 'safe3.normal'], ZERO, ADDRESS], metamask: 'metamask/migrar',
      screens: [
        ['trezor-safe3/migrar-1-dados', 'Data 36 / 580 bytes', 'cap.dataFirst'],
        ['trezor-safe3/migrar-2-dados-fim', 'Data 580 / 580 bytes', 'cap.dataLast'],
        ['trezor-safe3/migrar-3-contrato', `Contract address: ${TO}`, 'cap.address', true],
        ['trezor-safe3/migrar-4-valor', 'Amount 0 Wei ETH', 'cap.holdButton'],
      ],
    },
    see('dev.see'),
  ],
  'trezor-safe5': [
    connect('trezor.connect'),
    {
      id: 'approve', body: ['safe5.approve'], notes: [ADDRESS], metamask: 'metamask/aprovar',
      screens: [
        ['trezor-safe5/aprovar-1', 'Token approval', 'cap.start'],
        ['trezor-safe5/aprovar-2-endereco', `Approve to: ${TO}`, 'cap.address', true],
        ['trezor-safe5/aprovar-3-valor', 'Amount allowance', 'cap.amount', true],
        ['trezor-safe5/aprovar-4-taxa', 'Summary', 'cap.holdSign'],
      ],
    },
    {
      id: 'claim', body: ['safe5.claim', 'train.final'], notes: [ZERO, ADDRESS], metamask: 'metamask/migrar',
      screens: [
        ['trezor-safe5/migrar-1-dados', 'Data, 580 bytes', 'cap.dataTap'],
        ['trezor-safe5/migrar-2-contrato', `Contract address: ${TO}`, 'cap.address', true],
        ['trezor-safe5/migrar-3-valor', 'Amount 0 Wei ETH', 'cap.holdSign'],
        ['trezor-safe5/assinado', 'Transaction signed', 'cap.signed'],
      ],
    },
    see('dev.see'),
  ],
  other: [
    { id: 'connect', body: ['other.connect'], notes: [['reh.normal', 'other.connectNormal']] },
    { id: 'approve', body: ['train.approve'], notes: [['reh.normal', 'other.approveNormal'], ['reh.check', 'other.approveCheck'], ADDRESS] },
    { id: 'claim', body: ['train.claim', 'train.final'], notes: [['reh.normal', 'other.claimNormal'], ADDRESS] },
    { id: 'see', body: ['dev.see', 'other.see'], notes: [['reh.check', 'other.seeCheck']] },
  ],
};

export const compareShots = (wallet: WalletId, request: Request): readonly Screen[] =>
  REHEARSAL[wallet].find((m) => m.id === request)!.screens?.filter((s) => s[3]) ?? [];

// Help, "Algo deu errado": [question, answer].
export const TROUBLE: readonly (readonly [Key, Key])[] = [
  ['err.rejected.title', 'err.rejected.body'],
  ['trouble.closed', 'trouble.closedBody'],
  ['trouble.eth', 'trouble.ethBody'],
  ['err.disconnected.title', 'trouble.disconnectedBody'],
  ['err.wrongNetwork.title', 'trouble.networkBody'],
  ['trouble.blind', 'trouble.blindBody'],
  ['trouble.missing', 'trouble.missingBody'],
];
