import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './appearance/bootstrap';
import './workbench.css';
import { App } from './App';
import { DiagnosticRootBoundary } from './components/DiagnosticRootBoundary';
import { readPreferences } from './appearance/preferences';
import { DEFAULT_LOCALE, setLocale } from './i18n';

async function start() {
  try { await setLocale(readPreferences().language); }
  catch { await setLocale(DEFAULT_LOCALE); }
  createRoot(document.getElementById('root')!).render(<StrictMode><DiagnosticRootBoundary><App /></DiagnosticRootBoundary></StrictMode>);
}
void start().catch(() => { const fallback = document.getElementById('startup-fallback'); if (fallback) fallback.hidden = false; });
