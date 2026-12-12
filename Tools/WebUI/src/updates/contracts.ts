import { ApiError } from '../api/client';
import { t } from '../i18n';

export type UpdateChannel = 'stable' | 'beta' | 'dev';
export type UpdateSource = 'cnb' | 'github';

export interface ProjectAbout {
  project_name: string;
  project_url: string;
  logo_url: string;
  current_version: string;
  current_commit: string | null;
  desktop: boolean;
}
export interface UpdatePreferences {
  source: UpdateSource;
  channel: UpdateChannel;
  auto_check: boolean;
  revision: string;
}
export interface UpdateTarget {
  id: string;
  version: string;
  tag: string | null;
  commit: string | null;
  title: string;
  notes: string;
  url: string;
  installable: boolean;
  unavailable_reason: string | null;
  installation_kind: 'source' | 'installer' | 'portable';
}
export interface UpdateCheck {
  source: UpdateSource;
  channel: UpdateChannel;
  current_version: string;
  current_commit: string | null;
  update_available: boolean;
  target: UpdateTarget | null;
}
export interface UpdateResult {
  success: boolean;
  action: 'updated' | 'restart_to_apply' | 'installer_launched';
  restart_required: boolean;
  message?: string;
}
export interface UpdateDialogState {
  source: UpdateSource;
  channel: UpdateChannel;
  target: UpdateTarget;
  phase: 'confirm' | 'progress' | 'completed' | 'failed';
  result?: UpdateResult;
  uncertain?: boolean;
}
export const updateSources: UpdateSource[] = ['cnb', 'github'];
export const updateChannels: UpdateChannel[] = ['stable', 'beta', 'dev'];
export function externalUpdateLink(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

export function parseProjectAbout(value: unknown): ProjectAbout {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  if (typeof item.project_name !== 'string' || !item.project_name.trim()
    || typeof item.current_version !== 'string' || !item.current_version.trim()
    || typeof item.project_url !== 'string' || !externalUpdateLink(item.project_url)
    || typeof item.logo_url !== 'string' || !item.logo_url.trim()
    || (item.current_commit !== null && typeof item.current_commit !== 'string') || typeof item.desktop !== 'boolean') {
    throw new ApiError(t('gui.errors.invalidResponse'), 0, [], 'INVALID_RESPONSE', 'application');
  }
  return item as unknown as ProjectAbout;
}

export function parseUpdatePreferences(value: unknown): UpdatePreferences {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  if (!updateChannels.includes(item.channel as UpdateChannel) || (item.source !== undefined && !updateSources.includes(item.source as UpdateSource)) || typeof item.auto_check !== 'boolean'
    || typeof item.revision !== 'string' || !item.revision.trim()) {
    throw new ApiError(t('gui.errors.invalidResponse'), 0, [], 'INVALID_RESPONSE', 'application');
  }
  return { ...item, source: item.source ?? 'github' } as unknown as UpdatePreferences;
}
