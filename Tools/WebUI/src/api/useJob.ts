import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient, ApiError, errorMessage, type RequestDiagnosticContext } from './client';
import { t } from '../i18n';

export interface JobProgress {
  stage: string;
  completed: number;
  total: number | null;
  percent: number | null;
  message: string;
}
export interface Job<T> {
  job_id: string;
  kind?: string;
  status: 'running' | 'stopping' | 'completed' | 'failed' | 'stopped';
  running: boolean;
  result: T | null;
  progress?: JobProgress;
  error?: { code: string; message: string; evidence?: string } | null;
}
interface Run { diagnostic?: RequestDiagnosticContext; key: string; controller: AbortController; jobId?: string; closed: boolean; terminal: boolean; stopping: boolean }

function delay(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 500);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Own the receipt before cancelling, so a late start response cannot orphan a job. */
export function useJob<T>(api: ApiClient, key: string, active = true, { stopOnDispose = true, diagnostic }: { stopOnDispose?: boolean; diagnostic?: RequestDiagnosticContext } = {}) {
  const current = useRef({ key, active }); current.current = { key, active };
  const mounted = useRef(true);
  const run = useRef<Run | undefined>(undefined);
  const receipt = useRef<string | undefined>(undefined);
  const [state, setState] = useState<{ key: string; busy: boolean; job?: Job<T>; error: string }>({ key, busy: false, error: '' });
  const relevant = (request: Run) => mounted.current && current.current.active && current.current.key === request.key;
  const stop = useCallback(async (request: Run) => {
    if (!request.jobId || request.terminal || request.stopping) return;
    request.stopping = true;
    try { await api.request(`/jobs/${encodeURIComponent(request.jobId)}/stop`, { method: 'POST', timeout: 5000 }); }
    catch { request.stopping = false; if (relevant(request)) setState((value) => ({ ...value, error: t('gui.jobs.stopFailed') })); }
  }, [api]);
  const cancel = useCallback(() => {
    const request = run.current;
    if (!request) return;
    request.closed = true; request.controller.abort(); if (stopOnDispose) void stop(request);
    run.current = undefined;
    if (mounted.current) setState((value) => ({ ...value, busy: false }));
  }, [stop, stopOnDispose]);
  useEffect(() => { setState({ key, busy: false, error: '' }); return cancel; }, [key, active, cancel]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; cancel(); }; }, [cancel]);
  const start = async (path: string, body: unknown, timeoutMs = 30 * 60 * 1000, recoverReceipt?: (failure: unknown) => Promise<Job<T>>): Promise<T | undefined> => {
    if (!active || run.current) return;
    const request: Run = { diagnostic, key, controller: new AbortController(), closed: false, terminal: false, stopping: false };
    run.current = request; setState({ key, busy: true, error: '' });
    receipt.current = undefined;
    const timeout = setTimeout(() => {
      if (relevant(request)) setState((value) => ({ ...value, error: t('gui.jobs.timeout') }));
      cancel();
    }, timeoutMs);
    try {
      let job: Job<T>;
      try { job = await api.request<Job<T>>(path, { method: 'POST', body, timeout: 30000, diagnostic: request.diagnostic }); }
      catch (failure) { if (!recoverReceipt) throw failure; job = await recoverReceipt(failure); }
      request.jobId = job.job_id; request.terminal = !job.running;
      receipt.current = job.job_id;
      if (!job.job_id) throw new Error(t('gui.jobs.missingReceipt'));
      if (request.closed || !relevant(request)) { if (stopOnDispose) void stop(request); return; }
      while (job.running) {
        setState({ key, busy: true, job, error: '' });
        await delay(request.controller.signal);
        job = await api.request<Job<T>>(`/jobs/${encodeURIComponent(job.job_id)}`, { signal: request.controller.signal });
        request.terminal = !job.running;
        if (request.closed || !relevant(request)) { if (stopOnDispose) void stop(request); return; }
      }
      if (job.status !== 'completed' || job.result === null) {
        const code = job.error?.code || 'JOB_FAILED';
        const message = job.error?.message || t('gui.jobs.failed');
        if (job.status !== 'stopped') window.dispatchEvent(new CustomEvent('ainiee:job-failure', { detail: {
          code, message, jobId: job.job_id, path, evidence: job.error?.evidence, ...request.diagnostic,
          stage: request.diagnostic?.stage || job.kind || 'job',
        } }));
        throw new ApiError(job.status === 'stopped' ? t('gui.jobs.stopped') : t('gui.jobs.error.' + code, {}, message), 0, [], job.error?.code, 'job');
      }
      setState({ key, busy: false, job, error: '' }); return job.result;
    } catch (failure) {
      if (!request.closed && relevant(request)) setState((value) => ({ ...value, busy: false, error: errorMessage(failure) }));
      if (!request.terminal && stopOnDispose) void stop(request);
    } finally {
      clearTimeout(timeout);
      if (run.current === request) { run.current = undefined; if (mounted.current) setState((value) => ({ ...value, busy: false })); }
    }
  };
  return { busy: state.key === key && active && state.busy, error: state.key === key ? state.error : '',
    job: state.key === key ? state.job : undefined, result: state.key === key ? state.job?.result : undefined, start, cancel,
    stop: () => { if (run.current) void stop(run.current); }, getJobId: () => receipt.current };
}
