import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { AudioLines, BookOpen, BookOpenText, FileCheck2, KeyRound, Languages, ListTodo, PanelsTopLeft, PenLine, Settings2, Workflow } from 'lucide-react';
import { PAGE_ORDER, type Page } from '../appearance/navigation';
import type { SidebarMode } from '../appearance/preferences';

export type { Page } from '../appearance/navigation';
const navigation = {
  translate: { label: 'gui.nav.translate', icon: Languages },
  polish: { label: 'gui.nav.polish', icon: PenLine },
  live: { label: 'gui.live.title', icon: AudioLines },
  manga: { label: 'gui.manga.title', icon: PanelsTopLeft },
  glossary: { label: 'gui.nav.glossary', icon: BookOpen },
  prompts: { label: 'gui.prompts.title', icon: BookOpenText },
  proofread: { label: 'gui.cacheEditor.title', icon: FileCheck2 },
  tasks: { label: 'gui.nav.tasks', icon: ListTodo },
  automation: { label: 'gui.automationRun.title', icon: Workflow },
  'api-settings': { label: 'gui.providers.title', icon: KeyRound },
  settings: { label: 'gui.nav.settings', icon: Settings2 },
} as const;

export function Sidebar({ page, mode, position }: { page: Page; mode: SidebarMode; position: number }) {
  const sidebar = useRef<HTMLElement>(null);
  const keyboardNavigation = useRef(false);
  const [hovered, setHovered] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [touchExpanded, setTouchExpanded] = useState(false);
  const temporaryOpen = hovered || keyboardFocused || touchExpanded;
  const open = mode === 'fixed' || temporaryOpen;
  useEffect(() => {
    const reset = () => {
      keyboardNavigation.current = false;
      setHovered(false);
      setKeyboardFocused(false);
      setTouchExpanded(false);
    };
    reset();
    const onPointerDown = (event: PointerEvent) => {
      keyboardNavigation.current = false;
      setKeyboardFocused(false);
      const inside = sidebar.current?.contains(event.target as Node | null);
      setTouchExpanded(!!inside && event.pointerType === 'touch');
      setHovered(!!inside && event.pointerType !== 'touch');
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      keyboardNavigation.current = true;
      if (sidebar.current?.contains(document.activeElement)) setKeyboardFocused(true);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', reset);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', reset);
    };
  }, [mode]);

  return <aside ref={sidebar} className={`sidebar ${open ? 'is-open' : ''}`} aria-label={t('gui.nav.main')} data-mode={mode}
    onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHovered(true); }}
    onPointerLeave={(event) => { if (event.pointerType !== 'touch') setHovered(false); }}
    onFocusCapture={() => { if (keyboardNavigation.current) setKeyboardFocused(true); }}
    onBlurCapture={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        setKeyboardFocused(false);
        setTouchExpanded(false);
      }
    }}>
    <a className="brand" href="#/translate" aria-label={t('gui.nav.brandTranslate')} title="AiNiee-Next">
      <span className="brand-symbol"><img src="/logo.jpg" alt="AiNiee-Next" /></span>
      <span className="sidebar-label brand-name">AiNiee-Next<span>{t('gui.nav.tagline')}</span></span>
    </a>
    <nav>
      <span className="nav-selection" aria-hidden="true" style={{ transform: `translateY(${position * 54}px)` }} />
      {PAGE_ORDER.map((id) => {
        const { label: labelKey, icon: Icon } = navigation[id];
        const label = t(labelKey);
        return <a key={id} href={`#/${id}`} className={`nav-item ${page === id ? 'active' : ''}`}
          aria-current={page === id ? 'page' : undefined} title={!open ? label : undefined} aria-label={label}>
          <Icon size={20} strokeWidth={1.65} /><span className="sidebar-label">{label}</span>
        </a>;
      })}
    </nav>
  </aside>;
}
