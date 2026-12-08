import { useEffect, useState } from 'react';
import { ApiClient, ApiError, errorMessage } from './client';
import { t } from '../i18n';
import type { NavigationGuard } from '../appearance/navigation';

export type CacheVariant = 'main' | 'proofread';
export type CacheField = 'source_text' | 'translated_text' | 'polished_text';
export type CacheNavigationGuard = NavigationGuard;
export function isProofreadLocation(hash: string): boolean {
  return hash === '#/proofread' || hash.startsWith('#/proofread?') || hash.startsWith('#/tasks/cache?');
}
export interface CacheItem {
  project_id: string; revision: string; file_path: string; text_index: number;
  source_text: string; translated_text: string; polished_text: string;
  translation_status: number; cache_variant: CacheVariant;
  manually_edited?: boolean;
}
export interface CacheStatistics {
  project_id: string; project_name: string; revision: string; total_items: number;
  status_counts: Record<string, number>; hierarchy: Record<string, string[]>; cache_variant: CacheVariant;
}
interface CachePage { items: CacheItem[]; total: number; offset: number; limit: number }
export interface CacheVariants { variants: { variant: CacheVariant; path: string; revision: string; size: number }[] }
export interface CacheSelection { query: string; scope: 'all' | CacheField; flagged: boolean; file: string; page: number }
export const CACHE_PAGE_SIZE = 30;

export function cacheProjectDirectory(path: string): string {
  return path.replace(/[\\/]cache[\\/]AinieeCacheData(?:_proofread)?\.json$/, '');
}

export function cacheQuery(projectPath: string, variant: CacheVariant, values: Record<string, string | number | boolean> = {}) {
  return new URLSearchParams({ project_path: projectPath, cache_variant: variant,
    ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)])) }).toString();
}

export function useCachePage(api: ApiClient, projectPath: string, variant: CacheVariant, selection: CacheSelection, active: boolean, taskId?: string) {
  const [attempt, setAttempt] = useState(0);
  const scope = JSON.stringify([projectPath, variant]);
  const view = JSON.stringify([projectPath, variant, selection]);
  const key = JSON.stringify([view, attempt]);
  const [state, setState] = useState<{ key: string; scope: string; view: string; loading: boolean; error: string; page?: CachePage; statistics?: CacheStatistics; variants?: CacheVariants }>({ key, scope, view, loading: true, error: '' });
  useEffect(() => {
    if (!active || !projectPath) return;
    const controller = new AbortController();
    setState((previous) => ({ key, scope, view, loading: true, error: '', page: previous.view === view ? previous.page : undefined,
      ...(previous.scope === scope ? { statistics: previous.statistics, variants: previous.variants } : {}) }));
    const search = !!selection.query || selection.flagged;
    const params = cacheQuery(projectPath, variant, {
      offset: selection.page * CACHE_PAGE_SIZE, limit: CACHE_PAGE_SIZE,
      ...(search ? { query: selection.query, scope: selection.scope, flagged: selection.flagged }
        : selection.file ? { file_path: selection.file } : {}),
    });
    const readPage = async () => {
      const page = await api.request<CachePage>(`/review/cache/${search ? 'search' : 'items'}?${params}`, { signal: controller.signal, diagnostic: { taskId, stage: 'cache', blocking: true } });
      if (!search && selection.file.includes('/') && page.total === 0) {
        const alternative = new URLSearchParams(params);
        alternative.set('file_path', selection.file.replaceAll('/', '\\'));
        return api.request<CachePage>(`/review/cache/items?${alternative}`, { signal: controller.signal, diagnostic: { taskId, stage: 'cache', blocking: true } });
      }
      return page;
    };
    void Promise.all([
      readPage(),
      api.request<CacheStatistics>(`/review/cache/statistics?${cacheQuery(projectPath, variant)}`, { signal: controller.signal, diagnostic: { taskId, stage: 'cache', blocking: true } }),
      api.request<CacheVariants>(`/review/cache/variants?${cacheQuery(projectPath, variant)}`, { signal: controller.signal, diagnostic: { taskId, stage: 'cache', blocking: true } }).then((variants) => {
        if (!controller.signal.aborted) setState((previous) => ({ ...previous, variants }));
        return variants;
      }),
    ]).then(([page, statistics, variants]) => {
      if (controller.signal.aborted) return;
      if (page.items.some((item) => item.project_id !== statistics.project_id || item.revision !== statistics.revision || item.cache_variant !== variant)) {
        throw new ApiError(t('gui.cacheEditor.conflict'), 409);
      }
      setState({ key, scope, view, page, statistics, variants, loading: false, error: '' });
    }).catch((failure) => {
      if (!controller.signal.aborted) setState((previous) => ({ ...previous, key, scope, view, page: undefined, loading: false, error: errorMessage(failure) }));
    });
    return () => controller.abort();
  }, [api, projectPath, variant, selection.query, selection.scope, selection.flagged, selection.file, selection.page, attempt, active, key, scope, view, taskId]);
  return { ...(state.key === key ? state : { loading: true, error: '', page: state.view === view ? state.page : undefined,
    statistics: state.scope === scope ? state.statistics : undefined, variants: state.scope === scope ? state.variants : undefined }),
    refresh: () => setAttempt((value) => value + 1) };
}
