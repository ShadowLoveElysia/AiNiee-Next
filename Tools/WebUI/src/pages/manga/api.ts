import { ApiClient, ApiError, errorMessage } from '../../api/client';
import { t } from '../../i18n';

export const base = '/comic/v1';
export const projectPath = (id: string) => `${base}/projects/${encodeURIComponent(id)}`;
export const imagePath = (id: string, size: 'working' | 'thumbnail' = 'working') =>
  `/api${base}/assets/${encodeURIComponent(id)}/${size}`;
export const key = () => 'edit_' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
export const m = (name: string, values?: Record<string, string | number>) => t('gui.manga.' + name, values);

export interface Project {
  id: string; name: string; source_language: string; target_language: string; revision: number; read_only: boolean;
}
export type Box = [number, number, number, number];
export interface Lettering { bounds?: Box | null; direction?: TextDirection; spacing?: number; font_size?: number | null }
export interface Item {
  layout?: Lettering;
  item_id: string; reading_order: number; approx_bbox: Box; block_type: 'dialogue' | 'narration' | 'sfx' | 'other';
  source_text: string; target_text: string; locked: boolean; speaker: string; tone: string;
}
export interface Script {
  page_id: string; source_sha256: string; rules_digest: string; context_digest?: string | null;
  page_summary: string; items: Item[];
}
export interface Candidate {
  id: string; asset_id: string; clean_plate?: string; status: 'stale' | 'accepted' | 'needs_review';
}
export type MangaMode = 'direct' | 'traditional';
export type TextDirection = 'auto' | 'horizontal' | 'vertical';
export type LocalOCR = 'rapidocr' | 'hayai';
export type Recognition = LocalOCR | 'cloud_ocr' | 'vision';
interface TraditionalRun {
  direction: TextDirection; ocr: Recognition; translate: boolean; revision?: string;
  reviewed?: Item[];
  vision?: { vision: string; vision_url: string; model: string; vision_api_key?: string };
}
export interface Page {
  id: string; revision: number; source: { id: string; content_hash: string };
  size: { width: number; height: number }; script: Script | null;
  script_revision: number; script_hash: string | null; candidates: Candidate[];
  active_page_final: string | null; text_presence: 'unknown' | 'detected' | 'none_confirmed'; language_stale?: boolean;
}
export interface Job {
  id: string; status: string; stage: string; page_id: string | null; total: number;
  finished: number; calls: number; max_calls: number; error: string | null;
}
interface JobDetail extends Job {
  results: Record<string, { state: string; issues?: string[]; qa_passed?: boolean; candidate_id?: string }>;
  reports: { layout?: Record<string, { bounds: Box; size: number }>; page_id: string; candidate_id?: string; issues?: string[]; passed?: boolean; size_adjusted?: boolean }[];
  cancel_requested: boolean;
}
export interface Volume {
  project: Project; pages: Page[]; snapshot_cursor: string; tasks: Job[]; stale_pages: string[];
}
export interface Catalog {
  projects: Project[]; snapshot_cursor: string;
}
interface Capabilities {
  can_edit_languages?: boolean; can_edit_layout?: boolean;
  stages: Record<'render', { status: string }> & Partial<Record<'traditional' | 'local_ocr' | 'host_text' | 'hayai' | 'vision_ocr', { status: string }>>;
  max_upload_bytes: number; export_transports: string[];
}

export function mangaMessage(code: string, fallback = m('unknownIssue')) {
  if (code === 'confirm_no_text') return m('checkEmpty');
  if (code === 'candidate_size_mismatch') return m('direct.sizeMismatch');
  return t('gui.manga.error.' + code.toUpperCase(), {}, fallback);
}

export function problem(error: unknown) {
  if (error instanceof ApiError && error.code) {
    return mangaMessage(error.code, errorMessage(error));
  }
  return errorMessage(error);
}

export function pageState(page: Page, stale: boolean) {
  if (stale || page.language_stale) return 'outdated';
  if (page.text_presence === 'none_confirmed') return 'noText';
  if (page.active_page_final) return 'accepted';
  if (page.candidates.some(c => c.status === 'needs_review')) return 'review';
  if (page.candidates.length) return 'outdated';
  return page.script ? 'scripted' : 'pending';
}

export function buildScript(page: Page, items: Item[]): Script {
  return {
    ...(page.script ?? {
      page_id: page.id, source_sha256: page.source.content_hash,
      rules_digest: '0'.repeat(64), page_summary: '',
    }),
    items: items.map((item, i) => ({ ...item, reading_order: i + 1 })),
  };
}

export function mangaClient(api: ApiClient) {
  const get = <T,>(path: string, signal?: AbortSignal) => api.request<T>(path, { signal, observeErrors: false });
  function send<T>(path: string, body: unknown, method: 'POST' | 'PUT' | 'PATCH' = 'POST') {
    return api.request<T>(path, { method, body, timeout: body instanceof Blob ? 180000 : 30000, observeErrors: false });
  }
  const edit = (revision: number) => ({ expected_revision: revision, client_edit_id: key() });
  const upload = (project: Project, file: File | string) => {
    const path = projectPath(project.id) + '/assets';
    return typeof file === 'string'
      ? api.request<{ id: string }>(path + '/from-path', { method: 'POST', body: { path: file }, timeout: 180000, observeErrors: false })
      : send<{ id: string }>(path, file);
  };
  const pagePath = (project: Project, page: Page) => projectPath(project.id) + '/pages/' + encodeURIComponent(page.id);
  return {
    async connect(signal: AbortSignal) {
      const caps = await get<Capabilities>(base + '/capabilities', signal);
      if (!caps.export_transports?.includes('download')) throw new Error(m('version'));
      const catalog = await get<Catalog>(base + '/bootstrap', signal);
      return { caps, catalog };
    },
    async load(id: string, signal: AbortSignal) {
      const path = projectPath(id);
      const volume = await get<Volume>(path + '/bootstrap', signal);
      const job = volume.tasks[0];
      const detail = job && await get<JobDetail>(path + '/jobs/' + encodeURIComponent(job.id), signal);
      return { volume, detail };
    },
    create: (name: string, source_language: string, target_language: string) =>
      send<Project>(base + '/projects', { name, source_language, target_language }),
    changeLanguages: (project: Project, source_language: string, target_language: string) =>
      send(projectPath(project.id) + '/languages', { ...edit(project.revision), source_language, target_language }, 'PATCH'),
    async append(project: Project, files: (File | string)[], progress: (n: number) => void) {
      const ids: string[] = [];
      for (const file of files) {
        ids.push((await upload(project, file)).id);
        progress(ids.length);
      }
      await send(projectPath(project.id) + '/pages:batch', { ...edit(project.revision), asset_ids: ids });
    },
    save(project: Project, page: Page, items: Item[]) {
      const locked = new Set(items.filter(item => item.locked).map(item => item.item_id));
      const unlock = page.script?.items.filter(item => item.locked && !locked.has(item.item_id)) ?? [];
      return send(pagePath(project, page) + '/script', {
        ...edit(page.revision), script: buildScript(page, items), unlock_item_ids: unlock.map(item => item.item_id),
      }, 'PUT');
    },
    accept: (project: Project, page: Page, id: string) => send(pagePath(project, page) + '/candidates:accept',
      { ...edit(page.revision), candidate_id: id }),
    noText: (project: Project, page: Page) => send(pagePath(project, page) + '/text-presence',
      { ...edit(page.revision), text_presence: page.text_presence === 'none_confirmed' ? 'unknown' : 'none_confirmed' }, 'PATCH'),
    previewOCR: (volume: Volume, page: Page, ocr: LocalOCR) =>
      api.request<{ items: Omit<Item, 'target_text' | 'locked'>[] }>(pagePath(volume.project, page) + '/ocr', {
        method: 'POST', body: { expected_cursor: volume.snapshot_cursor, ocr }, timeout: 180000, observeErrors: false,
      }),
    run: (volume: Volume, action: 'run' | 'replan' | 'redraw', max_calls: number, volume_index: number, page_id?: string,
      local?: TraditionalRun) =>
      send<Job>(projectPath(volume.project.id) + '/jobs', {
        expected_cursor: volume.snapshot_cursor, page_id, max_calls, volume_index, action,
        allow_cloud: local ? local.translate : true,
        traditional: local && { direction: local.direction, ocr: local.ocr }, text_revision: local?.revision,
        reviewed: local?.reviewed?.map(({ source_text, approx_bbox, speaker, tone, block_type }, i) =>
          ({ source_text, approx_bbox, speaker, tone, block_type, reading_order: i + 1 })),
        vision: local?.vision, allow_images: local?.vision ? true : undefined,
      }),
    cancel: (project: Project, job: Job) => send(projectPath(project.id) + '/jobs/' + encodeURIComponent(job.id) + ':cancel', {}),
  };
}
