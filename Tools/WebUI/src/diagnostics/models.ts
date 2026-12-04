import { useEffect, useState } from 'react';
import { ApiClient, errorMessage } from '../api/client';
import type { ProvidersDocument } from '../api/providerContracts';
import { sanitizeDiagnosticText } from './safety';

export interface DiagnosticPlatform { id: string; name: string; model: string; models: string[] }
export function useDiagnosticModels(api: ApiClient, active: boolean) {
  const [platforms, setPlatforms] = useState<DiagnosticPlatform[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void api.request<ProvidersDocument>('/providers', { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      setPlatforms(value.providers.map((item) => ({ id: item.id, name: item.name, model: item.model,
        models: [...new Set([item.model, ...item.available_models, ...item.custom_models])].filter(Boolean) })));
      setError('');
    }).catch((failure) => { if (!controller.signal.aborted) setError(sanitizeDiagnosticText(errorMessage(failure))); });
    return () => controller.abort();
  }, [api, active]);
  return { platforms, error };
}

