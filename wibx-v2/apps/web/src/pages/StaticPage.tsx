// Shell of the wallet-free pages (/verificar/, the pre-launch page): the language state (pt-BR on every load, never
// persisted), <html lang> and the title, the TopBar without a connect button, the content column, and the footer.
// Never imports wallet.ts or build.ts: no wallet layer and no chain reads on these pages.
import { useEffect, useState, type ReactNode } from 'react';
import { TopBar } from '../components/TopBar.tsx';
import { BookmarkInvite, Footer } from '../components/Trust.tsx';
import { documentLang, LangContext, type Key, type Lang } from '../i18n.ts';

export function StaticPage({ title, fork, links, children }: { title: Key; fork?: boolean; links?: Parameters<typeof Footer>[0]['links']; children: ReactNode }) {
  const [lang, setLang] = useState<Lang>('pt-BR');
  useEffect(() => documentLang(lang, title), [lang, title]);
  return (
    <LangContext.Provider value={lang}>
      <TopBar lang={lang} onLang={setLang} fork={fork} />
      <div className="app">
        <BookmarkInvite />
        <main className="screen">{children}</main>
      </div>
      <Footer links={links} />
    </LangContext.Provider>
  );
}
