import { ApiClient, errorMessage } from './client';
import { t } from '../i18n';
import type { QueueItem, RuntimeIdentity, SystemMode, TaskStatus } from './contracts';
import { mergeSnapshot, pollDelay, sameRun, type TaskSnapshot } from './taskSnapshot';
import { rememberTaskSnapshot } from './sessionTasks';

export interface TasksState {
  queue?: QueueItem[];
  snapshot?: TaskSnapshot;
  mode?: SystemMode['mode'];
  queueError: string;
  statusError: string;
  modeError: string;
  refreshing: boolean;
}

interface TaskStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): TasksState;
  retry(): void;
}

const stores = new WeakMap<ApiClient, TaskStore>();

// One observer per API owner keeps background diagnostics and the task page in sync.
export function taskStore(api: ApiClient): TaskStore {
  const existing = stores.get(api);
  if (existing) return existing;
  let state: TasksState = { queueError: '', statusError: '', modeError: '', refreshing: true };
  const listeners = new Set<() => void>();
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let visibility: (() => void) | undefined;
  const update = (changes: Partial<TasksState>) => {
    state = { ...state, ...changes };
    listeners.forEach((listener) => listener());
  };
  const stop = () => {
    controller?.abort(); controller = undefined;
    clearTimeout(timer);
    if (visibility) document.removeEventListener('visibilitychange', visibility);
    visibility = undefined;
  };
  const start = () => {
    if (controller) return;
    const current = new AbortController(); controller = current;
    const signal = current.signal;
    let inFlight = false;
    let failures = 0;
    const poll = async () => {
      if (signal.aborted || inFlight) return;
      clearTimeout(timer); inFlight = true;
      let failed = false;
      let identity: RuntimeIdentity | undefined;
      try {
        const mode = await api.request<SystemMode>('/system/mode', { signal });
        if (signal.aborted) return;
        update({ mode: mode.mode, modeError: '' });
      } catch (failure) {
        if (signal.aborted) return;
        failed = true; update({ modeError: errorMessage(failure) });
      }
      try {
        identity = await api.request<RuntimeIdentity>('/system/runtime', { signal });
        const previous = state.snapshot;
        const changedRuntime = previous && (previous.runtime.runtime_id !== identity.runtime_id || previous.runtime.workspace_id !== identity.workspace_id);
        const cursors = changedRuntime ? undefined : previous?.status.cursors;
        const query = new URLSearchParams({ log_cursor: String(cursors?.logs || 0) });
        if (cursors?.chart) query.set('chart_cursor', String(cursors.chart));
        if (cursors?.comparison) query.set('comparison_cursor', String(cursors.comparison));
        let status = await api.request<TaskStatus>(`/task/status?${query}`, { signal });
        if (previous && !sameRun(previous, identity, status) && (cursors?.logs || cursors?.chart || cursors?.comparison)) {
          status = await api.request<TaskStatus>('/task/status?log_cursor=0', { signal });
        }
        if (signal.aborted) return;
        const snapshot = mergeSnapshot(previous, identity, status);
        rememberTaskSnapshot(api, snapshot);
        update({ snapshot, statusError: '', ...(changedRuntime ? { queueError: t('gui.common.runtimeChanged') } : {}) });
      } catch (failure) {
        if (signal.aborted) return;
        failed = true; update({ statusError: errorMessage(failure) });
      }
      try {
        if (!identity) throw new Error(t('gui.common.queueRefreshFailed'));
        const queue = await api.request<QueueItem[]>('/queue', { signal });
        if (!signal.aborted) update({ queue, queueError: '' });
      } catch (failure) {
        if (signal.aborted) return;
        failed = true; update({ queueError: errorMessage(failure) });
      } finally {
        inFlight = false;
        failures = failed ? failures + 1 : 0;
        if (!signal.aborted) {
          update({ refreshing: false });
          timer = setTimeout(() => void poll(), pollDelay(state.snapshot?.status.running || false, document.hidden, failures));
        }
      }
    };
    visibility = () => {
      if (inFlight) return;
      clearTimeout(timer); timer = setTimeout(() => void poll(), document.hidden ? 15000 : 0);
    };
    document.addEventListener('visibilitychange', visibility);
    void poll();
  };
  const store: TaskStore = {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener); start();
      return () => { listeners.delete(listener); if (!listeners.size) stop(); };
    },
    retry: () => { stop(); update({ refreshing: true }); if (listeners.size) start(); },
  };
  stores.set(api, store);
  return store;
}
