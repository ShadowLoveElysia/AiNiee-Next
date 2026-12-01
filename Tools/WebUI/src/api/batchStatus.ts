import { useCallback, useEffect, useState } from 'react';
import { ApiClient, errorMessage } from './client';
import { pollDelay } from './taskSnapshot';

export interface BatchMetrics {
  workloadReady: boolean;
  progress: number;
  tpm: number;
  rpm: number;
  configuredConcurrency: number;
  successfulRequests: number;
  failedRequests: number;
  completedWork: number;
  totalWork: number;
  totalTokens: number;
}

export interface BatchBookStatus {
  childId: string;
  name: string;
  inputPath: string;
  status: string;
  phase: string;
  error: string;
  outputPath: string;
  metrics: BatchMetrics;
  volume?: number;
  series?: string;
  startedAt?: number;
  finishedAt?: number;
  stages: { phase: string; status: string; completed: number; total: number; successes: number; failures: number; tokens: number }[];
  history: { timestamp: number; phase: string; status: string; message: string }[];
}

export interface BatchStatus {
  taskId: string;
  status: string;
  running: boolean;
  elapsedSeconds: number | null;
  metrics: BatchMetrics;
  books: BatchBookStatus[];
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function number(...values: unknown[]): number {
  const value = values.find((item) => typeof item === 'number' && Number.isFinite(item));
  return Math.max(0, typeof value === 'number' ? value : 0);
}

function text(...values: unknown[]): string {
  return values.find((item): item is string => typeof item === 'string') || '';
}

export function normalizeBatchMetrics(value: unknown): BatchMetrics {
  const data = record(value);
  const completedWork = number(data.completed_work, data.work_completed, data.completedProgress);
  const totalWork = number(data.total_work, data.work_total, data.totalProgress);
  const percentage = typeof data.progress === 'number' && Number.isFinite(data.progress) ? data.progress
    : typeof data.progress_percent === 'number' && Number.isFinite(data.progress_percent) ? data.progress_percent
      : totalWork > 0 ? completedWork / totalWork * 100 : 0;
  return {
    workloadReady: data.workload_ready !== false,
    progress: Math.min(100, percentage),
    tpm: number(data.tpm, data.tokens_per_minute),
    rpm: number(data.rpm, data.requests_per_minute),
    configuredConcurrency: number(data.configured_concurrency, data.configuredConcurrency, data.concurrency),
    successfulRequests: number(data.successful_requests, data.success_requests, data.successfulRequests),
    failedRequests: number(data.failed_requests, data.failure_requests, data.error_requests, data.failedRequests),
    completedWork, totalWork,
    totalTokens: number(data.total_tokens, data.cumulative_tokens, data.totalTokens),
  };
}

export function normalizeBatchBook(value: unknown): BatchBookStatus {
  const data = record(value);
  const spec = record(data.spec);
  return {
    childId: text(data.child_id, data.book_id, data.id),
    name: text(data.name, data.filename, data.input_path, spec.input_path),
    inputPath: text(data.input_path, spec.input_path),
    status: text(data.status) || 'pending',
    phase: text(data.phase, data.stage),
    error: text(data.error, data.error_summary, data.message),
    outputPath: text(data.output_path, spec.output_path),
    metrics: normalizeBatchMetrics(data.stats ?? data.metrics ?? data),
    volume: typeof data.volume === 'number' ? data.volume : undefined,
    series: text(data.series),
    startedAt: typeof data.started_at === 'number' ? data.started_at : undefined,
    finishedAt: typeof data.finished_at === 'number' ? data.finished_at : undefined,
    stages: Array.isArray(data.stages) ? data.stages.map(value => { const stage = record(value); return {
      phase: text(stage.phase), status: text(stage.status), completed: number(stage.work_completed), total: number(stage.work_total),
      successes: number(stage.success_requests), failures: number(stage.error_requests), tokens: number(stage.token),
    }; }) : [],
    history: Array.isArray(data.history) ? data.history.map(value => { const event = record(value); return {
      timestamp: number(event.timestamp), phase: text(event.phase), status: text(event.status), message: text(event.message),
    }; }) : [],
  };
}

export function normalizeBatchStatus(value: unknown): BatchStatus {
  const outer = record(value);
  const data = record(outer.batch ?? value);
  const rawBooks = data.children ?? data.books;
  const books = Array.isArray(rawBooks) ? rawBooks.map(normalizeBatchBook).filter((book) => book.childId) : [];
  const status = text(data.status, outer.status) || 'starting';
  const elapsed = data.elapsed_time ?? data.elapsed_seconds;
  return { taskId: text(data.task_id, data.parent_task_id, outer.task_id), status,
    running: typeof data.running === 'boolean' ? data.running : !isBatchTerminal(status),
    elapsedSeconds: typeof elapsed === 'number' && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null,
    metrics: normalizeBatchMetrics(data.stats ?? data.metrics ?? data), books };
}

export function isBatchTerminal(status: string): boolean {
  return ['completed', 'succeeded', 'success', 'partial_failed', 'partial_failure', 'partial', 'failed', 'error', 'stopped', 'cancelled', 'interrupted'].includes(status);
}

export function isBatchBookRunning(book: BatchBookStatus): boolean {
  return ['running', 'starting', 'preparing', 'translating', 'polishing', 'processing', 'stopping'].includes(book.status);
}

export function isBatchTask(value: unknown): boolean {
  const data = record(value);
  const detail = record(data.execution_detail);
  return data.is_batch === true || data.task_type === 'batch' || !!data.batch || detail.is_batch === true || !!detail.batch;
}

export function isBatchResumable(status: string): boolean {
  return ['stopped', 'cancelled', 'interrupted', 'failed', 'error', 'partial', 'partial_failed', 'partial_failure'].includes(status);
}

export function useBatchStatus(api: ApiClient, taskId: string | null, childId: string | null, active = true) {
  const [state, setState] = useState<{ snapshot?: BatchStatus; child?: BatchBookStatus; error: string; refreshing: boolean }>({ error: '', refreshing: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setState((previous) => previous.snapshot?.taskId === taskId
      ? { ...previous, error: '', refreshing: !!taskId && active }
      : { error: '', refreshing: !!taskId && active });
    if (!taskId || !active) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let failures = 0;
    let running = true;
    const poll = async () => {
      if (signal.aborted || inFlight) return;
      inFlight = true;
      try {
        const raw = await api.request<unknown>(`/task/batch/${encodeURIComponent(taskId)}`, { signal });
        const snapshot = normalizeBatchStatus(raw);
        let child: BatchBookStatus | undefined;
        if (childId && snapshot.books.some((book) => book.childId === childId && isBatchBookRunning(book))) {
          child = normalizeBatchBook(await api.request<unknown>(`/task/batch/${encodeURIComponent(taskId)}/children/${encodeURIComponent(childId)}`, { signal }));
        }
        if (signal.aborted) return;
        running = snapshot.running;
        failures = 0;
        setState({ snapshot, child, error: '', refreshing: false });
      } catch (failure) {
        if (signal.aborted) return;
        failures++;
        setState((previous) => ({ ...previous, error: errorMessage(failure), refreshing: false }));
      } finally {
        inFlight = false;
        if (!signal.aborted) timer = setTimeout(() => void poll(), pollDelay(running, document.hidden, failures));
      }
    };
    const visibility = () => { if (!inFlight) { clearTimeout(timer); timer = setTimeout(() => void poll(), document.hidden ? 15000 : 0); } };
    document.addEventListener('visibilitychange', visibility);
    void poll();
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', visibility); };
  }, [api, taskId, childId, active, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, retry };
}
