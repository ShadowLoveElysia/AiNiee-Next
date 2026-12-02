import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { ApiClient, ApiError, errorMessage } from './client';
import type { SystemMode } from './contracts';
import type { GlossarySaveState, ImportMode, ImportPreview, RulePreview, Rules, RulesExport, RulesImportRequest, RuleVolumePreview, SavedRulesChange } from './glossaryContracts';
import { useSettingsHistory } from './settingsHistory';

type Pause = 'none' | 'validation' | 'error' | 'conflict';
type Operation = 'load' | 'save' | 'delete' | 'volume-edit' | 'undo' | 'create' | 'delete-profile' | 'preview' | 'import' | 'read';
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const difference = (before: Rules, after: Rules): Rules => Object.fromEntries(Object.entries(after).filter(([key, value]) => !equal(before[key], value)));
const writable = (name: string) => !!name && name !== 'None';

export function useGlossary(api: ApiClient, active: boolean, disabled = false, initialProfile = '') {
  const [profiles, setProfiles] = useState<string[]>([]);
  const [selected, setSelected] = useState(initialProfile);
  const [snapshot, setSnapshot] = useState<RulePreview>();
  const [draft, setDraft] = useState<Rules>({});
  const [mode, setMode] = useState<SystemMode['mode']>();
  const [operation, setOperation] = useState<Operation | null>(null);
  const [pause, setPause] = useState<Pause>('none');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const history = useSettingsHistory<SavedRulesChange>();
  const request = useRef<{ controller: AbortController; operation: Operation } | null>(null);
  const loaded = useRef(false);
  const wasActive = useRef(false);
  const lastEdit = useRef(0);
  const editSequence = useRef(0);
  const previews = useRef(new WeakMap<ImportPreview, { source: RulesImportRequest; result: RulePreview; edit: number }>());
  const state = useRef({ selected, snapshot, draft, mode, disabled, pause });
  state.current = { selected, snapshot, draft, mode, disabled, pause };
  const hasChanges = () => !!state.current.snapshot && Object.keys(difference(state.current.snapshot.rules, state.current.draft)).length > 0;
  const isReadonly = () => state.current.disabled || state.current.mode !== 'full';
  const commitDraft = (value: Rules) => { state.current.draft = value; setDraft(value); };
  const commitSnapshot = (value: RulePreview | undefined) => { state.current.snapshot = value; setSnapshot(value); };
  const setPaused = (value: Pause) => { state.current.pause = value; setPause(value); };

  const begin = (next: Operation) => {
    if (request.current) return undefined;
    const controller = new AbortController();
    request.current = { controller, operation: next }; setOperation(next); setError('');
    return controller;
  };
  const finish = (controller: AbortController) => {
    if (request.current?.controller !== controller) return;
    request.current = null;
    if (!controller.signal.aborted) setOperation(null);
  };
  const fail = (failure: unknown, mutation = false) => {
    const status = failure instanceof ApiError ? failure.status : 0;
    if (status === 409) setPaused('conflict');
    else if (mutation) setPaused(status === 422 ? 'validation' : 'error');
    setError(status === 409 ? t('gui.glossary.conflict') : mutation
      ? t('gui.glossary.saveFailed', { error: errorMessage(failure) }) : errorMessage(failure));
  };
  const canWrite = () => {
    if (isReadonly()) { setError(t('gui.glossary.readonly')); return false; }
    if (!writable(state.current.selected)) { setError(t('gui.glossary.chooseProfile')); return false; }
    if (!state.current.snapshot?.revision) { setError(t('gui.glossary.revisionMissing')); return false; }
    return true;
  };
  const read = async (name: string, signal: AbortSignal, rules?: Rules) => {
    const result = await api.request<{ data: RulePreview }>('/review/rules/preview', {
      method: 'POST', body: { rules_profile: name, ...(rules === undefined ? {} : { rules }) }, signal,
    });
    signal.throwIfAborted();
    if (!result.data.revision) throw new ApiError(t('gui.glossary.revisionMissing'));
    if (result.data.rules_profile !== undefined && result.data.rules_profile !== name) throw new ApiError(t('gui.glossary.conflict'), 409);
    return result.data;
  };
  const ensureClean = () => {
    if (hasChanges()) { setError(t('gui.glossary.unsavedChanges')); return false; }
    return true;
  };
  const load = useCallback(async (name?: string, discard = false, preserveHistory = false) => {
    if (request.current || (!discard && hasChanges())) {
      if (hasChanges()) setError(t('gui.glossary.unsavedChanges'));
      return false;
    }
    const controller = begin('load');
    if (!controller) return false;
    state.current.mode = undefined; setMode(undefined);
    try {
      const [names, system] = await Promise.all([
        api.request<string[]>('/rules_profiles', { signal: controller.signal }),
        api.request<SystemMode>('/system/mode', { signal: controller.signal }),
      ]);
      controller.signal.throwIfAborted();
      const target = name ?? (names.includes(state.current.selected) ? state.current.selected : names.find(writable) || '');
      const next = target ? await read(target, controller.signal) : undefined;
      controller.signal.throwIfAborted();
      setProfiles(names); setMode(system.mode); state.current.mode = system.mode;
      if (!preserveHistory || target !== state.current.selected) history.clear();
      state.current.selected = target; setSelected(target);
      state.current.snapshot = next; setSnapshot(next);
      commitDraft(structuredClone(next?.rules || {}));
      setPaused('none'); setSaved(false); editSequence.current++;
      loaded.current = true;
      return true;
    } catch (failure) { if (!controller.signal.aborted) fail(failure); return false; }
    finally { finish(controller); }
  }, [api, history.clear]);

  useEffect(() => {
    const reentered = active && !wasActive.current;
    wasActive.current = active;
    if (active && !request.current && (!loaded.current || (reentered && !hasChanges() && state.current.pause === 'none'))) {
      void load(undefined, false, loaded.current);
    }
  }, [active, load]);
  useEffect(() => () => request.current?.controller.abort(), []);
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (hasChanges() || ['save', 'delete', 'volume-edit', 'import', 'undo', 'create'].includes(request.current?.operation || '')) {
        event.preventDefault(); event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, []);

  const change = (key: string, value: unknown) => {
    if (isReadonly() || !writable(state.current.selected) || !state.current.snapshot
      || (request.current && request.current.operation !== 'save')) return;
    commitDraft({ ...state.current.draft, [key]: structuredClone(value) });
    lastEdit.current = Date.now(); editSequence.current++; setSaved(false);
    if (state.current.pause === 'validation') { setPaused('none'); setError(''); }
  };

  const save = useCallback(async () => {
    if (request.current || !canWrite() || !hasChanges() || state.current.pause === 'conflict') return false;
    const baseline = state.current.snapshot!;
    const target = state.current.selected;
    const patch = structuredClone(difference(baseline.rules, state.current.draft));
    const controller = begin('save');
    if (!controller) return false;
    setPaused('none'); setSaved(false);
    try {
      const inspected = await read(target, controller.signal, patch);
      if (inspected.revision !== baseline.revision) throw new ApiError(t('gui.glossary.conflict'), 409);
      if (isReadonly()) throw new ApiError(t('gui.glossary.readonly'), 403);
      const result = await api.request<{ revision: string }>('/review/rules/import', {
        method: 'POST', body: { rules_profile: target, rules: patch, mode: 'replace', expected_revision: baseline.revision }, signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      if (!result.revision) throw new ApiError(t('gui.glossary.revisionMissing'));
      const acknowledged = Object.fromEntries(Object.keys(patch).map((key) => [key, inspected.rules[key]]));
      history.push({ profile: target, configurationProfile: baseline.profile,
        before: Object.fromEntries(Object.keys(patch).map((key) => [key, baseline.rules[key]])), after: acknowledged });
      // Only acknowledge the submitted intent; edits made while saving remain pending.
      const remaining = { ...state.current.draft };
      for (const [key, value] of Object.entries(patch)) if (equal(remaining[key], value)) remaining[key] = inspected.rules[key];
      commitSnapshot({ ...inspected, revision: result.revision }); commitDraft(remaining);
      setSaved(true); return true;
    } catch (failure) {
      if (!controller.signal.aborted) {
        fail(failure, true);
        if (failure instanceof ApiError && failure.status === 422
          && Object.entries(patch).some(([key, value]) => !equal(state.current.draft[key], value))) setPaused('none');
      }
      return false;
    }
    finally { finish(controller); }
  }, [api, history.push]);

  const dirty = !!snapshot && Object.keys(difference(snapshot.rules, draft)).length > 0;
  useEffect(() => {
    if (!active || !dirty || operation || pause !== 'none' || disabled || mode !== 'full') return;
    const timer = window.setTimeout(() => void save(), Math.max(0, 600 - (Date.now() - lastEdit.current)));
    return () => window.clearTimeout(timer);
  }, [active, dirty, draft, operation, pause, disabled, mode, save]);

  const removeEntries = async (key: string, indices: number[]): Promise<boolean> => {
    if (request.current || !canWrite() || !ensureClean() || state.current.pause === 'conflict') return false;
    const baseline = state.current.snapshot!;
    const entries = baseline.rules[key];
    if (!Array.isArray(entries) || !indices.length
      || indices.some((index) => !Number.isInteger(index) || index < 0 || index >= entries.length)) {
      setError(t('gui.errors.invalidParameter')); return false;
    }
    const target = state.current.selected;
    const removed = new Set(indices);
    const patch = { [key]: structuredClone(entries.filter((_, index) => !removed.has(index))) };
    const controller = begin('delete');
    if (!controller) return false;
    setPaused('none'); setSaved(false);
    try {
      const inspected = await read(target, controller.signal, patch);
      if (inspected.revision !== baseline.revision || inspected.profile !== baseline.profile) throw new ApiError(t('gui.glossary.conflict'), 409);
      if (isReadonly()) throw new ApiError(t('gui.glossary.readonly'), 403);
      const result = await api.request<{ revision: string }>('/review/rules/import', {
        method: 'POST', body: { rules_profile: target, rules: patch, mode: 'replace', expected_revision: baseline.revision }, signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      if (!result.revision) throw new ApiError(t('gui.glossary.revisionMissing'));
      history.push({ profile: target, configurationProfile: baseline.profile,
        before: { [key]: baseline.rules[key] }, after: { [key]: inspected.rules[key] } });
      commitSnapshot({ ...inspected, revision: result.revision }); commitDraft(structuredClone(inspected.rules));
      editSequence.current++; setSaved(true); return true;
    } catch (failure) { if (!controller.signal.aborted) fail(failure, true); return false; }
    finally { finish(controller); }
  };

  const saveVolumeEdit = async (dataKey: string, index: number | undefined, volume: number, changes: Rules): Promise<boolean> => {
    if (request.current || !canWrite() || !ensureClean() || state.current.pause === 'conflict') return false;
    if (!Number.isInteger(volume) || volume < 0 || (index !== undefined && (!Number.isInteger(index) || index < 0))) {
      setError(t('gui.errors.invalidParameter')); return false;
    }
    const baseline = state.current.snapshot!;
    const target = state.current.selected;
    const controller = begin('volume-edit');
    if (!controller) return false;
    setPaused('none'); setSaved(false);
    try {
      const { data: next } = await api.request<{ data: RulePreview }>('/review/rules/volume-edit', {
        method: 'POST', body: { rules_profile: target, expected_revision: baseline.revision, data_key: dataKey,
          ...(index === undefined ? {} : { index }), volume, changes: structuredClone(changes) }, signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      if (!next.revision) throw new ApiError(t('gui.glossary.revisionMissing'));
      if (next.rules_profile !== target || next.profile !== baseline.profile) throw new ApiError(t('gui.glossary.conflict'), 409);
      const after = difference(baseline.rules, next.rules);
      if (Object.keys(after).length) history.push({ profile: target, configurationProfile: baseline.profile,
        before: Object.fromEntries(Object.keys(after).map((key) => [key, baseline.rules[key]])), after });
      commitSnapshot(structuredClone(next)); commitDraft(structuredClone(next.rules));
      editSequence.current++; setSaved(true); return true;
    } catch (failure) { if (!controller.signal.aborted) fail(failure, true); return false; }
    finally { finish(controller); }
  };

  const undo = async () => {
    const entry = history.latest();
    if (!entry || request.current || !canWrite() || !ensureClean() || state.current.pause !== 'none') return false;
    const controller = begin('undo');
    if (!controller) return false;
    try {
      const current = await read(state.current.selected, controller.signal);
      const saved = entry.value;
      if (saved.profile !== state.current.selected || (saved.configurationProfile !== undefined && saved.configurationProfile !== current.profile)
        || Object.entries(saved.after).some(([key, value]) => !equal(current.rules[key], value))) {
        throw new ApiError(t('gui.glossary.undoConflict'), 409);
      }
      if (isReadonly()) throw new ApiError(t('gui.glossary.readonly'), 403);
      const inspected = await read(saved.profile, controller.signal, saved.before);
      if (inspected.revision !== current.revision) throw new ApiError(t('gui.glossary.undoConflict'), 409);
      const result = await api.request<{ revision: string }>('/review/rules/import', {
        method: 'POST', body: { rules_profile: saved.profile, rules: saved.before, mode: 'replace', expected_revision: current.revision }, signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      if (!result.revision) throw new ApiError(t('gui.glossary.revisionMissing'));
      history.pop(entry); commitSnapshot({ ...inspected, revision: result.revision }); commitDraft(structuredClone(inspected.rules));
      editSequence.current++; setSaved(true); return true;
    } catch (failure) { if (!controller.signal.aborted) fail(failure, true); return false; }
    finally { finish(controller); }
  };

  const create = async (name: string, copy: boolean) => {
    if (request.current || isReadonly() || !ensureClean()) return false;
    const controller = begin('create');
    if (!controller) return false;
    let created: string | undefined;
    try {
      const result = await api.request<{ profile: string }>('/review/rules/create', {
        method: 'POST', body: { name, rules: copy ? structuredClone(state.current.draft) : {}, activate: false }, signal: controller.signal,
      });
      controller.signal.throwIfAborted(); created = result.profile;
    } catch (failure) { if (!controller.signal.aborted) fail(failure); }
    finally { finish(controller); }
    return created ? load(created, true) : false;
  };

  const deleteProfile = async (name: string) => {
    if (request.current || !writable(name) || state.current.selected !== name || !canWrite() || !ensureClean()) return false;
    const controller = begin('delete-profile');
    if (!controller) return false;
    try {
      await api.request('/rules_profiles/delete', { method: 'POST', body: { profile: name }, signal: controller.signal });
      controller.signal.throwIfAborted();
    } catch (failure) {
      if (!controller.signal.aborted) fail(failure);
      return false;
    } finally { finish(controller); }
    setProfiles((current) => current.filter((profile) => profile !== name));
    state.current.selected = '';
    setSelected('');
    commitSnapshot(undefined);
    commitDraft({});
    history.clear();
    loaded.current = false;
    await load(undefined, true);
    return true;
  };

  const importPreview = async (rules: Rules, importMode: ImportMode, legacyMappingConfirmed = false, merge?: import('./glossaryContracts').RuleMergeOptions,
    analysis?: { jobId: string; selection: Record<string, number[]> }): Promise<ImportPreview | undefined> => {
    if (request.current || !canWrite() || !ensureClean() || state.current.pause !== 'none') return;
    const controller = begin('preview');
    if (!controller) return;
    const source: RulesImportRequest = { rules_profile: state.current.selected, rules: structuredClone(rules), mode: importMode,
      expected_revision: state.current.snapshot!.revision, legacy_mapping_confirmed: legacyMappingConfirmed, ...(merge ? { merge } : {}),
      ...(analysis ? { analysis_job_id: analysis.jobId, analysis_selection: analysis.selection } : {}) };
    try {
      const result = await api.request<{ data: Omit<ImportPreview, 'source'> }>('/review/rules/import-preview', { method: 'POST', body: source, signal: controller.signal });
      controller.signal.throwIfAborted();
      if (result.data.revision !== source.expected_revision) throw new ApiError(t('gui.glossary.stalePreview'), 409);
      const preview = { ...result.data, source: structuredClone(source) };
      previews.current.set(preview, { source, result: structuredClone(result.data), edit: editSequence.current });
      return preview;
    } catch (failure) { if (!controller.signal.aborted) fail(failure); }
    finally { finish(controller); }
  };

  const applyImport = async (preview: ImportPreview) => {
    if (request.current || !canWrite() || !ensureClean() || state.current.pause !== 'none') return false;
    const receipt = previews.current.get(preview);
    if (!receipt || receipt.edit !== editSequence.current || receipt.source.rules_profile !== state.current.selected
      || receipt.source.expected_revision !== state.current.snapshot!.revision) {
      setError(t('gui.glossary.stalePreview')); return false;
    }
    const controller = begin('import');
    if (!controller) return false;
    const baseline = state.current.snapshot!;
    try {
      const current = await read(receipt.source.rules_profile, controller.signal);
      if (current.revision !== receipt.source.expected_revision) throw new ApiError(t('gui.glossary.stalePreview'), 409);
      if (isReadonly()) throw new ApiError(t('gui.glossary.readonly'), 403);
      const result = await api.request<{ revision: string }>('/review/rules/import', { method: 'POST', body: receipt.source, signal: controller.signal });
      controller.signal.throwIfAborted();
      if (!result.revision) throw new ApiError(t('gui.glossary.revisionMissing'));
      const after = difference(baseline.rules, receipt.result.rules);
      if (Object.keys(after).length) history.push({ profile: receipt.source.rules_profile, configurationProfile: baseline.profile,
        before: Object.fromEntries(Object.keys(after).map((key) => [key, baseline.rules[key]])), after });
      commitSnapshot({ ...structuredClone(receipt.result), revision: result.revision }); commitDraft(structuredClone(receipt.result.rules));
      previews.current.delete(preview); editSequence.current++; setSaved(true); return true;
    } catch (failure) { if (!controller.signal.aborted) fail(failure, true); return false; }
    finally { finish(controller); }
  };

  const inspect = async <T,>(path: string, body: unknown, envelope: boolean): Promise<T | undefined> => {
    const controller = begin('read');
    if (!controller) return;
    try {
      const result = await api.request<T | { data: T }>(path, { method: 'POST', body, signal: controller.signal });
      controller.signal.throwIfAborted();
      return envelope ? (result as { data: T }).data : result as T;
    } catch (failure) { if (!controller.signal.aborted) fail(failure); }
    finally { finish(controller); }
  };
  const validate = (profile?: string, volume?: number) => state.current.snapshot ? inspect<RulePreview>('/review/rules/preview', {
    rules_profile: state.current.selected, rules: structuredClone(state.current.draft), profile: profile || undefined, volume,
  }, true) : Promise.resolve(undefined);
  const exportRules = (format: 'structured' | 'glossary') => ensureClean() && state.current.snapshot
    ? inspect<RulesExport>('/review/rules/export', { rules_profile: state.current.selected, format }, false) : Promise.resolve(undefined);
  const volumePreview = (volume: number) => ensureClean() && state.current.snapshot
    ? inspect<RuleVolumePreview>('/review/rules/volume', { rules_profile: state.current.selected, volume }, true) : Promise.resolve(undefined);
  const saveState: GlossarySaveState = operation === 'save' || operation === 'delete' || operation === 'volume-edit' || operation === 'import' || operation === 'undo' ? 'saving'
    : pause !== 'none' ? 'paused' : dirty ? 'pending' : saved ? 'saved' : 'idle';

  return {
    profiles, selected, snapshot, draft, loading: operation === 'load', busy: operation !== null, operation,
    editingBlocked: operation !== null && operation !== 'save', error, dirty,
    paused: pause !== 'none', conflict: pause === 'conflict', saveState, readonly: disabled || mode !== 'full',
    history, undoCount: history.count, canUndo: history.count > 0 && !dirty && !operation && pause === 'none' && writable(selected) && !isReadonly(),
    selectProfile: (name: string, discard = false) => load(name, discard), change, save, removeEntries, saveVolumeEdit, undo,
    reload: (discard = false) => load(undefined, discard), create, deleteProfile, importPreview, applyImport, exportRules, volumePreview, validate,
    parse: (content: string, repair = false) => inspect<Rules>('/review/rules/parse', { content, repair }, true),
    parseFile: (path: string, repair = false) => inspect<Rules>('/review/rules/parse', { path, repair }, true),
  };
}
