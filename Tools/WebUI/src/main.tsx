import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './appearance/bootstrap';
import './workbench.css';
import { App } from './App';
import { DiagnosticRootBoundary } from './components/DiagnosticRootBoundary';
import { readPreferences } from './appearance/preferences';
import { DEFAULT_LOCALE, setLocale } from './i18n';
import { DesktopFrame } from './components/DesktopFrame';
import { getPlatformAdapter } from './platform/adapter';

const platform = getPlatformAdapter();
if (platform.environment === 'tauri') document.documentElement.dataset.platform = 'tauri';

async function start() {
  try { await setLocale(readPreferences().language); }
  catch { await setLocale(DEFAULT_LOCALE); }
  createRoot(document.getElementById('root')!).render(<StrictMode><DesktopFrame platform={platform}><DiagnosticRootBoundary><App platform={platform} /></DiagnosticRootBoundary></DesktopFrame></StrictMode>);
}
void start().catch(() => { const fallback = document.getElementById('startup-fallback'); if (fallback) fallback.hidden = false; });
