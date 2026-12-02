// A full value (address, root, block) in mono, never truncated (anti-phishing: a shortened address is what lookalike
// addresses are built to match). On chain 1 an address or block links to etherscan.io; on the fork it is plain text.
// `copy` adds a copy button labelled after `label`; the result is announced in a polite live region.
import { useState } from 'react';
import { explorerUrl } from '../build.ts';
import { useT } from '../i18n.ts';

export function CopyButton({ value, label }: { value: string; label: string }) {
  const tr = useT();
  const [done, setDone] = useState(false);
  const copy = () => {
    setDone(false);
    navigator.clipboard.writeText(value).then(
      () => setDone(true),
      () => setDone(false),
    );
  };
  return (
    <>
      <button type="button" className="btn btn-secondary btn-copy" aria-label={tr('copy.aria', { label })} onClick={copy}>
        {tr('copy.button')}
      </button>
      <span className="copy-status" aria-live="polite">
        {done ? tr('copy.done') : ''}
      </span>
    </>
  );
}

export function Value({ chainId, kind, value, text = value, copy }: { chainId: number; kind?: 'address' | 'block'; value: string; text?: string; copy?: string }) {
  const url = kind && explorerUrl(chainId, kind, value);
  const shown = url ? (
    <a className="link mono" href={url} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  ) : (
    <span className="mono">{text}</span>
  );
  return copy ? (
    <span className="value-copy">
      {shown}
      <CopyButton value={value} label={copy} />
    </span>
  ) : (
    shown
  );
}
