import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiClient, errorMessage } from '../api/client';
import { useJob, type Job } from '../api/useJob';
import type { PlatformAdapter } from '../platform/adapter';
import { t } from '../i18n';
import { diagnosticId as createRequestId } from '../diagnostics/safety';
import { UpdateDialog } from './UpdateDialog';
import { parseProjectAbout, parseUpdatePreferences, type ProjectAbout, type UpdateCheck, type UpdatePreferences, type UpdateResult, type UpdateTarget, type UpdateDialogState } from './contracts';

const METADATA_REQUEST_TIMEOUT = 5000;
const AUTOMATIC_CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const targetIdentity = (source: UpdatePreferences['source'], channel: UpdatePreferences['channel'], target: UpdateTarget) => `${source}:${channel}:${target.commit || target.tag || target.version}`;
interface UpdateCancellation { cancel_requested: boolean; job: Job<UpdateResult> | null }
interface UpdateContextValue {
  about?: ProjectAbout;
  preferences?: UpdatePreferences;
  loading: boolean;
  aboutLoading: boolean;
  aboutError: string;
  saving: boolean;
  checking: boolean;
  updating: boolean;
  error: string;
  preferenceError: string;
  latest?: UpdateCheck;
  refresh(): Promise<void>;
  savePreferences(value: Partial<Pick<UpdatePreferences, 'channel' | 'source' | 'auto_check'>>): Promise<void>;
  check(): Promise<void>;
}
const UpdateContext = createContext<UpdateContextValue | undefined>(undefined);
export function useUpdates(): UpdateContextValue {
  const value = useContext(UpdateContext);
  if (!value) throw new Error('UpdateProvider is required');
  return value;
}

export function UpdateProvider({ api, platform, children }: { api: ApiClient; platform: PlatformAdapter; children: ReactNode }) {
  const [about, setAbout] = useState<ProjectAbout>();
  const [preferences, setPreferences] = useState<UpdatePreferences>();
  const preferencesRef = useRef<UpdatePreferences | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [aboutLoading, setAboutLoading] = useState(true);
  const [aboutError, setAboutError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [checking, setChecking] = useState(false);
  const [preferenceError, setPreferenceError] = useState('');
  const [checkError, setCheckError] = useState('');
  const [latest, setLatest] = useState<UpdateCheck>();
  const [dialog, setDialog] = useState<UpdateDialogState>();
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const updateRequest = useRef<string | undefined>(undefined);
  const cancellingRef = useRef(false);
  const loadRequest = useRef<{ controller: AbortController; promise: Promise<void> } | undefined>(undefined);
  const checkRequest = useRef<AbortController | undefined>(undefined);
  const generation = useRef(0);
  const presentation = useRef(0);
  const dismissed = useRef(new Set<string>());
  const lastCheck = useRef(new Map<string, number>());
  const job = useJob<UpdateResult>(api, 'gui-update', true, { diagnostic: { stage: 'gui-update', blocking: false } });
  const jobRef = useRef(job); jobRef.current = job;
  const dialogRef = useRef(dialog); dialogRef.current = dialog;
  const mounted = useRef(true);

  const commitPreferences = (next: UpdatePreferences) => { preferencesRef.current = next; setPreferences(next); };
  const refresh = useCallback((): Promise<void> => {
    if (loadRequest.current && !loadRequest.current.controller.signal.aborted) return loadRequest.current.promise;
    const controller = new AbortController();
    const request = { controller, promise: Promise.resolve() };
    loadRequest.current = request;
    setLoading(true); setAboutLoading(true); setAboutError(''); setPreferenceError('');
    const options = { signal: controller.signal, timeout: METADATA_REQUEST_TIMEOUT, observeErrors: false };
    const loadAbout = async () => {
      try {
        const project = parseProjectAbout(await api.request<unknown>('/gui/about', options));
        if (!controller.signal.aborted) setAbout(project);
      } catch (failure) { if (!controller.signal.aborted) setAboutError(errorMessage(failure)); }
      finally { if (!controller.signal.aborted) setAboutLoading(false); }
    };
    const loadPreferences = async () => {
      try {
        const saved = parseUpdatePreferences(await api.request<unknown>('/gui/updates/preferences', options));
        if (controller.signal.aborted || savingRef.current) return;
        if (preferencesRef.current && (preferencesRef.current.channel !== saved.channel || preferencesRef.current.source !== saved.source)) {
          generation.current++; checkRequest.current?.abort(); checkRequest.current = undefined;
          setChecking(false); setLatest(undefined); setCheckError('');
          if (dialogRef.current?.phase !== 'progress') setDialog(undefined);
        }
        commitPreferences(saved);
      } catch (failure) { if (!controller.signal.aborted) setPreferenceError(errorMessage(failure)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    };
    request.promise = Promise.all([loadAbout(), loadPreferences()]).then(() => {
      if (loadRequest.current === request) loadRequest.current = undefined;
    });
    return request.promise;
  }, [api]);
  useEffect(() => {
    mounted.current = true; void refresh();
    return () => { mounted.current = false; loadRequest.current?.controller.abort(); checkRequest.current?.abort(); };
  }, [refresh]);

  const savePreferences = async (changes: Partial<Pick<UpdatePreferences, 'channel' | 'source' | 'auto_check'>>) => {
    const original = preferencesRef.current;
    if (!original || savingRef.current) return;
    if ((changes.channel || changes.source) && (jobRef.current.busy || dialogRef.current?.phase === 'progress')) return;
    savingRef.current = true; setSaving(true); setPreferenceError('');
    const next = { ...original, ...changes };
    if (next.channel !== original.channel || next.source !== original.source) {
      generation.current++; checkRequest.current?.abort(); checkRequest.current = undefined;
      setChecking(false); setLatest(undefined); setCheckError(''); setDialog(undefined);
    }
    commitPreferences(next);
    try {
      const saved = parseUpdatePreferences(await api.request<unknown>('/gui/updates/preferences', {
        method: 'PUT', body: { channel: next.channel, source: next.source, auto_check: next.auto_check, expected_revision: original.revision },
      }));
      if (mounted.current) commitPreferences(saved);
    } catch (failure) {
      if (mounted.current) { commitPreferences(original); setPreferenceError(errorMessage(failure)); }
    } finally { savingRef.current = false; if (mounted.current) setSaving(false); }
  };

  const check = useCallback(async (automatic = false) => {
    const saved = preferencesRef.current;
    if (!saved || savingRef.current || checkRequest.current || jobRef.current.busy || dialogRef.current?.phase === 'progress') return;
    if (automatic && (document.hidden || !saved.auto_check || dialogRef.current)) return;
    const controller = new AbortController(); checkRequest.current = controller;
    const requestGeneration = generation.current;
    setChecking(true); setCheckError(''); lastCheck.current.set(`${saved.source}:${saved.channel}`, Date.now());
    try {
      const result = await api.request<UpdateCheck>('/gui/updates/check', {
        method: 'POST', body: { channel: saved.channel, source: saved.source }, signal: controller.signal, timeout: 30000, observeErrors: !automatic,
      });
      controller.signal.throwIfAborted();
      if (requestGeneration !== generation.current || preferencesRef.current?.channel !== result.channel || preferencesRef.current?.source !== (result.source || saved.source)) return;
      setLatest(result);
      const target = result.target;
      if (result.update_available && target && (!automatic || (preferencesRef.current?.auto_check && !dismissed.current.has(targetIdentity(result.source || saved.source, result.channel, target))))) {
        presentation.current++; setDialog({ source: result.source || saved.source, channel: result.channel, target, phase: 'confirm' });
      }
    } catch (failure) { if (!controller.signal.aborted && requestGeneration === generation.current) setCheckError(errorMessage(failure)); }
    finally { if (checkRequest.current === controller) { checkRequest.current = undefined; if (mounted.current) setChecking(false); } }
  }, [api]);
  useEffect(() => {
    if (!preferences?.auto_check || saving) return;
    const automatic = () => {
      const saved = preferencesRef.current;
      if (saved && Date.now() - (lastCheck.current.get(`${saved.source}:${saved.channel}`) || 0) >= AUTOMATIC_CHECK_INTERVAL) void check(true);
    };
    automatic();
    const timer = setInterval(automatic, AUTOMATIC_CHECK_INTERVAL);
    document.addEventListener('visibilitychange', automatic);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', automatic); };
  }, [preferences?.channel, preferences?.source, preferences?.auto_check, saving, check]);

  const closeDialog = () => {
    const current = dialogRef.current;
    if (current) dismissed.current.add(targetIdentity(current.source, current.channel, current.target));
    presentation.current++; setDialog(undefined); setCancelError('');
  };
  const dismiss = async () => {
    if (cancellingRef.current) return;
    if (dialogRef.current?.phase !== 'progress') { closeDialog(); return; }
    const requestId = updateRequest.current;
    if (!requestId) return;
    cancellingRef.current = true; setCancelling(true); setCancelError('');
    try {
      const response = await api.request<UpdateCancellation>(`/gui/updates/requests/${encodeURIComponent(requestId)}/stop`, { method: 'POST', timeout: 30000 });
      const receipt = response.job;
      if (!response.cancel_requested && receipt?.status === 'completed' && receipt.result?.success) {
        setDialog((current) => current ? { ...current, phase: 'completed', result: receipt.result || undefined } : current);
        return;
      }
      if (!response.cancel_requested && receipt?.running) { setCancelError(t('gui.updates.cannotCancelHandoff')); return; }
      jobRef.current.cancel(); closeDialog();
    } catch (failure) { setCancelError(errorMessage(failure)); }
    finally { cancellingRef.current = false; if (mounted.current) setCancelling(false); }
  };
  const start = async () => {
    const selected = dialogRef.current;
    if (!selected?.target.installable || selected.channel !== preferencesRef.current?.channel || selected.source !== preferencesRef.current?.source || jobRef.current.busy) return;
    const currentPresentation = ++presentation.current;
    const requestId = createRequestId(); updateRequest.current = requestId;
    setCancelError(''); setDialog({ ...selected, phase: 'progress', result: undefined });
    let receiptUncertain = false;
    const recoverReceipt = async (failure: unknown) => {
      try { return await api.request<Job<UpdateResult>>(`/gui/updates/requests/${encodeURIComponent(requestId)}`, { observeErrors: false }); }
      catch {
        try {
          const cancellation = await api.request<UpdateCancellation>(`/gui/updates/requests/${encodeURIComponent(requestId)}/stop`, { method: 'POST', timeout: 30000 });
          if (cancellation.job) return cancellation.job;
        } catch (stopFailure) { receiptUncertain = true; setCancelError(errorMessage(stopFailure)); }
        throw failure;
      }
    };
    const result = await jobRef.current.start('/gui/updates/start', {
      channel: selected.channel, source: selected.source, target_id: selected.target.id, confirmed: true, request_id: requestId,
    }, 30 * 60 * 1000, recoverReceipt);
    if (!mounted.current || presentation.current !== currentPresentation) return;
    setDialog({ ...selected, phase: receiptUncertain ? 'progress' : result?.success ? 'completed' : 'failed', result, uncertain: receiptUncertain });
  };
  return <UpdateContext.Provider value={{ about, preferences, loading, aboutLoading, aboutError, saving, checking, updating: job.busy || dialog?.phase === 'progress',
    error: checkError || job.error, preferenceError, latest, refresh, savePreferences, check: () => check(false) }}>
    {children}
    {dialog && <UpdateDialog state={dialog} progress={dialog.uncertain ? undefined : job.job?.progress} error={cancelError || job.error} cancelling={cancelling} platform={platform}
      onClose={() => void dismiss()} onStart={() => void start()} onRecheck={() => { closeDialog(); void check(false); }} />}
  </UpdateContext.Provider>;
}
