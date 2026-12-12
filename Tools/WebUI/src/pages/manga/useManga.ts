import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ApiClient } from '../../api/client';
import { base, mangaClient, problem, projectPath } from './api';

type Worker = ReturnType<typeof mangaClient>;
type Session = Awaited<ReturnType<Worker['connect']>>;
type Snapshot = Awaited<ReturnType<Worker['load']>>;

// A snapshot plus its own cursor covers the gap between loading the view and subscribing.
function useSnapshot<T extends { snapshot_cursor: string }>(
  active: boolean, path: string, load: (signal: AbortSignal) => Promise<T>, refresh: number,
) {
  const [data, setData] = useState<{ path: string; value: T }>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active || !path) return;
    const abort = new AbortController();
    let events: EventSource | undefined;
    let timer: number | undefined;
    const schedule = (ms: number) => {
      if (abort.signal.aborted || timer !== undefined) return;
      timer = window.setTimeout(() => { timer = undefined; void sync(); }, ms);
    };
    async function sync() {
      events?.close();
      try {
        const value = await load(abort.signal);
        if (abort.signal.aborted) return;
        setData({ path, value });
        setError('');
        events = new EventSource('/api' + path + '/events?after=' + encodeURIComponent(value.snapshot_cursor));
        for (const name of ['project.created', 'project.changed', 'project.removed', 'job.changed', 'stream.reset']) {
          events.addEventListener(name, () => schedule(320));
        }
        events.onerror = () => {
          events?.close();
          schedule(1800);
        };
      } catch (e) {
        if (!abort.signal.aborted) {
          setError(problem(e));
          schedule(12000);
        }
      }
    }
    void sync();
    return () => { abort.abort(); events?.close(); window.clearTimeout(timer); };
  }, [active, path, load, refresh, retry]);
  const reload = useCallback(() => setRetry(n => n + 1), []);
  return { data: data?.path === path ? data.value : undefined, error, reload };
}

export function useManga(api: ApiClient, active: boolean) {
  const worker = useMemo(() => mangaClient(api), [api]);
  const [projectId, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const pending = useRef(false);
  const connect = useCallback(async (signal: AbortSignal) => {
    const session: Session = await worker.connect(signal);
    return { ...session, snapshot_cursor: session.catalog.snapshot_cursor };
  }, [worker]);
  const instance = useSnapshot(active, base, connect, refresh);
  const projects = instance.data?.catalog.projects ?? [];
  const id = projectId || projects[0]?.id || '';
  const load = useCallback(async (signal: AbortSignal) => {
    const snapshot: Snapshot = await worker.load(id, signal);
    return { ...snapshot, snapshot_cursor: snapshot.volume.snapshot_cursor };
  }, [worker, id]);
  const project = useSnapshot(active && !!id, id ? projectPath(id) : '', load, refresh);
  const reload = () => { setError(''); setRefresh(n => n + 1); };
  const perform = async (fn: () => Promise<unknown>) => {
    if (pending.current) return false;
    pending.current = true;
    setError('');
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(problem(e));
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
      project.reload();
    }
  };
  return {
    worker, projects, id, caps: instance.data?.caps, select, reload, refreshCatalog: instance.reload,
    ...project.data, busy, perform, error, clearError: () => setError(''),
    offline: instance.error, loadError: id ? project.error : '',
  };
}
export type Desk = ReturnType<typeof useManga>;
