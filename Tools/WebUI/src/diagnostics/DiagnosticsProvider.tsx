import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiClient, ApiError, errorMessage } from '../api/client';
import { getBaseLocale, t } from '../i18n';
import { DiagnosticPanel } from '../components/DiagnosticPanel';
import { DiagnosticBoundary } from '../components/DiagnosticBoundary';
import { DiagnosticNotice } from '../components/DiagnosticNotice';
import { diagnosticBusy, type DiagnosticIncident, type DiagnosticInput, type DiagnosticJob, type DiagnosticMode, type DiagnosticPreferences, type DiagnosticResult } from './contracts';
import { normalizeInput, recordIncident, shouldObserveApiError } from './incidentState';
import { diagnosticId, sanitizeDiagnosticText } from './safety';
import '../components/Diagnostic.css';

interface DiagnosticContextValue {
  incidents: DiagnosticIncident[];
  activeCount: number;
  preferences?: DiagnosticPreferences;
  preferenceError: string;
  report: (input: DiagnosticInput) => string;
  setRuntime: (runtimeId: string, workspaceId: string) => void;
  findIncident: (message: string) => string | undefined;
  openRecent: () => void;
  openIncident: (id: string) => void;
  refreshPreferences: () => Promise<DiagnosticPreferences | undefined>;
  savePreferences: (values: { auto_llm: boolean; platform: string; model: string }, expectedRevision?: string, expectedProfile?: string) => Promise<boolean>;
}
const DiagnosticsContext = createContext<DiagnosticContextValue | null>(null);
export const useOptionalDiagnostics = () => useContext(DiagnosticsContext);
export function useDiagnostics(): DiagnosticContextValue {
  const context = useContext(DiagnosticsContext);
  if (!context) throw new Error('DiagnosticsProvider is unavailable');
  return context;
}

const wait = (signal: AbortSignal, milliseconds: number) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted();
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
  signal.addEventListener('abort', abort, { once: true });
});

export function DiagnosticsProvider({ api, children, readOnly = false }: { api: ApiClient; children: ReactNode; readOnly?: boolean }) {
  const [incidents, setIncidents] = useState<DiagnosticIncident[]>([]);
  const current = useRef<DiagnosticIncident[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [pendingOpen, setPendingOpen] = useState<string>();
  const [preferences, setPreferences] = useState<DiagnosticPreferences>();
  const preferenceRef = useRef<DiagnosticPreferences | undefined>(undefined);
  const [preferenceError, setPreferenceError] = useState('');
  const requests = useRef(new Map<string, AbortController>());
  const stopRequested = useRef(new Set<string>());
  const requestModes = useRef(new Map<string, DiagnosticMode>());
  const runtime = useRef({ runtimeId: '', workspaceId: '' });
  const mounted = useRef(true);
  const trigger = useRef<HTMLElement | null>(null);
  const analyseRef = useRef<((id: string, mode: DiagnosticMode, automatic?: boolean, selection?: { platform: string; model: string }) => Promise<void>) | undefined>(undefined);
  const commit = useCallback((next: DiagnosticIncident[]) => { current.current = next; if (mounted.current) setIncidents(next); }, []);
  const patch = useCallback((id: string, values: Partial<DiagnosticIncident>) => {
    commit(current.current.map((incident) => incident.id === id ? { ...incident, ...values } : incident));
  }, [commit]);
  const openIncident = useCallback((id: string) => {
    if (document.querySelector('dialog[open]:not([data-diagnostic-dialog])')) { setPendingOpen(id); return; }
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPendingOpen(undefined); setSelectedId(id);
  }, []);
  const setRuntime = useCallback((runtimeId: string, workspaceId: string) => {
    const previous = runtime.current;
    if (previous.runtimeId && (previous.runtimeId !== runtimeId || previous.workspaceId !== workspaceId)) {
      requests.current.forEach((controller) => controller.abort()); requests.current.clear();
      commit(current.current.map((item) => ({ ...item, archived: true, stale: true,
        status: diagnosticBusy(item) ? 'disconnected' : item.status })));
      setPendingOpen(undefined);
    }
    runtime.current = { runtimeId, workspaceId };
  }, [commit]);
  const openRecent = useCallback(() => {
    const latest = [...current.current].reverse().find((item) => !item.archived) || current.current.at(-1);
    openIncident(latest?.id || 'empty');
  }, [openIncident]);
  const close = () => {
    setSelectedId(undefined);
    const previous = trigger.current;
    requestAnimationFrame(() => { if (previous?.isConnected) previous.focus(); });
  };
  const refreshPreferences = useCallback(async () => {
    try {
      const value = await api.request<DiagnosticPreferences>('/system/diagnostics/preferences');
      if (!mounted.current) return;
      preferenceRef.current = value; setPreferences(value); setPreferenceError(''); return value;
    } catch (failure) {
      if (mounted.current) setPreferenceError(sanitizeDiagnosticText(errorMessage(failure)));
      return undefined;
    }
  }, [api]);
  const savePreferences = useCallback(async (values: { auto_llm: boolean; platform: string; model: string }, expectedRevision?: string, expectedProfile?: string) => {
    const baseline = preferenceRef.current;
    if (!baseline) return false;
    if (expectedProfile && baseline.profile !== expectedProfile) { setPreferenceError(t('gui.diagnostics.configurationChanged')); return false; }
    try {
      const next = await api.request<DiagnosticPreferences>('/system/diagnostics/preferences', { method: 'PUT',
        body: { auto_llm: values.auto_llm, platform: values.platform || null, model: values.model || null,
          expected_revision: expectedRevision || baseline.revision, confirmed: true } });
      if (!mounted.current) return false;
      preferenceRef.current = next; setPreferences(next); setPreferenceError(''); return true;
    } catch (failure) {
      if (mounted.current) setPreferenceError(sanitizeDiagnosticText(errorMessage(failure)));
      return false;
    }
  }, [api]);

  const pollJob = useCallback(async (id: string, initial: DiagnosticJob, signal: AbortSignal) => {
    let job = initial;
    let failures = 0;
    patch(id, { jobId: job.job_id });
    while (job.running) {
      if (stopRequested.current.has(id)) {
        await api.request('/jobs/' + encodeURIComponent(job.job_id) + '/stop', { method: 'POST', signal });
        stopRequested.current.delete(id);
      }
      await wait(signal, Math.min(15_000, 1200 * 2 ** failures));
      try {
        job = await api.request<DiagnosticJob>('/jobs/' + encodeURIComponent(job.job_id), { signal });
        failures = 0;
      } catch (failure) {
        if (signal.aborted) throw failure;
        failures++;
        if (failures >= 3) {
          patch(id, { status: 'disconnected', error: t('gui.diagnostics.pollInterrupted') });
          return;
        }
      }
    }
    signal.throwIfAborted();
    if (job.status === 'completed' && job.result) {
      patch(id, { status: 'ready', result: job.result, error: '' });
    } else if (job.status === 'stopped') {
      patch(id, { status: 'cancelled', error: '' });
    } else {
      patch(id, { status: 'failed', error: sanitizeDiagnosticText(job.error?.message || t('gui.diagnostics.analysisFailed')) });
    }
  }, [api, patch]);

  const analyse = useCallback(async (id: string, mode: DiagnosticMode, automatic = false, selection?: { platform: string; model: string }) => {
    const incident = current.current.find((item) => item.id === id);
    if (readOnly || !incident || incident.stale || requests.current.has(id)) return;
    const controller = new AbortController();
    requests.current.set(id, controller);
    requestModes.current.set(id, mode);
    const requestId = mode === 'deep' ? incident.requestId && incident.status === 'disconnected' ? incident.requestId : diagnosticId() : undefined;
    stopRequested.current.delete(id);
    patch(id, { status: mode === 'check' ? 'checking' : 'analysing', error: '', receiptMissing: false,
      ...(requestId ? { requestId, jobId: undefined } : {}), ...(automatic ? { automaticAttempted: true } : {}) });
    try {
      const body = {
        error_text: [incident.input.code + ': ' + incident.input.message, ...(incident.input.evidence || [])].join('\n'),
        language: getBaseLocale(), mode, incident_id: incident.id, request_id: requestId,
        task_id: incident.input.taskId, stage: incident.input.stage,
        ...(mode !== 'local' ? { user_note: sanitizeDiagnosticText(incident.userNote, 2000) } : {}),
        confirmed: mode === 'deep' && !automatic, automatic, failed_recheck: automatic && incident.failedRecheck === true,
        ...(!automatic && selection?.platform ? { platform: selection.platform } : {}),
        ...(!automatic && selection?.model ? { model: selection.model } : {}),
      };
      const value = await api.request<DiagnosticResult | DiagnosticJob>('/system/diagnostics/run', { method: 'POST',
        body, signal: controller.signal, timeout: mode === 'deep' ? 30_000 : 15_000 });
      controller.signal.throwIfAborted();
      if ('job_id' in value) await pollJob(id, value, controller.signal);
      else {
        const result = mode === 'check' && incident.result ? { ...incident.result, checks: value.checks,
          available_checks: value.available_checks, verification: value.verification, verification_status: value.verification_status } : value;
        patch(id, { status: 'ready', result, ...(mode === 'local' ? { localResult: value } : {}) });
        const failedRecheck = mode === 'check' && value.checks.some((check) => check.status === 'fail');
        if (failedRecheck) patch(id, { failedRecheck: true });
        if (((mode === 'local' && !value.is_matched) || failedRecheck) && !incident.automaticAttempted) {
          const saved = await refreshPreferences();
          if (saved?.auto_llm && mounted.current) queueMicrotask(() => { void analyseRef.current?.(id, 'deep', true); });
        }
      }
    } catch (failure) {
      if (!controller.signal.aborted) patch(id, { status: mode === 'deep' && requestId ? 'disconnected' : 'failed', error: sanitizeDiagnosticText(errorMessage(failure)) });
    } finally {
      if (requests.current.get(id) === controller) { requests.current.delete(id); requestModes.current.delete(id); }
    }
  }, [api, patch, pollJob, refreshPreferences, readOnly]);
  analyseRef.current = analyse;

  const report = useCallback((raw: DiagnosticInput) => {
    const previousBlocking = current.current.filter((item) => item.input.blocking).map((item) => item.id);
    const recorded = recordIncident(current.current, { ...runtime.current, ...raw });
    commit(recorded.incidents);
    if (recorded.incident.input.blocking && !previousBlocking.includes(recorded.incident.id)) setPendingOpen(recorded.incident.id);
    if (recorded.isNew) {
      if (!readOnly) void analyseRef.current?.(recorded.incident.id, 'local');
    }
    return recorded.incident.id;
  }, [commit, readOnly]);
  const findIncident = useCallback((message: string) => {
    const normalized = normalizeInput({ code: '', source: 'api', message }).message;
    return [...current.current].reverse().find((item) => !item.archived && item.input.message === normalized)?.id;
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refreshPreferences();
    return () => { mounted.current = false; requests.current.forEach((controller) => controller.abort()); requests.current.clear(); };
  }, [refreshPreferences]);
  useEffect(() => {
    if (!readOnly) current.current.filter((item) => item.status === 'detected' && !item.stale).forEach((item) => { void analyseRef.current?.(item.id, 'local'); });
  }, [readOnly, incidents]);
  useEffect(() => api.subscribeErrors(({ error, path, method, context }) => {
    if (!shouldObserveApiError(error, path)) return;
    report({ code: error.code || error.name, message: error.message, source: 'api', path,
      taskId: context?.taskId, stage: context?.stage, blocking: context?.blocking ?? method !== 'GET' });
  }), [api, report]);
  useEffect(() => {
    if (!pendingOpen || selectedId) return;
    const attempt = () => {
      const focused = document.activeElement;
      if (document.hidden || document.querySelector('dialog[open]') || (focused instanceof HTMLElement
        && (focused.matches('input,textarea,select') || focused.isContentEditable))) return;
      openIncident(pendingOpen);
    };
    const timer = setInterval(attempt, 600);
    document.addEventListener('focusout', attempt);
    document.addEventListener('visibilitychange', attempt);
    return () => { clearInterval(timer); document.removeEventListener('focusout', attempt); document.removeEventListener('visibilitychange', attempt); };
  }, [pendingOpen, selectedId, openIncident]);

  const cancel = async (id: string) => {
    const incident = current.current.find((item) => item.id === id);
    if (readOnly || !incident || incident.stale) return;
    if (requests.current.has(id) && requestModes.current.get(id) !== 'deep') {
      requests.current.get(id)?.abort(); patch(id, { status: 'cancelled' }); return;
    }
    if (incident.jobId) {
      try {
        await api.request('/jobs/' + encodeURIComponent(incident.jobId) + '/stop', { method: 'POST' });
        patch(id, { error: t('gui.diagnostics.cancelPending') });
        if (incident.status === 'disconnected') void resumePolling(id);
      } catch (failure) { patch(id, { error: sanitizeDiagnosticText(errorMessage(failure)) }); }
    } else if (incident.status === 'disconnected' && incident.requestId) {
      stopRequested.current.add(id); void resumePolling(id);
    } else if (requestModes.current.get(id) === 'deep') stopRequested.current.add(id);
  };
  const resumePolling = async (id: string) => {
    const incident = current.current.find((item) => item.id === id);
    if (!incident || incident.stale || (!incident.jobId && !incident.requestId) || requests.current.has(id)) return;
    const controller = new AbortController();
    requests.current.set(id, controller); patch(id, { status: 'analysing', error: '' });
    try {
      const endpoint = incident.jobId ? '/jobs/' + encodeURIComponent(incident.jobId) : '/system/diagnostics/receipts/' + encodeURIComponent(incident.requestId!);
      const job = await api.request<DiagnosticJob>(endpoint, { signal: controller.signal });
      await pollJob(id, job, controller.signal);
    } catch (failure) { if (!controller.signal.aborted) patch(id, { status: 'disconnected', receiptMissing: failure instanceof ApiError && failure.status === 404,
      error: failure instanceof ApiError && failure.status === 404 ? t('gui.diagnostics.receiptMissing') : sanitizeDiagnosticText(errorMessage(failure)) }); }
    finally { if (requests.current.get(id) === controller) requests.current.delete(id); }
  };
  const activeCount = incidents.filter((item) => !item.archived).length;
  const value: DiagnosticContextValue = { incidents, activeCount, preferences, preferenceError, report, findIncident,
    openRecent, openIncident, refreshPreferences, savePreferences, setRuntime };
  const selected = incidents.find((item) => item.id === selectedId);
  return <DiagnosticsContext.Provider value={value}>
    {children}
    {activeCount > 0 && !selectedId && <DiagnosticNotice count={activeCount} busy={incidents.some(diagnosticBusy)} onOpen={openRecent} />}
    {selectedId && <DiagnosticBoundary scope="diagnostic-panel" resetKey={selectedId}>
      <DiagnosticPanel api={api} readOnly={readOnly} incident={selected} incidents={incidents} preferences={preferences} onSelect={openIncident} onClose={close}
        onNote={(id, userNote) => patch(id, { userNote })} onRun={(id, mode, selection) => void analyse(id, mode, false, selection)}
        onCancel={(id) => void cancel(id)} onResume={(id) => void resumePolling(id)}
        onArchive={(id) => { patch(id, { archived: true }); close(); }} />
    </DiagnosticBoundary>}
  </DiagnosticsContext.Provider>;
}

