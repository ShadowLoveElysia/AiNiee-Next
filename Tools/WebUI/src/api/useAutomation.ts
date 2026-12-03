import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient, errorMessage } from './client';
import { t } from '../i18n';
import type { SystemMode } from './contracts';
import type { AutomationLog, AutomationRun, AutomationSchedule, AutomationStatus, AutomationWatchRule } from './automationContracts';

interface AutomationData {
  mode: SystemMode;
  status: AutomationStatus;
  schedules: AutomationSchedule[];
  rules: AutomationWatchRule[];
  runs: { runs: AutomationRun[] };
  logs: { scheduler: AutomationLog[]; watch: AutomationLog[] };
}
const paths: Record<keyof AutomationData, string> = {
  mode: '/system/mode', status: '/automation/status', schedules: '/automation/scheduler/tasks',
  rules: '/automation/watch/rules', runs: '/automation/runs?limit=50', logs: '/automation/logs?limit=100',
};
type ReadErrors = Partial<Record<keyof AutomationData, string>>;

export function useAutomation(api: ApiClient, active: boolean) {
  const [data, setData] = useState<Partial<AutomationData>>({});
  const [errors, setErrors] = useState<ReadErrors>({});
  const [refreshing, setRefreshing] = useState(true);
  const [pending, setPending] = useState('');
  const [actionError, setActionError] = useState('');
  const [revision, setRevision] = useState(0);
  const pollRequest = useRef<AbortController | null>(null);
  const actionRequest = useRef<AbortController | null>(null);
  const reload = useCallback(() => {
    pollRequest.current?.abort();
    setRefreshing(true);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!active || pending) return;
    const controller = new AbortController();
    pollRequest.current = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let failures = 0;
    setRefreshing(true);
    const poll = async () => {
      if (controller.signal.aborted || inFlight) return;
      clearTimeout(timer);
      inFlight = true;
      const nextData: Partial<AutomationData> = {};
      const nextErrors: ReadErrors = {};
      await Promise.all((Object.keys(paths) as (keyof AutomationData)[]).map(async <K extends keyof AutomationData>(key: K) => {
        try { nextData[key] = await api.request<AutomationData[K]>(paths[key], { signal: controller.signal }); }
        catch (failure) { nextErrors[key] = errorMessage(failure); }
      }));
      inFlight = false;
      if (controller.signal.aborted) return;
      setData((previous) => ({ ...previous, ...nextData }));
      setErrors(nextErrors);
      setRefreshing(false);
      failures = Object.keys(nextErrors).length ? failures + 1 : 0;
      timer = setTimeout(() => void poll(), document.hidden ? 15000 : Math.min(30000, 4000 * (failures + 1)));
    };
    const visibility = () => {
      if (!inFlight) { clearTimeout(timer); timer = setTimeout(() => void poll(), document.hidden ? 15000 : 0); }
    };
    document.addEventListener('visibilitychange', visibility);
    void poll();
    return () => {
      controller.abort(); clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [api, active, revision, pending]);
  useEffect(() => () => actionRequest.current?.abort(), []);

  const stale = refreshing || !data.status || !data.mode || !!(errors.status || errors.mode);
  const disabled = !active || stale || data.mode?.mode !== 'full' || !!pending;
  const perform = async (path: string, body?: unknown) => {
    if (disabled || actionRequest.current) return false;
    const controller = new AbortController();
    actionRequest.current = controller;
    pollRequest.current?.abort();
    setPending(path); setActionError('');
    try {
      const result = await api.request<{ success?: boolean; message?: string }>(path, { method: 'POST', body, signal: controller.signal, timeout: 30000 });
      controller.signal.throwIfAborted();
      if (result.success === false) throw new Error(result.message || t('gui.errors.operationFailed'));
      return true;
    } catch (failure) {
      if (!controller.signal.aborted) setActionError(errorMessage(failure));
      return false;
    } finally {
      if (!controller.signal.aborted) {
        actionRequest.current = null;
        setPending(''); reload();
      }
    }
  };
  return { data, errors, refreshing, pending, actionError, stale, disabled, reload, perform, clearActionError: () => setActionError('') };
}
