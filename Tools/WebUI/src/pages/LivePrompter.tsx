import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Maximize, Minimize } from 'lucide-react';
import type { ApiClient } from '../api/client';
import { useLivePrompter } from '../api/useLivePrompter';
import { t } from '../i18n';
import './livePrompter.css';

export const LIVE_PROMPTER_HASH = '#/live-prompter';

export function LivePrompter({ api }: { api: ApiClient }) {
  const { sessionId, running, history, draft, seq, connection } = useLivePrompter(api);
  const viewport = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const lastSessionId = useRef<string | null>(null);
  const [following, setFollowing] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const canFullscreen = document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function';
  const title = t('gui.live.prompter.title');

  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · AiNiee-Next`;
    return () => { document.title = previous; };
  }, [title]);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === page.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useLayoutEffect(() => {
    const changed = lastSessionId.current !== sessionId;
    lastSessionId.current = sessionId;
    if (changed) setFollowing(true);
    const element = viewport.current;
    if (element && (following || changed)) element.scrollTop = element.scrollHeight;
  }, [following, seq, sessionId]);

  useEffect(() => {
    const element = viewport.current;
    if (!element || !following) return;
    const observer = new ResizeObserver(() => { element.scrollTop = element.scrollHeight; });
    observer.observe(element);
    return () => observer.disconnect();
  }, [following]);

  const toggleFullscreen = async () => {
    if (!page.current) return;
    setFullscreenFailed(false);
    try {
      if (document.fullscreenElement === page.current) await document.exitFullscreen();
      else await page.current.requestFullscreen();
    } catch {
      setFullscreenFailed(true);
    }
  };

  const status = connection !== 'online' ? connection : running ? 'live' : sessionId ? 'ended' : 'waiting';
  const fullscreenLabel = t(fullscreen ? 'gui.live.prompter.exitFullscreen' : 'gui.live.prompter.fullscreen');
  const currentSeq = draft?.seq ?? history.at(-1)?.seq;

  return <main className="live-prompter" ref={page}>
    <header className="live-prompter-header">
      <h1>{title}</h1>
      {canFullscreen && <button type="button" onClick={() => void toggleFullscreen()} aria-label={fullscreenLabel} title={fullscreenLabel}>
        {fullscreen ? <Minimize size={20} aria-hidden="true" /> : <Maximize size={20} aria-hidden="true" />}
      </button>}
    </header>
    <div className={`live-prompter-viewport${following ? ' is-following' : ''}`} ref={viewport} tabIndex={0} aria-label={t('media_subtitles')} onScroll={(event) => {
      const element = event.currentTarget;
      if (element.scrollHeight - element.scrollTop - element.clientHeight >= 32) setFollowing(false);
    }}>
      <div className="live-prompter-lines">
        {history.map((caption) => <p key={caption.seq} data-caption-seq={caption.seq}
          className={`live-prompter-line${caption.seq === currentSeq ? ' is-current' : ''}`} dir="auto">{caption.translated_text}</p>)}
        {draft && <p className="live-prompter-line is-current" data-caption-seq={draft.seq} dir="auto">{draft.translated_text}</p>}
      </div>
    </div>
    <footer className="live-prompter-footer">
      <span role="status" className={status === 'live' ? 'is-live' : ''}>
        {t(connection === 'online' && fullscreenFailed ? 'gui.live.prompter.fullscreenFailed' : `gui.live.prompter.${status}`)}
      </span>
      {!following && <button type="button" onClick={() => setFollowing(true)}>
        <ArrowDown size={17} aria-hidden="true" />{t('gui.live.prompter.follow')}
      </button>}
    </footer>
  </main>;
}
