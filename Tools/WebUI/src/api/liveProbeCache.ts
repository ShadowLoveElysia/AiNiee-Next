import type { ApiClient } from './client';
import type { LiveJob, LiveRuntimeOptions } from './liveContracts';

export interface LiveProbeScope {
  runtime_id: string;
  workspace_id: string;
  python: string;
  runtime_root?: string;
}

interface ProbeCache {
  generation: number;
  entries: Map<string, LiveJob>;
}

const caches = new WeakMap<ApiClient, ProbeCache>();
const maxEntries = 16;

function cacheFor(api: ApiClient): ProbeCache {
  let cache = caches.get(api);
  if (!cache) {
    cache = { generation: 0, entries: new Map() };
    caches.set(api, cache);
  }
  return cache;
}

export function liveProbePython(path: string): string {
  return /^(?:[a-z]:[\\/]|\\\\|\/\/[^/])/i.test(path) ? path.replace(/\\/g, '/').toLowerCase() : path;
}

export function liveProbeKey(scope: LiveProbeScope | undefined, options: LiveRuntimeOptions): string | null {
  if (!scope || !scope.runtime_id.trim() || !scope.workspace_id.trim() || !scope.python.trim()) return null;
  return JSON.stringify({
    runtime_id: scope.runtime_id,
    workspace_id: scope.workspace_id,
    python: liveProbePython(scope.python),
    runtime_root: liveProbePython(scope.runtime_root || ''),
    family: options.family || 'index',
    recognizer: options.recognizer || 'sensevoice',
    device: options.device || 'auto',
    asr_device: options.asr_device || 'auto',
    asr_endpoint: options.asr_endpoint || 'http://127.0.0.1:8001/v1',
    model_root: options.model_root || '',
  });
}

export function liveProbeGeneration(api: ApiClient): number {
  return caches.get(api)?.generation ?? 0;
}

export function readLiveProbe(api: ApiClient, key: string | null): LiveJob | undefined {
  if (!key) return undefined;
  const entries = caches.get(api)?.entries;
  const job = entries?.get(key);
  if (!job) return undefined;
  entries!.delete(key);
  entries!.set(key, job);
  return structuredClone(job);
}

export function writeLiveProbe(api: ApiClient, key: string | null, job: LiveJob, generation?: number): void {
  if (!key || job.kind !== 'media_runtime' || job.metadata.action !== 'probe' || job.status !== 'completed' || job.running !== false || job.error != null) return;
  const result = job.result;
  if (!result || result.ready !== true || (result.compute_error != null && result.compute_error !== '') ||
    (result.missing !== undefined && (!Array.isArray(result.missing) || result.missing.length > 0))) return;
  const cache = cacheFor(api);
  if (generation !== undefined && generation !== cache.generation) return;
  const snapshot = structuredClone({ ...job, events: [] });
  cache.entries.delete(key);
  cache.entries.set(key, snapshot);
  if (cache.entries.size > maxEntries) cache.entries.delete(cache.entries.keys().next().value!);
}

export function invalidateLiveProbe(api: ApiClient, key?: string | null): void {
  const cache = cacheFor(api);
  cache.generation++;
  if (key) cache.entries.delete(key);
  else cache.entries.clear();
}
