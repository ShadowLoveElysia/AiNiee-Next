import { useEffect, useState } from 'react';
import type { ApiClient } from './client';
import type { LiveEvent } from './liveContracts';

type Caption = Pick<LiveEvent, 'seq' | 'translated_text'> & { type: 'caption' | 'partial' };
type Connection = 'connecting' | 'online' | 'reconnecting';

interface Frame {
  session_id: string | null;
  running: boolean;
  reset: boolean;
  events: Caption[];
}

interface View {
  sessionId: string | null;
  running: boolean;
  history: Caption[];
  draft?: Caption;
  seq: number;
}

const empty: View = { sessionId: null, running: false, history: [], seq: -1 };
const historyLimit = 24;

function readFrame(message: string): Frame {
  const frame = JSON.parse(message) as Frame;
  if (!frame || (frame.session_id !== null && typeof frame.session_id !== 'string') ||
      typeof frame.running !== 'boolean' || typeof frame.reset !== 'boolean' || !Array.isArray(frame.events)) {
    throw new Error('Invalid live caption frame');
  }
  return frame;
}

function applyFrame(previous: View, frame: Frame): View {
  const current = frame.reset || previous.sessionId !== frame.session_id ? empty : previous;
  const history = [...current.history];
  let { draft, seq } = current;
  for (const event of frame.events) {
    if (!event || !Number.isSafeInteger(event.seq) || event.seq <= seq ||
        typeof event.translated_text !== 'string' || !event.translated_text.trim()) continue;
    if (event.type === 'caption') {
      history.push(event);
      draft = undefined;
    } else if (event.type === 'partial') {
      draft = event;
    }
    seq = event.seq;
  }
  return { sessionId: frame.session_id, running: frame.running, history: history.slice(-historyLimit), draft, seq };
}

export function useLivePrompter(api: ApiClient) {
  const [view, setView] = useState(empty);
  const [connection, setConnection] = useState<Connection>('connecting');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let stream: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let lastEventId = '';
    let failures = 0;
    let opening = false;

    function scheduleReconnect() {
      clearTimeout(retry);
      setConnection('reconnecting');
      const delay = 500 * 2 ** Math.min(failures++, 4);
      retry = setTimeout(() => void connect(), delay);
    }

    async function connect() {
      if (signal.aborted || opening) return;
      clearTimeout(retry);
      const previous = stream;
      stream = undefined;
      if (previous) setConnection('reconnecting');
      previous?.close();
      opening = true;
      try {
        // Authenticate before opening a stream and after session expiry.
        await api.request('/system/runtime', { signal, timeout: 5000 });
        if (signal.aborted) return;
        const query = lastEventId ? `?last_event_id=${encodeURIComponent(lastEventId)}` : '';
        const current = new EventSource(`/api/media/sessions/live/stream${query}`);
        stream = current;
        current.onmessage = (message) => {
          if (signal.aborted || stream !== current) return;
          try {
            const frame = readFrame(message.data);
            setView((previous) => applyFrame(previous, frame));
            setConnection('online');
            lastEventId = message.lastEventId;
            failures = 0;
          } catch {
            current.close();
            scheduleReconnect();
          }
        };
        current.onerror = () => {
          if (signal.aborted || stream !== current) return;
          setConnection('reconnecting');
          // A closed stream can be an expired session. The next request can renew it.
          if (current.readyState === EventSource.CLOSED) scheduleReconnect();
        };
      } catch {
        if (!signal.aborted) scheduleReconnect();
      } finally {
        opening = false;
      }
    }

    function resume() {
      if (document.visibilityState === 'visible') void connect();
    }

    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    void connect();
    return () => {
      controller.abort();
      stream?.close();
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [api]);

  return { ...view, connection };
}
