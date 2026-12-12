// /verificar/, served by the same build on the same domain. The site address and how to check it, the official
// channels (placeholder for now), the official contract addresses (OfficialAddresses: the same build values as the
// app's OfficialInfo), how to spot a scam, how to report one, and the never-asks block. No wallet, no chain reads.
// The channels are the ones published on wibx.io (site.ts); their links show the full URL, never a shortened one.
import { useId, type ReactNode } from 'react';
import { BUILD } from '../build.ts';
import { OfficialAddresses } from '../components/OfficialAddresses.tsx';
import { NeverAsks } from '../components/Trust.tsx';
import { useT, type Key } from '../i18n.ts';
import { CHANNELS, COMPANY_SITE, CONTACT_URL } from '../site.ts';
import { StaticPage } from './StaticPage.tsx';

const SCAM: Key[] = ['verify.scam.domain', 'verify.scam.secret', 'verify.scam.send', 'verify.scam.approval', 'verify.scam.exchange', 'verify.scam.pressure', 'verify.scam.deadline', 'verify.scam.link'];

function Block({ heading, fold, children }: { heading: Key; fold?: boolean; children: ReactNode }) {
  const tr = useT();
  const id = useId();
  return (
    <section className="card" aria-labelledby={id}>
      {fold ? (
        <details className="fold">
          <summary>
            <h2 id={id}>{tr(heading)}</h2>
          </summary>
          <div>{children}</div>
        </details>
      ) : (
        <>
          <h2 id={id}>{tr(heading)}</h2>
          {children}
        </>
      )}
    </section>
  );
}

function External({ name, url }: { name: string; url: string }) {
  return (
    <li>
      {name}:{' '}
      <a className="link mono" href={url} target="_blank" rel="noopener noreferrer">
        {url}
      </a>
    </li>
  );
}

function Content() {
  const tr = useT();
  return (
    <>
      <h1 className="screen-heading">{tr('verify.heading')}</h1>
      <Block heading="verify.addressHeading">
        <p>{tr('verify.addressBody')}</p>
      </Block>
      <Block heading="verify.channelsHeading">
        <p>{tr('verify.channelsBody')}</p>
        <ul className="bullets">
          <External name={tr('verify.channelSite')} url={COMPANY_SITE} />
          <External name={tr('verify.channelContact')} url={CONTACT_URL} />
          {CHANNELS.map(([name, url]) => (
            <External key={url} name={name} url={url} />
          ))}
        </ul>
        <p className="note">{tr('verify.channelsNote')}</p>
      </Block>
      <Block heading="verify.contractsHeading" fold>
        <p>{tr('verify.contractsBody')}</p>
        <OfficialAddresses />
      </Block>
      <Block heading="verify.scamHeading">
        <ul className="bullets">
          {SCAM.map((k) => (
            <li key={k}>{tr(k)}</li>
          ))}
        </ul>
      </Block>
      <NeverAsks />
      <Block heading="verify.reportHeading">
        <p>{tr('verify.reportBody')}</p>
        <ul className="bullets">
          <External name={tr('verify.channelContact')} url={CONTACT_URL} />
        </ul>
      </Block>
    </>
  );
}

export function VerifyPage() {
  return (
    <StaticPage title="verify.title" fork={BUILD.chainId === 31337} links={['home', 'guide']}>
      <Content />
    </StaticPage>
  );
}
