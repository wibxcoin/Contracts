// Entry of the pre-launch build (soon.html, published as index.html by vite.soon.config.ts): SoonPage into #root.
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { SoonPage } from './SoonPage.tsx';

createRoot(document.getElementById('root')!).render(<SoonPage />);
