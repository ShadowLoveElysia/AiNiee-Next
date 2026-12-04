import { useEffect, useSyncExternalStore } from 'react';
import { ApiClient, errorMessage } from './client';

export interface ProofreadRunState {
  run_id?: string; running: boolean; progress: number; total: number;
  error: string | null; completed: boolean; output_path: string | null;
}
interface Snapshot { state?: ProofreadRunState; error: string; pending: boolean }
interface Session {
  snapshot: Snapshot; listeners: Set<() => void>; epoch: number; refresh?: () => void;
}
const sessions = new WeakMap<ApiClient, Session>();
function session(api: ApiClient): Session {
  let value = sessions.get(api);
  if (!value) {
    value = { snapshot: { error: '', pending: false }, listeners: new Set(), epoch: 0 };
    sessions.set(api, value);
  }
  return value;
}
function publish(store: Session, changes: Partial<Snapshot>) {
  store.snapshot = { ...store.snapshot, ...changes };
  store.listeners.forEach((listener) => listener());
}
export function setProofreadMutation(api: ApiClient, pending: boolean) {
  const store = session(api);
  store.epoch++;
  publish(store, { pending });
}
export function rememberProofreadRun(api: ApiClient, state: ProofreadRunState) {
  const store = session(api);
  store.epoch++;
  publish(store, { state, error: '' });
}
export function refreshProofreadRun(api: ApiClient) { session(api).refresh?.(); }
export function useProofreadRun(api: ApiClient) {
  return useSyncExternalStore((listener) => {
    const store = session(api);
    store.listeners.add(listener);
    return () => { store.listeners.delete(listener); };
  }, () => session(api).snapshot);
}

/** The application owns observation; disposing a view never stops the server run. */
export function useProofreadPolling(api: ApiClient, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const store = session(api);
    let closed = false;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      clearTimeout(timer);
      controller?.abort();
      const request = new AbortController(); controller = request;
      const epoch = store.epoch;
      try {
        const state = await api.request<ProofreadRunState>('/proofread/status', { signal: request.signal });
        if (!closed && !request.signal.aborted && epoch === store.epoch) publish(store, { state, error: '' });
      } catch (failure) {
        if (!closed && !request.signal.aborted && epoch === store.epoch) publish(store, { error: errorMessage(failure) });
      } finally {
        if (!closed && controller === request) timer = setTimeout(() => void poll(), store.snapshot.state?.running || store.snapshot.pending ? 1500 : 5000);
      }
    };
    const refresh = () => { void poll(); };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    store.refresh = refresh;
    document.addEventListener('visibilitychange', visible);
    refresh();
    return () => {
      closed = true; controller?.abort(); clearTimeout(timer);
      if (store.refresh === refresh) store.refresh = undefined;
      document.removeEventListener('visibilitychange', visible);
    };
  }, [api, enabled]);
}
