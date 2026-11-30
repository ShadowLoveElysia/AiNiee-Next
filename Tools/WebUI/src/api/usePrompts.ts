import { useEffect, useRef, useState } from 'react';
import { ApiClient, errorMessage } from './client';
import { useResource } from './useResource';
import type { SystemMode } from './contracts';

export type PromptCategory = 'Translate' | 'Polishing';
export interface PromptDocument { filename: string; category: PromptCategory; content: string; revision: string; readonly: boolean }
interface PromptSettings { profile: string; revision: string; selections: Record<string, { last_selected_id?: string | number; prompt_content?: string }> }

export function usePrompts(api: ApiClient, active: boolean) {
  const profiles = useResource<string[]>(api, '/profiles', active);
  const mode = useResource<SystemMode>(api, '/system/mode', active);
  const [category, setCategory] = useState<PromptCategory>('Translate');
  const files = useResource<string[]>(api, `/prompts/${category}`, active);
  const [profile, setProfile] = useState('');
  const settings = useResource<PromptSettings>(api, `/prompt-documents/settings${profile ? `?profile=${encodeURIComponent(profile)}` : ''}`, active);
  const [document, setDocument] = useState<PromptDocument>();
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const dirty = !!document && document.content !== content;
  const readonly = mode.data?.mode !== 'full' || !!mode.error;
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, busy]);
  const perform = async <T,>(work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> => {
    if (request.current) return;
    const controller = new AbortController(); request.current = controller; setBusy(true); setError('');
    try { return await work(controller.signal); }
    catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { if (request.current === controller) { request.current = null; setBusy(false); } }
  };
  const open = async (filename: string) => {
    const next = await perform((signal) => api.request<PromptDocument>(`/prompt-documents/${category}/${encodeURIComponent(filename)}`, { signal }));
    if (next) { setDocument(next); setContent(next.content); }
  };
  const save = async () => {
    if (!document || document.readonly || readonly) return false;
    const next = await perform((signal) => api.request<PromptDocument>(`/prompt-documents/${document.category}/${encodeURIComponent(document.filename)}`, {
      method: 'PUT', body: { content, expected_revision: document.revision }, signal,
    }));
    if (!next) return false;
    setDocument(next); setContent(next.content); files.retry(); return true;
  };
  const apply = async () => {
    if (!document || document.readonly || dirty || readonly || !settings.data) return false;
    const next = await perform((signal) => api.request<PromptSettings>('/prompt-documents/apply', { method: 'POST', signal,
      body: { profile: settings.data!.profile, category: document.category, filename: document.filename,
        template_revision: document.revision, expected_revision: settings.data!.revision },
    }));
    if (next) { settings.retry(); return true; }
    return false;
  };
  return { profiles, profile, setProfile, category, files, settings, document, content, setContent, dirty, busy, error, readonly, open, save, apply,
    selectCategory: (next: PromptCategory) => { setCategory(next); setDocument(undefined); setContent(''); setError(''); },
    create: (filename: string) => { setDocument({ filename, category, content: '', revision: 'missing', readonly: false }); setContent(''); setError(''); },
  };
}
