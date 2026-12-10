import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient, ApiError, errorMessage } from './client';
import { useResource } from './useResource';
import type { RuntimeIdentity, SystemMode } from './contracts';
import { invalidateLiveProbe, liveProbeGeneration, liveProbeKey, liveProbePython, readLiveProbe, writeLiveProbe } from './liveProbeCache';
import type {
  LiveApplication, LiveDesktopCapabilities, LiveEvent, LiveFonts, LiveHistory, LiveJob, LiveMode, LiveModels, LiveOverlay, LiveOverlayUpdate,
  LiveRuntime, LiveRuntimeAction, LiveRuntimeOptions, LiveSession, LiveSessionOptions, LiveSettings, LiveTextRequest,
} from './liveContracts';
import { t } from '../i18n';

function mergeEvents(previous: LiveEvent[], incoming: LiveEvent[], reset: boolean, limit: number): LiveEvent[] {
  const events = new Map((reset ? [] : previous).map((event) => [event.seq, event]));
  for (const event of incoming) events.set(event.seq, event);
  return [...events.values()].sort((left, right) => left.seq - right.seq).slice(-limit);
}

export function useLiveTranslation(api: ApiClient, active: boolean) {
  const settings = useResource<LiveSettings>(api, '/media/settings', active);
  const fonts = useResource<LiveFonts>(api, '/media/fonts', active);
  const models = useResource<LiveModels>(api, '/media/models', active);
  const modelsDataRef = useRef(models.data); modelsDataRef.current = models.data;
  const probeCatalog = useRef<{ data?: LiveModels; loading: boolean } | undefined>(undefined);
  const [probeModelsPending, setProbeModelsPending] = useState(false);
  const runtime = useResource<LiveRuntime>(api, '/media/runtime', active);
  const mode = useResource<SystemMode>(api, '/system/mode', active);
  const desktop = useResource<LiveDesktopCapabilities>(api, '/media/desktop/capabilities', active);
  const [session, setSession] = useState<LiveSession>();
  const [sessionError, setSessionError] = useState('');
  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionRevision, setSessionRevision] = useState(0);
  const sessionRef = useRef<LiveSession | undefined>(undefined);
  const sessionEpoch = useRef(0);
  const [job, setJob] = useState<LiveJob>();
  const [jobError, setJobError] = useState('');
  const [latestProbe, setLatestProbe] = useState<LiveJob>();
  const [probeIdentity, setProbeIdentity] = useState<RuntimeIdentity>();
  const identityRef = useRef<{ api: ApiClient; value: RuntimeIdentity } | undefined>(undefined);
  const runtimeEnvironmentRef = useRef<{ api: ApiClient; python: string; root: string } | undefined>(undefined);
  const settingsEnvironmentRef = useRef<{ api: ApiClient; value: string } | undefined>(undefined);
  const probeRequest = useRef<{ api: ApiClient; key: string | null; generation: number; python: string; jobId?: string } | undefined>(undefined);
  const jobRef = useRef<LiveJob | undefined>(undefined);
  const [devices, setDevices] = useState<string[]>([]);
  const [applications, setApplications] = useState<LiveApplication[]>([]);
  const [history, setHistory] = useState<LiveHistory>();
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const historyRequest = useRef<AbortController | null>(null);
  const [pending, setPending] = useState('');
  const [actionError, setActionError] = useState('');
  const [overlayActionError, setOverlayActionError] = useState('');
  const actionRequest = useRef<AbortController | null>(null);
  const textCancellations = useRef(new Map<string, AbortController>());
  const overlayPath = session?.mode === 'live' && session.running && session.session_id ? `/media/sessions/${encodeURIComponent(session.session_id)}/overlay` : '/media/desktop/overlay';
  const overlayPathRef = useRef(overlayPath);
  overlayPathRef.current = overlayPath;
  const overlay = useResource<LiveOverlay>(api, overlayPath, active);
  useEffect(() => { overlay.setData(undefined); }, [overlayPath]);
  useEffect(() => {
    if (!active || !overlay.data?.running || overlay.loading) return;
    const timer = setTimeout(() => overlay.retry(), 1500);
    return () => clearTimeout(timer);
  }, [active, overlayPath, overlay.data?.running, overlay.loading]);
  const readOnly = mode.data?.mode !== 'full' || !!mode.error;
  const clearProbe = useCallback((key?: string | null) => {
    invalidateLiveProbe(api, key); setLatestProbe(undefined); probeRequest.current = undefined;
    probeCatalog.current = undefined; setProbeModelsPending(false);
  }, [api]);
  const rememberIdentity = useCallback((value: RuntimeIdentity) => {
    if (!value.runtime_id || !value.workspace_id) throw new ApiError(t('gui.errors.invalidResponse'));
    const previous = identityRef.current;
    if (previous?.api === api && (previous.value.runtime_id !== value.runtime_id || previous.value.workspace_id !== value.workspace_id)) {
      clearProbe();
    }
    identityRef.current = { api, value };
    setProbeIdentity((current) => current?.runtime_id === value.runtime_id && current.workspace_id === value.workspace_id ? current : value);
  }, [api, clearProbe]);
  const rememberRuntime = useCallback((python: string, root = '') => {
    const previous = runtimeEnvironmentRef.current;
    if (previous?.api === api && (liveProbePython(previous.python) !== liveProbePython(python) ||
      liveProbePython(previous.root) !== liveProbePython(root))) clearProbe();
    runtimeEnvironmentRef.current = { api, python, root };
  }, [api, clearProbe]);
  useEffect(() => {
    if (runtime.data?.python) rememberRuntime(runtime.data.python, runtime.data.runtime_root || '');
  }, [runtime.data?.python, runtime.data?.runtime_root, rememberRuntime]);
  useEffect(() => {
    const values = settings.data?.values;
    if (!values) return;
    const value = JSON.stringify([liveProbePython(String(values.runtime_root || '')), liveProbePython(String(values.runtime_python || ''))]);
    const previous = settingsEnvironmentRef.current;
    if (previous?.api === api && previous.value !== value) clearProbe();
    settingsEnvironmentRef.current = { api, value };
  }, [api, settings.data?.values.runtime_root, settings.data?.values.runtime_python, clearProbe]);
  const probeKey = (options: LiveRuntimeOptions) => probeIdentity && identityRef.current?.api === api && !runtime.error
    ? liveProbeKey({ ...probeIdentity, python: runtime.data?.python || '', runtime_root: runtime.data?.runtime_root || '' }, options) : null;
  const probeFor = (options: LiveRuntimeOptions) => readLiveProbe(api, probeKey(options));
  const probeJobKey = (jobId: string) => probeRequest.current?.api === api && probeRequest.current.jobId === jobId ? probeRequest.current.key : null;
  useEffect(() => {
    const refresh = probeCatalog.current;
    if (!refresh) return;
    if (models.loading) refresh.loading = true;
    if (models.data !== refresh.data || (refresh.loading && !models.loading)) {
      probeCatalog.current = undefined; setProbeModelsPending(false);
    }
  }, [models.data, models.loading, models.error]);
  const completeJob = (value: LiveJob) => {
    if (value.status === 'completed') {
      if (value.metadata.action === 'probe') {
        probeCatalog.current = { data: modelsDataRef.current, loading: false };
        setProbeModelsPending(true);
        const capture = probeRequest.current;
        if (capture?.api === api && capture.jobId === value.job_id && capture.generation === liveProbeGeneration(api)) {
          const python = value.result?.python || value.result?.runtime_python;
          if (python && liveProbePython(python) !== liveProbePython(capture.python)) {
            clearProbe(capture.key);
          } else {
            writeLiveProbe(api, capture.key, value, capture.generation); setLatestProbe(value);
          }
        }
      }
      if (value.result?.speakers) setDevices(value.result.speakers);
      if (value.result?.applications) setApplications(value.result.applications);
    }
    runtime.retry(); models.retry();
  };

  const rememberSession = useCallback((value: LiveSession) => {
    const previous = sessionRef.current;
    const changed = previous?.session_id !== value.session_id;
    const next = { ...value, events: mergeEvents(previous?.events || [], value.events, changed || value.cursor_reset, 512) };
    sessionRef.current = next;
    setSession(next); setSessionError('');
    if (changed) {
      historyRequest.current?.abort();
      historyRequest.current = null;
      setHistory(undefined); setHistoryError(''); setHistoryLoading(false);
    }
  }, []);
  const refreshSession = useCallback(() => setSessionRevision((value) => value + 1), []);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let inFlight = false;
    setSessionLoading(true);
    const poll = async () => {
      if (controller.signal.aborted || inFlight) return;
      clearTimeout(timer); inFlight = true;
      const epoch = sessionEpoch.current;
      const previous = sessionRef.current;
      let identityRead = false;
      try {
        const identity = await api.request<RuntimeIdentity>('/system/runtime', { signal: controller.signal });
        controller.signal.throwIfAborted();
        rememberIdentity(identity); identityRead = true;
        let value = await api.request<LiveSession>(`/media/sessions/status?cursor=${previous?.cursor || 0}`, { signal: controller.signal });
        if (previous?.cursor && previous.session_id !== value.session_id && value.session_id) {
          value = await api.request<LiveSession>(`/media/sessions/status?session_id=${encodeURIComponent(value.session_id)}&cursor=0`, { signal: controller.signal });
        }
        if (!controller.signal.aborted && epoch === sessionEpoch.current) { rememberSession(value); failures = 0; }
      } catch (failure) {
        if (!controller.signal.aborted && epoch === sessionEpoch.current) {
          if (!identityRead) setProbeIdentity(undefined);
          setSessionError(errorMessage(failure)); failures++;
        }
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) {
          setSessionLoading(false);
          const delay = document.hidden ? 5000 : failures ? Math.min(15000, failures * 2000) : sessionRef.current?.running ? 500 : 2500;
          timer = setTimeout(() => void poll(), delay);
        }
      }
    };
    const visibility = () => {
      if (!inFlight) { clearTimeout(timer); timer = setTimeout(() => void poll(), document.hidden ? 5000 : 0); }
    };
    document.addEventListener('visibilitychange', visibility);
    void poll();
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', visibility); };
  }, [api, active, sessionRevision, rememberSession, rememberIdentity]);

  useEffect(() => {
    if (!active || !job?.job_id || !job.running) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const identifier = job.job_id;
    const poll = async () => {
      const previous = jobRef.current;
      if (controller.signal.aborted || previous?.job_id !== identifier) return;
      try {
        const value = await api.request<LiveJob>(`/media/runtime/jobs/${encodeURIComponent(identifier)}?cursor=${previous.cursor || 0}`, { signal: controller.signal });
        if (controller.signal.aborted || jobRef.current?.job_id !== identifier) return;
        const next = { ...value, options: previous.options, events: mergeEvents(previous.events, value.events, value.cursor_reset, 256) };
        jobRef.current = next; setJob(next); setJobError('');
        if (!next.running) {
          completeJob(next);
          return;
        }
      } catch (failure) { if (!controller.signal.aborted) setJobError(errorMessage(failure)); }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), document.hidden ? 5000 : 1000);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, active, job?.job_id, job?.running]);

  useEffect(() => () => {
    actionRequest.current?.abort(); historyRequest.current?.abort();
    for (const controller of textCancellations.current.values()) controller.abort();
  }, []);
  const perform = async <T,>(name: string, path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown, commit?: (result: T, signal: AbortSignal) => void | Promise<void>, prepare?: (signal: AbortSignal) => void | Promise<void>): Promise<T | undefined> => {
    if (!active || readOnly || actionRequest.current) return undefined;
    const controller = new AbortController(); actionRequest.current = controller;
    sessionEpoch.current++;
    setPending(name); setActionError('');
    if (name.startsWith('overlay')) setOverlayActionError('');
    try {
      await prepare?.(controller.signal);
      controller.signal.throwIfAborted();
      const result = await api.request<T>(path, { method, body, signal: controller.signal, timeout: 30000 });
      controller.signal.throwIfAborted();
      if (result && typeof result === 'object' && 'success' in result && result.success === false) throw new ApiError(t('gui.errors.operationFailed'));
      await commit?.(result, controller.signal);
      return result;
    } catch (failure) {
      if (!controller.signal.aborted) {
        const message = errorMessage(failure);
        setActionError(message);
        if (name.startsWith('overlay')) setOverlayActionError(message);
      }
      return undefined;
    } finally {
      if (!controller.signal.aborted) {
        actionRequest.current = null; setPending(''); refreshSession();
      }
    }
  };
  const currentSessionPath = () => sessionRef.current?.session_id ? `/media/sessions/${encodeURIComponent(sessionRef.current.session_id)}` : null;
  const start = (options: LiveSessionOptions, sessionMode: LiveMode = 'live', desktopSubtitles?: LiveOverlayUpdate) => {
    const previousId = sessionRef.current?.session_id;
    if (desktopSubtitles) setOverlayActionError('');
    return perform<LiveSession>('start', `/media/sessions/${sessionMode}`, 'POST', { confirmed: true, options }, async (value, signal) => {
      if (sessionRef.current?.session_id === previousId || sessionRef.current?.session_id === value.session_id) rememberSession(value);
      if (sessionMode !== 'live' || !desktopSubtitles || !value.session_id || !value.running) return;
      const path = `/media/sessions/${encodeURIComponent(value.session_id)}/overlay`;
      try {
        const native = await api.request<LiveOverlay>(path, { method: 'PUT', body: { confirmed: true, ...desktopSubtitles, visible: true }, signal });
        if (sessionRef.current?.session_id === value.session_id) {
          if (overlayPathRef.current === path) overlay.setData(native);
          overlay.retry();
          if (native.status === 'failed') setOverlayActionError(native.error || t('gui.errors.operationFailed'));
        }
      } catch (failure) {
        if (!signal.aborted) setOverlayActionError(errorMessage(failure));
      }
    });
  };
  const stop = () => {
    const id = sessionRef.current?.session_id;
    const path = currentSessionPath();
    return path ? perform<LiveSession>('stop', `${path}/stop`, 'POST', undefined, (value) => {
      if (sessionRef.current?.session_id === id) rememberSession(value);
    }) : Promise.resolve(undefined);
  };
  const runRuntime = async (action: LiveRuntimeAction, options: LiveRuntimeOptions = {}) => {
    if (jobRef.current?.running) return undefined;
    return perform<LiveJob>(`runtime:${action}`, `/media/runtime/${action}`, 'POST', { confirmed: true, options }, (value) => {
      const next = { ...value, options: { ...options }, events: value.events || [] };
      if (action === 'probe' && probeRequest.current?.api === api) probeRequest.current.jobId = next.job_id;
      jobRef.current = next; setJob(next); setJobError('');
      if (!next.running) completeJob(next);
    }, async (signal) => {
      if (['probe', 'install', 'configure', 'download'].includes(action)) {
        clearProbe(action === 'probe' ? probeKey(options) : undefined);
      }
      if (action !== 'probe') return;
      const generation = liveProbeGeneration(api);
      const [identity, metadata] = await Promise.all([
        api.request<RuntimeIdentity>('/system/runtime', { signal }),
        api.request<LiveRuntime>('/media/runtime', { signal }),
      ]);
      signal.throwIfAborted();
      if (generation !== liveProbeGeneration(api)) throw new ApiError(t('gui.live.probeResult.stale'));
      rememberIdentity(identity); rememberRuntime(metadata.python, metadata.runtime_root || ''); runtime.setData(metadata);
      const key = liveProbeKey({ ...identity, python: metadata.python, runtime_root: metadata.runtime_root || '' }, options);
      invalidateLiveProbe(api, key);
      probeRequest.current = { api, key, python: metadata.python, generation: liveProbeGeneration(api) };
    });
  };
  const stopJob = () => {
    const current = jobRef.current;
    return current ? perform<LiveJob>('runtime:stop', `/media/runtime/jobs/${encodeURIComponent(current.job_id)}/stop`, 'POST', undefined, (value) => {
      const next = { ...value, options: current.options, events: mergeEvents(current.events, value.events || [], false, 256) };
      jobRef.current = next; setJob(next);
    }) : Promise.resolve(undefined);
  };
  const saveSettings = async (changes: Record<string, unknown>, expectedRevision = settings.data?.revision, confirmRuntimeChange = false): Promise<LiveSettings | undefined> => {
    if (!expectedRevision) { setActionError(t('gui.tools.noRevision')); return undefined; }
    let saved: LiveSettings | undefined;
    await perform<{ success: boolean; revision: string }>('settings', '/media/settings', 'PUT', { changes, expected_revision: expectedRevision, confirm_runtime_change: confirmRuntimeChange }, async (_result, signal) => {
      saved = await api.request<LiveSettings>('/media/settings', { signal });
      signal.throwIfAborted();
      settings.setData(saved); runtime.retry(); models.retry();
      if ('runtime_python' in changes || 'runtime_root' in changes) { setDevices([]); setApplications([]); }
    }, () => {
      if ('runtime_python' in changes || 'runtime_root' in changes) clearProbe();
    });
    return saved;
  };
  const setRecording = (enabled: boolean, directory?: string) => {
    const id = sessionRef.current?.session_id;
    const path = currentSessionPath();
    return path ? perform<LiveSession>('recording', `${path}/recording`, 'PUT', { enabled, ...(directory ? { directory } : {}) }, (value) => {
      if (sessionRef.current?.session_id === id) rememberSession(value);
    }) : Promise.resolve(undefined);
  };
  const translateText = (text: string, source: string, target: string, maxCharacters = 0) => {
    const path = currentSessionPath();
    return path ? perform<LiveTextRequest>('translate', `${path}/translate`, 'POST', { text, source_lang: source, target_lang: target, max_characters: maxCharacters }) : Promise.resolve(undefined);
  };
  const cancelText = async (requestId: string, expectedSessionId = sessionRef.current?.session_id) => {
    if (readOnly || !expectedSessionId || expectedSessionId !== sessionRef.current?.session_id || !requestId) return undefined;
    const key = `${expectedSessionId}:${requestId}`;
    if (textCancellations.current.has(key)) return undefined;
    const controller = new AbortController(); textCancellations.current.set(key, controller);
    try {
      // Closing the private panel must cancel its request even during another control operation.
      return await api.request<{ success: boolean }>(`/media/sessions/${encodeURIComponent(expectedSessionId)}/translate/${encodeURIComponent(requestId)}`, { method: 'DELETE', signal: controller.signal });
    } catch (failure) {
      if (!controller.signal.aborted && sessionRef.current?.session_id === expectedSessionId) setActionError(errorMessage(failure));
      return undefined;
    } finally { textCancellations.current.delete(key); }
  };
  const readHistory = async (start = 0, limit = 100): Promise<LiveHistory | undefined> => {
    const id = sessionRef.current?.session_id;
    if (!id || !active) return undefined;
    historyRequest.current?.abort();
    const controller = new AbortController(); historyRequest.current = controller;
    setHistoryLoading(true); setHistoryError('');
    try {
      const value = await api.request<LiveHistory>(`/media/sessions/${encodeURIComponent(id)}/history?start=${Math.max(0, start)}&limit=${Math.max(1, Math.min(1000, limit))}`, { signal: controller.signal });
      if (controller.signal.aborted || sessionRef.current?.session_id !== id) return undefined;
      setHistory(value);
      return value;
    } catch (failure) { if (!controller.signal.aborted) setHistoryError(errorMessage(failure)); return undefined; }
    finally { if (!controller.signal.aborted) { historyRequest.current = null; setHistoryLoading(false); } }
  };
  const clearHistory = () => {
    const current = sessionRef.current;
    const path = currentSessionPath();
    return current && path ? perform<{ success: boolean; generation: number }>('history:clear', `${path}/history`, 'DELETE', undefined, (result) => {
      if (sessionRef.current?.session_id !== current.session_id) return;
      historyRequest.current?.abort(); historyRequest.current = null;
      setHistory({ session_id: current.session_id!, generation: result.generation, total: 0, start: 0, items: [] });
      setHistoryError(''); setHistoryLoading(false);
      rememberSession({ ...current, events: current.events.filter((event) => !['caption', 'transcript', 'partial'].includes(event.type)), cursor_reset: true });
    }) : Promise.resolve(undefined);
  };
  const updateOverlay = (changes: LiveOverlayUpdate) => {
    return perform<LiveOverlay>('overlay', overlayPath, 'PUT', { confirmed: true, ...changes }, (value) => {
      if (overlayPathRef.current === overlayPath) { overlay.setData(value); overlay.retry(); }
    });
  };
  const closeOverlay = () => {
    return perform<LiveOverlay>('overlay:close', `${overlayPath}/close`, 'POST', undefined, (value) => {
      if (overlayPathRef.current === overlayPath) { overlay.setData(value); overlay.retry(); }
    });
  };
  const refresh = () => {
    settings.retry(); fonts.retry(); models.retry(); runtime.retry(); mode.retry(); desktop.retry();
    overlay.retry();
    refreshSession();
  };
  return {
    api, settings, fonts, models, runtime, mode, desktop, overlay, devices, applications,
    session, sessionError, sessionLoading, job, jobError, latestProbe, probeModelsPending, probeFor, probeKey, probeJobKey,
    history, historyError, historyLoading, pending, actionError, overlayActionError, readOnly, busy: !!pending,
    start, stop, saveSettings, runRuntime, stopJob, setRecording, translateText, cancelText,
    readHistory, clearHistory, updateOverlay, showOverlay: updateOverlay, closeOverlay, refresh, refreshSession, clearActionError: () => setActionError(''),
  };
}
