// Entry of /verificar/ (verificar/index.html): VerifyPage into #root. No wagmi provider: the page reads no chain.
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { VerifyPage } from './VerifyPage.tsx';

createRoot(document.getElementById('root')!).render(<VerifyPage />);
