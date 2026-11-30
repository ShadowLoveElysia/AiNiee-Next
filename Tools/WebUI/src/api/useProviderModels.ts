import { useState } from 'react';
import { ApiClient } from './client';
import { useJob } from './useJob';

export function useProviderModels(api: ApiClient, providerId: string, profile: string | undefined, revision: string | undefined, active = true) {
  const key = JSON.stringify([providerId, profile, revision]);
  const job = useJob<{ models: string[] }>(api, key, active);
  const [loadedKey, setLoadedKey] = useState('');
  const loadModels = async () => {
    if (!providerId || !profile || !revision) return;
    const result = await job.start('/system/platforms/models', { platform: providerId, confirmed: true }, 60000);
    if (!result || !Array.isArray(result.models)) return;
    setLoadedKey(key);
    return [...new Set(result.models.filter((model): model is string => typeof model === 'string' && !!model.trim()))];
  };
  return { models: job.result?.models || [], error: job.error, loaded: loadedKey === key, loading: job.busy, loadModels };
}
