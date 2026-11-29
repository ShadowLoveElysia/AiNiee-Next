import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { ApiClient } from './client';

interface ModelsJob {
  job_id: string;
  status: 'running' | 'stopping' | 'completed' | 'failed' | 'stopped';
  running: boolean;
  result: { models?: unknown } | null;
}
interface ModelsRun {
  key: string;
  controller: AbortController;
  jobId?: string;
  closed: boolean;
  terminal: boolean;
  stopRequested: boolean;
}
interface ModelsResult { key: string; models: string[]; error: string; loaded: boolean }

function pollDelay(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 500);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function useProviderModels(api: ApiClient, providerId: string, profile: string | undefined, revision: string | undefined, active = true) {
  const key = JSON.stringify([providerId, profile, revision]);
  const current = useRef({ key, active }); current.current = { key, active };
  const mounted = useRef(true);
  const run = useRef<ModelsRun | undefined>(undefined);
  const [loadingKey, setLoadingKey] = useState('');
  const [result, setResult] = useState<ModelsResult>({ key: '', models: [], error: '', loaded: false });
  const relevant = (request: ModelsRun) => mounted.current && current.current.key === request.key && current.current.active;
  const stop = useCallback(async (request: ModelsRun) => {
    if (!request.jobId || request.terminal || request.stopRequested) return;
    request.stopRequested = true;
    try {
      await api.request<ModelsJob>(`/jobs/${encodeURIComponent(request.jobId)}/stop`, { method: 'POST', timeout: 5000 });
    } catch {
      if (mounted.current && current.current.key === request.key && (!run.current || run.current === request)) {
        setResult((previous) => ({ ...previous, key: request.key, error: t('gui.providers.modelsStopFailed') }));
      }
    }
  }, [api]);
  const cancel = useCallback((request: ModelsRun) => {
    request.closed = true; request.controller.abort();
    void stop(request);
    if (run.current === request) run.current = undefined;
  }, [stop]);

  useEffect(() => {
    setLoadingKey('');
    return () => { if (run.current) cancel(run.current); };
  }, [key, active, cancel]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (run.current) cancel(run.current); };
  }, [cancel]);

  const loadModels = useCallback(async (): Promise<string[] | undefined> => {
    if (!active || !providerId || !profile || !revision || run.current) return;
    const request: ModelsRun = { key, controller: new AbortController(), closed: false, terminal: false, stopRequested: false };
    run.current = request; setLoadingKey(key);
    setResult((previous) => ({ key, models: previous.key === key ? previous.models : [], error: '', loaded: false }));
    const timeout = setTimeout(() => {
      if (relevant(request)) setResult((previous) => ({ ...previous, key, error: t('gui.providers.modelsFailed') }));
      cancel(request);
      if (mounted.current && current.current.key === key) setLoadingKey('');
    }, 60000);
    try {
      // Obtain the receipt even after leaving the page so only this job can be stopped.
      let job = await api.request<ModelsJob>('/system/platforms/models', {
        method: 'POST', body: { platform: providerId, confirmed: true }, timeout: 15000,
      });
      request.jobId = job.job_id;
      request.terminal = !job.running;
      if (!job.job_id) throw new Error('Missing model discovery job');
      if (request.closed || !relevant(request)) { cancel(request); return; }
      while (job.running) {
        await pollDelay(request.controller.signal);
        job = await api.request<ModelsJob>(`/jobs/${encodeURIComponent(request.jobId)}`, { signal: request.controller.signal, timeout: 15000 });
        request.terminal = !job.running;
        if (request.closed || !relevant(request)) { cancel(request); return; }
      }
      if (job.status !== 'completed' || !Array.isArray(job.result?.models)) throw new Error('Model discovery failed');
      const models = [...new Set(job.result.models.filter((model): model is string => typeof model === 'string' && model.trim().length > 0))];
      setResult({ key, models, error: '', loaded: true }); return models;
    } catch {
      if (!request.closed && relevant(request)) setResult((previous) => ({ ...previous, key, error: t('gui.providers.modelsFailed') }));
      if (!request.terminal) await stop(request);
      return;
    } finally {
      clearTimeout(timeout);
      if (run.current === request) { run.current = undefined; if (mounted.current) setLoadingKey(''); }
    }
  }, [active, api, providerId, profile, revision, key, cancel, stop]);

  return { models: result.key === key ? result.models : [], error: result.key === key ? result.error : '',
    loaded: result.key === key && result.loaded, loading: loadingKey === key && active, loadModels };
}
