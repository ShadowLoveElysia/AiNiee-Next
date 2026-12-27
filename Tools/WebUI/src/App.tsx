import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTasks } from './api/useTasks';
import { ApiClient } from './api/client';
import { ApiContext } from './api/ApiContext';
import { applyAnimationPreference, applyTheme, readPreferences, savePreferences, type Preferences, type SidebarMode } from './appearance/preferences';
import { Sidebar, type Page } from './components/Sidebar';
import { PageDeck } from './components/PageDeck';
import { usePageMotion } from './appearance/usePageMotion';
import { PAGE_ORDER, type NavigationGuard } from './appearance/navigation';
import { Settings } from './pages/Settings';
import { Tasks } from './pages/Tasks';
import { ProofreadDesk } from './pages/ProofreadDesk';
import { isProofreadLocation, type CacheNavigationGuard } from './api/cacheEditor';
import { useProofreadPolling } from './api/proofreadRun';
import { Glossary } from './pages/Glossary';
import { ApiSettings } from './pages/ApiSettings';
import { Workspace, type Draft } from './pages/Workspace';
import { browserPlatform, type PlatformAdapter } from './platform/adapter';
import { getLanguageRevision, setLocale, subscribeLanguage, t } from './i18n';
import { Feedback } from './components/Feedback';
import { Notifications } from './components/Notifications';
import { DiagnosticsProvider } from './diagnostics/DiagnosticsProvider';
import { DiagnosticBoundary } from './components/DiagnosticBoundary';
import { DiagnosticObserver } from './components/DiagnosticObserver';
import { Prompts } from './pages/Prompts';
import { Automation } from './pages/Automation';
import { LiveTranslation } from './pages/LiveTranslation';
import { MangaDesk } from './pages/manga/MangaDesk';
import { LIVE_PROMPTER_HASH, LivePrompter } from './pages/LivePrompter';
import { UpdateProvider } from './updates/UpdateProvider';

type Route = Page | 'live-prompter';

function route(): Route {
  if (window.location.hash === LIVE_PROMPTER_HASH) return 'live-prompter';
  if (window.location.hash.startsWith('#/tasks/cache?')) return 'proofread';
  const path = window.location.hash.slice(2).split(/[/?]/)[0];
  if (path === 'settings' && new URLSearchParams(window.location.hash.split('?')[1]).get('section') === 'automation') return 'automation';
  return PAGE_ORDER.find((id) => id === path) ?? 'translate';
}

function cacheTaskId(hash: string): string {
  if (!hash.startsWith('#/tasks/cache?') && !hash.startsWith('#/proofread?')) return '';
  return new URLSearchParams(hash.split('?')[1]).get('task_id') || '';
}

function NavigationLayout({ page, mode, animations, children }: { page: Page; mode: SidebarMode; animations: boolean; children: Record<Page, ReactNode> }) {
  const motion = usePageMotion(page, animations);
  return <>
    <Sidebar page={page} mode={mode} position={motion.position} />
    <main id="main-content" tabIndex={-1}>
      <PageDeck page={page} motion={motion}>{children}</PageDeck>
    </main>
  </>;
}

function DiagnosticHost({ api, children }: { api: ApiClient; children: ReactNode }) {
  const { mode } = useTasks(api);
  return <DiagnosticsProvider api={api} readOnly={mode !== 'full'}>{children}</DiagnosticsProvider>;
}

export function App({ platform = browserPlatform }: { platform?: PlatformAdapter }) {
  useSyncExternalStore(subscribeLanguage, getLanguageRevision);
  const [compactNav, setCompactNav] = useState(false);
  useLayoutEffect(() => {
    const media = window.matchMedia('(max-width: 740px)');
    const resize = () => setCompactNav(media.matches);
    resize();
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const [api] = useState(() => new ApiClient(platform.transport));
  const [page, setPage] = useState<Route>(route);
  useProofreadPolling(api, page !== 'live-prompter');
  const [proofreadLocation, setProofreadLocation] = useState(() => isProofreadLocation(window.location.hash) ? window.location.hash : '#/proofread');
  const rememberedProofreadLocation = useRef(proofreadLocation);
  const cacheId = cacheTaskId(proofreadLocation);
  const cacheNavigationGuard = useRef<CacheNavigationGuard | undefined>(undefined);
  const registerCacheNavigationGuard = useCallback((guard?: CacheNavigationGuard) => { cacheNavigationGuard.current = guard; }, []);
  const apiNavigationGuard = useRef<NavigationGuard | undefined>(undefined);
  const registerApiNavigationGuard = useCallback((guard?: NavigationGuard) => { apiNavigationGuard.current = guard; }, []);
  const [preferences, setPreferences] = useState(() => readPreferences(platform.preferences));
  const [savedQuoteStyle, setSavedQuoteStyle] = useState<boolean>();
  const [storageError, setStorageError] = useState(false);
  const [languageError, setLanguageError] = useState(false);
  const [translation, setTranslation] = useState<Draft>({ taskType: 'translate', profile: '', source: 'auto', target: '', customSource: '', customTarget: '', outputPath: '' });
  const [polishing, setPolishing] = useState<Draft>({ taskType: 'polish', profile: '', source: 'auto', target: '', customSource: '', customTarget: '', outputPath: '' });
  useEffect(() => {
    const onHash = (event: HashChangeEvent) => {
      const previous = new URL(event.oldURL).hash;
      if (isProofreadLocation(previous)) rememberedProofreadLocation.current = previous;
      const target = window.location.hash;
      if (apiNavigationGuard.current && !apiNavigationGuard.current(target)) { setPage('api-settings'); return; }
      if (cacheNavigationGuard.current && !cacheNavigationGuard.current(target)) { setPage('proofread'); return; }
      if (isProofreadLocation(target)) {
        if (target === '#/proofread') window.history.replaceState(null, '', rememberedProofreadLocation.current);
        else if (target !== rememberedProofreadLocation.current) {
          rememberedProofreadLocation.current = target;
          setProofreadLocation(target);
        }
      }
      setPage(route());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    applyTheme(preferences.theme);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const change = () => applyTheme(preferences.theme);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [preferences.theme]);
  useLayoutEffect(() => applyAnimationPreference(preferences.uiAnimations), [preferences.uiAnimations]);
  useEffect(() => {
    void setLocale(preferences.language).then(() => setLanguageError(false)).catch(() => setLanguageError(true));
  }, [preferences.language]);
  useEffect(() => {
    const sync = () => setPreferences(readPreferences(platform.preferences));
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [platform]);
  const update = (changes: Partial<Preferences>) => {
    const next = { ...preferences, ...changes };
    setPreferences(next); setStorageError(!savePreferences(next, platform.preferences));
  };
  if (page === 'live-prompter') return <LivePrompter api={api} />;
  const sidebar = compactNav ? 'auto' : preferences.sidebar;
  return <ApiContext.Provider value={api}><UpdateProvider api={api} platform={platform}><DiagnosticHost api={api}><DiagnosticBoundary scope="application"><DiagnosticObserver api={api} /><Notifications><div className={`app-shell${sidebar === 'fixed' ? ' has-fixed-sidebar' : ''}`}>
    <a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); document.getElementById('main-content')?.focus(); }}>{t('gui.common.skipContent')}</a>
    {languageError && <div className="language-error"><Feedback message={t('gui.common.languageLoadFailed')} retry={() => {
      void setLocale(preferences.language).then(() => setLanguageError(false)).catch(() => setLanguageError(true));
    }} /></div>}
    <NavigationLayout page={page} mode={sidebar} animations={preferences.uiAnimations}>{ {
        translate: <Workspace api={api} kind="translate" active={page === 'translate'} draft={translation} onDraft={setTranslation} />,
        polish: <Workspace api={api} kind="polish" active={page === 'polish'} draft={polishing} onDraft={setPolishing} />,
        live: <LiveTranslation api={api} active={page === 'live'} />,
        manga: <MangaDesk api={api} active={page === 'manga'} preferences={preferences.manga} savedQuoteStyle={savedQuoteStyle}
          savePreferences={manga => update({ manga })} storageError={storageError} />,
        glossary: <Glossary api={api} active={page === 'glossary'} animations={preferences.uiAnimations} />,
        prompts: <Prompts api={api} active={page === 'prompts'} />,
        proofread: <ProofreadDesk api={api} active={page === 'proofread'} taskId={cacheId} location={proofreadLocation} registerNavigationGuard={registerCacheNavigationGuard} />,
        tasks: <Tasks api={api} active={page === 'tasks'} editFileUrl={(task) => `#/proofread?task_id=${encodeURIComponent(task.taskId)}`} />,
        automation: <Automation api={api} active={page === 'automation'} />,
        'api-settings': <ApiSettings api={api} active={page === 'api-settings'} registerNavigationGuard={registerApiNavigationGuard} />,
        settings: <Settings api={api} active={page === 'settings'} preferences={preferences} update={update} storageError={storageError} onQuoteStyleSaved={setSavedQuoteStyle} />,
    } }</NavigationLayout>
  </div></Notifications></DiagnosticBoundary></DiagnosticHost></UpdateProvider></ApiContext.Provider>;
}
