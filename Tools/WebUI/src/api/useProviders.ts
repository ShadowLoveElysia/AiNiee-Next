import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { ApiClient, ApiError, errorMessage } from './client';
import type { SystemMode } from './contracts';
import { PROVIDER_CREDENTIAL_KEYS, type ProviderChanges, type ProviderIcon, type ProvidersDocument, type ProviderTask } from './providerContracts';

type Operation = 'load' | 'save' | 'create' | 'duplicate' | 'reorder' | 'select' | 'logo';

function safeDocument(document: ProvidersDocument): ProvidersDocument {
  return { providers: document.providers.map((provider) => ({
    id: provider.id, name: provider.name, group: provider.group, api_format: provider.api_format,
    api_url: provider.api_url, model: provider.model, icon: provider.icon,
    available_models: [...(provider.available_models || [])], custom_models: [...(provider.custom_models || [])],
    configured: { ...provider.configured }, masked_credentials: { ...provider.masked_credentials },
    selected_for: [...provider.selected_for],
    values: Object.fromEntries(Object.entries(provider.values).filter(([key]) => !PROVIDER_CREDENTIAL_KEYS.some((credential) => credential === key))),
  })), order: Array.isArray(document.order) ? [...document.order] : [...new Set([...document.providers, ...document.catalog].map(({ id }) => id))],
    revision: document.revision, profile: document.profile,
    catalog: document.catalog.map(({ id, name, group, api_format, api_url, model, icon, available_models, custom_models }) => ({ id, name, group, api_format, api_url, model, icon,
      available_models: [...(available_models || [])], custom_models: [...(custom_models || [])] })),
    icons: document.icons.map(({ id, name, url }) => ({ id, name, url })), formats: [...document.formats] };
}

export function useProviders(api: ApiClient, active: boolean) {
  const [document, setDocument] = useState<ProvidersDocument>();
  const [selectedId, commitSelectedId] = useState('');
  const [mode, setMode] = useState<SystemMode['mode']>();
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const request = useRef<AbortController | null>(null);
  const loaded = useRef(false);
  const mounted = useRef(true);
  const state = useRef({ document, selectedId, mode, conflict });
  state.current = { document, selectedId, mode, conflict };
  const commit = (next: ProvidersDocument, prefer = state.current.selectedId) => {
    const safe = safeDocument(next);
    const selected = safe.providers.some((provider) => provider.id === prefer) ? prefer
      : safe.order.find((id) => safe.providers.some((provider) => provider.id === id)) || safe.providers[0]?.id || '';
    state.current.document = safe; state.current.selectedId = selected;
    setDocument(safe); commitSelectedId(selected);
  };
  const begin = (value: Operation) => {
    if (request.current) return undefined;
    const controller = new AbortController(); request.current = controller;
    setOperation(value); setError(''); return controller;
  };
  const finish = (controller: AbortController) => {
    if (request.current === controller) {
      request.current = null;
      if (mounted.current) setOperation(null);
    }
  };
  const fail = (failure: unknown) => {
    if (failure instanceof ApiError && failure.status === 409) {
      state.current.conflict = true; setConflict(true); setError(t('gui.providers.conflict'));
    } else setError(errorMessage(failure));
  };
  const writable = () => {
    if (request.current || state.current.conflict) return false;
    if (state.current.mode !== 'full') { setError(t('gui.providers.readonly')); return false; }
    if (!state.current.document?.revision) { setError(t('gui.providers.revisionMissing')); return false; }
    return true;
  };
  const refresh = useCallback(async () => {
    const controller = begin('load'); if (!controller) return false;
    state.current.mode = undefined; setMode(undefined);
    try {
      const [next, access] = await Promise.all([
        api.request<ProvidersDocument>('/providers', { signal: controller.signal }),
        api.request<SystemMode>('/system/mode', { signal: controller.signal }),
      ]);
      controller.signal.throwIfAborted();
      if (!next.revision) throw new ApiError(t('gui.providers.revisionMissing'));
      commit(next); state.current.mode = access.mode; setMode(access.mode);
      state.current.conflict = false; setConflict(false); loaded.current = true; return true;
    } catch (failure) { if (!controller.signal.aborted) fail(failure); return false; }
    finally { finish(controller); }
  }, [api]);
  useEffect(() => {
    if (active && !loaded.current && !request.current) void refresh();
  }, [active, refresh]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; request.current?.abort(); };
  }, []);
  const setSelectedId = (id: string) => {
    if (request.current || !state.current.document?.providers.some((provider) => provider.id === id)) return;
    state.current.selectedId = id; commitSelectedId(id); setError('');
  };
  const mutate = async (kind: 'save' | 'create' | 'duplicate' | 'reorder' | 'select', path: string, method: 'POST' | 'PUT', values: Record<string, unknown>) => {
    if (!writable()) return false;
    const baseline = state.current.document!;
    const controller = begin(kind); if (!controller) return false;
    try {
      const next = await api.request<ProvidersDocument>(path, { method,
        body: { ...values, expected_revision: baseline.revision }, signal: controller.signal });
      controller.signal.throwIfAborted();
      if (!next.revision) throw new ApiError(t('gui.providers.revisionMissing'));
      if (next.profile !== baseline.profile) throw new ApiError(t('gui.providers.conflict'), 409);
      const added = kind === 'create' || kind === 'duplicate' ? next.providers.find((provider) => !baseline.providers.some((existing) => existing.id === provider.id))?.id : undefined;
      commit(next, added || state.current.selectedId); return true;
    } catch (failure) { if (!controller.signal.aborted) fail(failure); return false; }
    finally { finish(controller); }
  };
  const save = (id: string, values: ProviderChanges) => {
    if (!state.current.document?.providers.some((provider) => provider.id === id)) { setError(t('gui.providers.chooseProvider')); return Promise.resolve(false); }
    const changes = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
    return mutate('save', `/providers/${encodeURIComponent(id)}`, 'PUT', { values: changes });
  };
  const create = (name: string, templateId?: string) => mutate('create', '/providers', 'POST', { name, ...(templateId ? { template_id: templateId } : {}) });
  const duplicate = (id: string, name: string) => {
    if (!state.current.document?.providers.some((provider) => provider.id === id)) { setError(t('gui.providers.chooseProvider')); return Promise.resolve(false); }
    return mutate('duplicate', `/providers/${encodeURIComponent(id)}/duplicate`, 'POST', { name });
  };
  const reorder = (ids: string[]) => mutate('reorder', '/providers/order', 'PUT', { ids: [...ids] });
  const selectFor = (id: string, task: ProviderTask | 'both') => {
    if (!state.current.document?.providers.some((provider) => provider.id === id)) { setError(t('gui.providers.chooseProvider')); return Promise.resolve(false); }
    return mutate('select', `/providers/${encodeURIComponent(id)}/select`, 'POST', { task });
  };
  const logo = async (path: string, body: FormData | { path: string }): Promise<ProviderIcon | undefined> => {
    if (!writable()) return;
    const controller = begin('logo'); if (!controller) return;
    try {
      const icon = await api.request<ProviderIcon>(path, { method: 'POST', body, signal: controller.signal });
      controller.signal.throwIfAborted(); return icon;
    } catch (failure) { if (!controller.signal.aborted) fail(failure); }
    finally { finish(controller); }
  };
  const uploadLogo = (file: File) => { const body = new FormData(); body.append('file', file); return logo('/providers/logos/upload', body); };
  const loadLogoPath = (path: string) => logo('/providers/logos/from-path', { path });

  return { document, providers: document?.providers || [], order: document?.order || [], catalog: document?.catalog || [], icons: document?.icons || [], formats: document?.formats || [],
    revision: document?.revision, profile: document?.profile, selectedId, setSelectedId, mode,
    loading: operation === 'load', busy: operation !== null, operation, error, conflict, readonly: mode !== 'full',
    refresh, create, duplicate, reorder, save, selectFor, uploadLogo, loadLogoPath };
}
