// The training: the moments of the chosen wallet (rehearsal.ts), one per screen, with every screen that shows up (test
// values). Nothing here touches a wallet or the chain, and nothing here is green. App keeps the screen it was opened
// from mounted underneath.
import { useT } from '../i18n.ts';
import { MM_ALT, REHEARSAL, type Screen } from '../rehearsal.ts';
import { guideImg, isDevice, walletName, walletOf, type WalletId } from '../wallets.ts';
import { ModeBand } from './Mode.tsx';
import { WalletSwitch } from './WalletChoice.tsx';

function Shot({ file, words, caption, device }: { file: string; words: string; caption?: string; device?: boolean }) {
  return (
    <figure className={device ? 'shot is-device' : 'shot'}>
      <img src={guideImg(`${file}.png`)} alt={words} />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export function Shots({ wallet, screens, numbered = false }: { wallet: WalletId; screens: readonly Screen[]; numbered?: boolean }) {
  const tr = useT();
  const device = isDevice(wallet);
  const touch = walletOf(wallet).kind === 'wallet.touch';
  return (
    <div className={touch ? 'device-shots is-touch' : device ? 'device-shots' : 'shots'}>
      {screens.map(([file, words, caption], i) => (
        <Shot key={file} file={file} device={device} words={words || tr(MM_ALT[file]!)} caption={`${numbered ? `${i + 1}. ` : ''}${tr(caption)}`} />
      ))}
    </div>
  );
}

export function Training({ wallet, moment, onWallet, onMoment, onExit, onDone }: {
  wallet: WalletId;
  moment: number;
  onWallet(w: WalletId): void;
  onMoment(i: number): void;
  onExit(): void;
  onDone(): void;
}) {
  const tr = useT();
  const all = REHEARSAL[wallet];
  // The models have 4 or 5 moments: an index kept from another one never overflows.
  const i = Math.min(moment, all.length - 1);
  const m = all[i]!;
  const next = all[i + 1];
  // A tall MetaMask window leaves room beside it: from 720px its text goes to the right (styles.css).
  const side = !!m.screens && !isDevice(wallet);
  return (
    <div className="page">
      <ModeBand mode="training" onExit={onExit} />
      <div className="screen-head">
        <p className="eyebrow is-training">{tr('train.count', { n: String(i + 1), total: String(all.length), wallet: walletName(wallet, tr) })}</p>
        <h1 key={m.id} className="screen-heading" tabIndex={-1}>
          {tr(`train.${m.id}Title`)}
        </h1>
        <p className="lead">{m.body.map((k) => tr(k)).join(' ')}</p>
      </div>
      <section className={side ? 'training is-side' : 'training'} aria-label={tr('train.screens')}>
        {m.screens && <Shots wallet={wallet} screens={m.screens} numbered={m.screens.length > 1} />}
        <div className="training-text">
          {m.screens && <p className="hint">{tr(isDevice(wallet) ? 'reh.shotDevice' : 'reh.shot')}</p>}
          {!m.screens && m.metamask && <p>{tr('train.quiet')}</p>}
          {m.notes?.map(([title, body]) => (
            <div key={body}>
              <strong>{tr(title)}</strong>
              <p>{tr(body)}</p>
            </div>
          ))}
          {m.metamask && (
            <details className="accordion">
              <summary>{tr('train.metamask')}</summary>
              <Shot file={m.metamask} words={tr(MM_ALT[m.metamask]!)} caption={tr('reh.shot')} />
            </details>
          )}
        </div>
      </section>
      <div className="actions spread">
        <button type="button" className="btn btn-secondary" onClick={() => (i === 0 ? onExit() : onMoment(i - 1))}>
          ← {tr('reh.prev')}
        </button>
        <button type="button" className="btn btn-training" onClick={() => (next ? onMoment(i + 1) : onDone())}>
          {next ? tr('train.next', { moment: tr(`train.${next.id}Short`) }) : tr('train.end')}
        </button>
      </div>
      <WalletSwitch wallet={wallet} onWallet={onWallet} />
      <p className="hint">{tr('reh.testNote')}</p>
    </div>
  );
}
