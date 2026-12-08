import { useEffect, useRef } from 'react';
import { ApiClient, ApiError } from '../api/client';
import { useTasks } from '../api/useTasks';
import { normalizeBatchStatus } from '../api/batchStatus';
import { useDiagnostics } from '../diagnostics/DiagnosticsProvider';

const localException = /\b(FileNotFoundError|PermissionError|JSONDecodeError|UnicodeDecodeError|UnicodeEncodeError|ModuleNotFoundError|ImportError|AttributeError|TypeError|KeyError|IndexError|PlatformConfigurationError|ValueError|RuntimeError|OSError)\b/;
const upstream = /\b(401|403|429|500|502|503|504)\b|rate.?limit|insufficient.?quota|invalid.?api.?key|connection|timeout|timed out|network|SSL|ECONN|断网|连接失败|限流/i;
const failed = (status: string) => ['failed', 'error', 'partial_failed', 'partial_failure', 'partial'].includes(status);

// Only exception identities leave task logs; source/translation text is never collected here.
export function localExceptionCode(message: string): string | undefined {
  if (upstream.test(message)) return undefined;
  return message.match(localException)?.[1];
}

export function DiagnosticObserver({ api }: { api: ApiClient }) {
  const { report, setRuntime } = useDiagnostics();
  const { snapshot } = useTasks(api);
  const previous = useRef<{ runtime: string; taskId: string | null; status: string; running: boolean } | undefined>(undefined);
  const seenChildren = useRef(new Set<string>());
  useEffect(() => {
    if (!snapshot) return;
    const { runtime, status } = snapshot;
    setRuntime(runtime.runtime_id, runtime.workspace_id);
    const identity = `${runtime.runtime_id}:${runtime.workspace_id}`;
    const before = previous.current;
    previous.current = { runtime: identity, taskId: status.task_id, status: status.status, running: status.running };
    const batch = normalizeBatchStatus(status.batch);
    if (!before || before.runtime !== identity) {
      seenChildren.current = new Set(batch.books.filter((book) => failed(book.status)).map((book) => `${status.task_id}:${book.childId}`));
      return;
    }
    if (before.taskId !== status.task_id) seenChildren.current.clear();
    for (const book of batch.books) {
      const key = `${status.task_id}:${book.childId}`;
      if (!failed(book.status) || seenChildren.current.has(key)) continue;
      seenChildren.current.add(key);
      const code = localExceptionCode(book.error);
      if (code) report({ code, source: 'task', message: code, taskId: status.task_id || undefined, stage: book.phase,
        blocking: false, affectedIds: [book.childId], evidence: [`child:${book.childId}`] });
    }
    const transitioned = before.taskId !== status.task_id || before.running || before.status !== status.status;
    if (status.task_id && !status.running && failed(status.status) && transitioned) {
      const code = status.logs.slice().reverse().filter((log) => log.type === 'error').map((log) => localExceptionCode(log.message)).find(Boolean);
      if (code) report({ code, source: 'task', message: code, taskId: status.task_id, stage: 'task',
        blocking: window.location.hash.startsWith('#/tasks') });
    }
  }, [snapshot, report, setRuntime]);

  useEffect(() => {
    const capture = (error: unknown, stage: string) => {
      if (!(error instanceof Error) || error instanceof ApiError || ['AbortError', 'TimeoutError'].includes(error.name)) return;
      report({ code: error.name || 'FRONTEND_ERROR', source: 'frontend', message: error.stack || error.message,
        stage, blocking: true });
    };
    const onError = (event: ErrorEvent) => {
      if (/^(chrome|moz|safari)-extension:/.test(event.filename)) return;
      capture(event.error, 'browser');
    };
    const onRejection = (event: PromiseRejectionEvent) => capture(event.reason, 'promise');
    const onJob = (event: Event) => {
      const value = (event as CustomEvent<{
        code: string; message: string; jobId: string; taskId?: string; stage?: string; blocking?: boolean; path?: string; evidence?: string;
      }>).detail;
      if (!value || !localExceptionCode(value.code)) return;
      const evidence = [...(value.jobId ? ['job:' + value.jobId] : []),
        ...(value.evidence || '').split(/\r?\n/).filter((line) => line.trim()).slice(-7)];
      report({ code: value.code, source: 'job', message: value.message, path: value.path, taskId: value.taskId,
        stage: value.stage || 'job', blocking: value.blocking || false, evidence });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('ainiee:job-failure', onJob);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('ainiee:job-failure', onJob);
    };
  }, [report]);
  return null;
}
