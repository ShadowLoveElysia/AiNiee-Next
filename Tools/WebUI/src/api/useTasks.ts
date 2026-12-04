import { useCallback, useSyncExternalStore } from 'react';
import { ApiClient } from './client';
import { taskStore } from './taskStore';

const inactiveSubscription = () => () => {};

export function useTasks(api: ApiClient, active = true) {
  const store = taskStore(api);
  const subscribe = useCallback((listener: () => void) => active ? store.subscribe(listener) : inactiveSubscription(), [store, active]);
  const state = useSyncExternalStore(subscribe, store.getSnapshot);
  return { ...state, retry: store.retry };
}
