import { ApiClient, ApiError, errorMessage } from '../../api/client';
import { t } from '../../i18n';

export const base = '/comic/v1';
export const projectPath = (id: string) => `${base}/projects/${encodeURIComponent(id)}`;
const assetPath = (id: string, size: 'working' | 'thumbnail') =>
  `${base}/assets/${encodeURIComponent(id)}/${size}`;
export const imagePath = (id: string, size: 'working' | 'thumbnail' = 'working') => '/api' + assetPath(id, size);
export const key = () => 'edit_' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
export const m = (name: string, values?: Record<string, string | number>) => t('gui.manga.' + name, values);

export interface Project {
  id: string; name: string; source_language: string; target_language: string; revision: number; read_only: boolean;
}
export type Box = [number, number, number, number];
export interface Lettering {
  bounds?: Box | null; direction?: TextDirection; spacing?: number; font_size?: number | null;
  font_size_mode?: 'limit' | 'fixed';
}
export interface Item {
  addressee?: string;
  layout?: Lettering;
  is_mark?: boolean; mark_translated?: boolean; keep_original?: boolean;
  item_id: string; reading_order: number; approx_bbox: Box; block_type: 'dialogue' | 'narration' | 'sfx' | 'other';
  source_text: string; target_text: string; locked: boolean; speaker: string; tone: string;
}
export interface Script {
  page_id: string; source_sha256: string; rules_digest: string; context_digest?: string | null;
  page_summary: string; items: Item[];
}
export interface SavedInk {
  item_id: string; asset_id: string; bounds: Box; size: number; direction: 'horizontal' | 'vertical';
  font: string; color: number; breaks: number[];
}
export interface Candidate {
  ink?: SavedInk[]; script_revision: number; script_hash: string;
  id: string; asset_id: string; clean_plate?: string; status: 'stale' | 'accepted' | 'needs_review';
}
export type MangaMode = 'direct' | 'traditional';
export type Workflow = 'auto' | 'smart' | 'manual';
export interface VolumeResult {
  inspection_id?: string | null;
  number: number; filename: string; page_id: string; issues: string[]; candidate_id?: string;
  state: 'approved' | 'automatic' | 'blank' | 'preserved' | 'warning' | 'original';
  item_issues: Record<string, string[]>; repairs: Record<string, string[]>; recovered: number;
}
export interface Delivery {
  job_id: string; project_id: string; revision: number; pages: VolumeResult[];
  warnings: number; originals: number; repaired_items: number;
}
export type TextDirection = 'auto' | 'horizontal' | 'vertical';
export const fontPresets = ['auto', 'rounded', 'sans', 'serif', 'handwriting', 'xiaolai', 'pop'] as const;
export const punctuationModes = ['breaks', 'original', 'compact'] as const;
export interface LetteringOptions {
  font: typeof fontPresets[number];
  punctuation: typeof punctuationModes[number];
}
export type LocalOCR = 'rapidocr' | 'hayai';
export type Recognition = LocalOCR | 'cloud_ocr' | 'vision';
export const languageStages = ['run','ocr','translate','bilingual','review','compare','audit','fix','extract','render'] as const;
export type LanguageStage = typeof languageStages[number];
export type RoleSlot = 'ocr' | 'text' | 'review' | 'visual' | 'edit';
export interface LanguagePlan {
  stage?: LanguageStage; ocr_api?: string; text_api?: string; review_api?: string; visual_api?: string;
  ocr_fallback?: boolean;
  rules_profile?: string; glossary?: boolean; rag?: boolean; consistency?: boolean; series?: string; tools?: boolean;
  refresh_ocr?: boolean; auto_review?: boolean; affected?: string[]; cost_per_call?: Partial<Record<RoleSlot,number>>;
}
export interface LanguageReport {
  ocr_preflight?: { status: string; eligible: number; planned: number; translation_reserved: number; crop_only?: number; backend?: string; context?: number };
  ocr_counts?: Partial<Record<'primary_blocks' | 'v6_lines' | 'split_blocks' | 'sfx_kept' | 'supplement_kept' | 'recrops'
    | 'charspot_reads' | 'charspot_conflicts' | 'charspot_empty' | 'ocr_pending'
    | 'review_candidates' | 'review_selected' | 'review_requests' | 'review_retries', number>>;
  hits?: TermHit[]; conflicts?: TermHit[]; proposal?: Script; revision?: number; uncertain?: string[];
  terms?: {src: string;dst: string;info: string}[]; characters?: Record<string,unknown>[];
}
export interface OCRChoice {
  id: string; text: string; source: 'hayai' | 'charspot' | 'fallback' | 'rapidocr' | 'draft';
  precision?: 'fp32' | 'int8' | null; device?: string | null; version?: string | null;
  spans: [number, number][]; recrop: boolean; selectable: boolean;
}
export interface OCRConflict {
  item_id: string; binding: string; reading_order: number; role: string;
  bounds: Box; detection: Box; panel: Box | null; reasons: string[]; choices: OCRChoice[];
  highlights: Box[]; scope: 'line' | 'glyph'; priority: 'high' | 'normal' | 'low'; selected: boolean;
}
export interface OCRReview {
  page_id: string; revision: number; project_revision: number; items: OCRConflict[];
  decisions: Record<string, 'keep' | 'confirmed'>; can_undo: boolean; can_redo: boolean;
}
export type OCRDecision = { action: 'use'; choice_id: string } | { action: 'edit'; text: string } | { action: 'keep' };
export interface TermHit { src: string; dst: string; info: string; item_id: string; locked?: boolean }
export function textPlan(volume: Volume): LanguagePlan | undefined {
  const saved = volume.language?.language;
  if (!volume.language) return;
  return { text_api: saved?.text_api, rules_profile: saved?.rules_profile, consistency: saved?.consistency,
    glossary: saved?.glossary, rag:saved?.rag, series: saved?.series, tools: saved?.tools };
}
export interface RecheckPlan {
  provider: 'local' | 'cloud'; model: string; api?: string;
  scope: 'crop' | 'panel' | 'page'; per_page: number; max_calls: number;
}
export type RecheckGrant = { ocr_recheck: RecheckPlan; allow_recheck: true };
export interface TraditionalRun {
  recheck?: RecheckGrant;
  language?: LanguagePlan; allowImages?: boolean;
  lettering?: LetteringOptions;
  workflow?: Workflow; autoRepair?: boolean; visualCheck?: boolean; shorten?: boolean; queue?: { project_id: string; expected_cursor: string }[];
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
  updated_at?: string;
  workflow?: Workflow; delivery_error?: string;
  id: string; status: string; stage: string; page_id: string | null; total: number;
  finished: number; calls: number; max_calls: number; error: string | null;
}
export interface Layer { bounds: Box; image: string }
export interface LayoutRecord {
  bounds: Box; size: number; direction: TextDirection; safe: Box;
  lines?: { start: number; end: number; bounds: Box; ink: Box; origin: [number, number] }[];
  flow?: 'manual' | 'rectangle' | 'contour' | 'scene';
}
export interface Ink extends Layer, LayoutRecord { outline?: [number, number][]; id: string; balloon?: Box }
export interface Layers { paper_key: string; patches: Layer[]; letters: Ink[] }
export interface JobDetail extends Job {
  updated_at: string;
  pause_requested?: boolean; terminate_requested?: boolean; region_text?: string;
  usage?: Record<string,{calls:number;seconds:number;estimated?:number;input_tokens?:number;output_tokens?:number}>;
  options?: { language?: LanguagePlan; ocr_recheck?: RecheckPlan; volume_index?: number; until?: string; traditional?: { ocr: Recognition; direction: TextDirection; auto_repair?: boolean; workflow?: Workflow; visual_check?: boolean; shorten?: boolean }; local_only?: boolean; local_model?: string; region_id?: string; region_revision?: number; vision_model: string; mark_id?: string };
  diagnostic?: { reason: string; request_id?: string; http_status?: number; partial?: boolean };
  devices?: Record<string, string>;
  results: Record<string, LanguageReport & { state: string; item_id?: string; issues?: string[]; qa_passed?: boolean; candidate_id?: string }>;
  reports: { layout?: Record<string, LayoutRecord>; page_id: string; candidate_id?: string; issues?: string[]; passed?: boolean; size_adjusted?: boolean }[];
  cancel_requested: boolean;
}
export interface Volume {
  language?: {language?:LanguagePlan;volume_index?:number;recognized:string[];ocr_resolved?:Record<string,string[]>};
  margin_ids?: Record<string, string[]>; project: Project; pages: Page[]; snapshot_cursor: string; tasks: Job[]; stale_pages: string[];
}
export interface Catalog {
  projects: Project[]; snapshot_cursor: string;
}
export interface Capabilities {
  ocr_recheck?: { model: string; max_per_page: number; preflight_only: true };
  saved_layers?: boolean; language_stages?: boolean;
  ocr_fallback?: boolean;
  lettering_options?: boolean;
  font_presets?: string[];
  unattended?: boolean;
  job_control?: boolean; region_editing?: boolean; can_edit_languages?: boolean; can_edit_layout?: boolean; layered_preview?: boolean; job_recovery?: boolean;
  precise_layout?: boolean;
  stages: Record<'render', { status: string }> & Partial<Record<'traditional' | 'local_ocr' | 'host_text' | 'hayai' | 'hayai-int8' | 'hayai-fp32' | 'charspot' | 'vision_ocr' | 'ocr_review', { status: string }>>;
  max_upload_bytes: number; export_transports: string[];
}

export function hayaiLabel(caps?: Capabilities) {
  if (caps?.stages['hayai-fp32']?.status === 'ready') return 'Hayai FP32';
  if (caps?.stages['hayai-int8']?.status === 'ready') return 'Hayai INT8';
  return 'Hayai';
}

export function availableFonts(caps?: Capabilities) {
  if (!caps) return fontPresets;
  return fontPresets.filter(id => caps.font_presets?.includes(id) ?? id !== 'xiaolai');
}

export function letteringFor(caps: Capabilities | undefined, saved?: LetteringOptions): LetteringOptions | undefined {
  if (!caps?.lettering_options || !saved) return undefined;
  const fonts = availableFonts(caps);
  if (fonts.includes(saved.font)) return saved;
  const font = saved.font === 'xiaolai' && fonts.includes('handwriting') ? 'handwriting' : 'auto';
  return { ...saved, font };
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
  if (page.candidates.length && !page.script) return 'outdated';
  return page.script ? 'scripted' : 'pending';
}

export function buildScript(page: Page, items: Item[]): Script {
  const prior = page.script?.items;
  const locked = new Map(prior?.filter(item => item.locked).map(item => [item.item_id, item]));
  const sameOrder = prior?.length === items.length && prior.every((item, i) => item.item_id === items[i].item_id);
  return {
    ...(page.script ?? {
      page_id: page.id, source_sha256: page.source.content_hash,
      rules_digest: '0'.repeat(64), page_summary: '',
    }),
    items: items.map((item, i) => {
      const original = item.locked && locked.get(item.item_id);
      // Older locked drafts can have a display-only mark inferred by the worker.
      return { ...item, ...(original && { is_mark: original.is_mark }), reading_order: sameOrder ? prior[i].reading_order : i + 1 };
    }),
  };
}

export function protectedItems(page: Page, marks: string[] = []) {
  const inferred = new Set(marks);
  return page.script?.items.filter(item => item.keep_original ||
    (!item.mark_translated && (item.is_mark || inferred.has(item.item_id)))) ?? [];
}

export function draftScript(page: Page, items: Item[]) {
  return buildScript(page, items.map(item => {
    if (item.is_mark && !item.mark_translated) return { ...item, target_text: item.target_text.trim() ? item.target_text : item.source_text };
    return item.target_text.trim() ? item : { ...item, target_text: item.source_text, keep_original: true };
  }));
}

export function mangaClient(api: ApiClient) {
  const get = <T,>(path: string, signal?: AbortSignal) => api.request<T>(path, { signal, observeErrors: false });
  function send<T>(path: string, body: unknown, method: 'POST' | 'PUT' | 'PATCH' = 'POST') {
    return api.request<T>(path, { method, body, timeout: body instanceof Blob ? 180000 : 30000, observeErrors: false });
  }
  const edit = (revision: number) => ({ expected_revision: revision, client_edit_id: key() });
  function unlocked(page: Page, items: Item[]) {
    const locked = new Set(items.filter(item => item.locked).map(item => item.item_id));
    return page.script?.items.filter(item => item.locked && !locked.has(item.item_id)).map(item => item.item_id) ?? [];
  }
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
    png: (id: string, signal: AbortSignal) => api.request<Blob>(assetPath(id, 'working'), {
      responseType: 'blob', signal, timeout: 120000, observeErrors: false,
    }),
    snapshot: (id: string) => get<Volume>(projectPath(id) + '/bootstrap'),
    async load(id: string, signal: AbortSignal) {
      const path = projectPath(id);
      const volume = await get<Volume>(path + '/bootstrap', signal);
      const job = volume.tasks.find(t => t.status === 'running' || t.status === 'outcome_unknown') ?? volume.tasks[0];
      const lookup = (task: Job) => get<JobDetail>(path + '/jobs/' + encodeURIComponent(task.id), signal);
      const detail = job && await lookup(job);
      const other = volume.tasks.find(t => t.id !== job?.id && t.status === 'paused');
      const paused = other && detail?.status !== 'running' ? await lookup(other) : undefined;
      const finished = volume.tasks.find(t =>
        ((t.workflow && t.workflow !== 'manual') ||
          (t.id === detail?.id && detail.options?.traditional && detail.options.until === 'review')) &&
        ['completed', 'needs_review'].includes(t.status) && t.total === volume.pages.length);
      let delivery: Delivery | undefined;
      let deliveryError = '';
      if (finished && detail?.status !== 'running') {
        try {
          const data = await get<Delivery>(path + '/jobs/' + encodeURIComponent(finished.id) + '/report', signal);
          if (data.revision === volume.project.revision && data.project_id === id && data.job_id === finished.id)
            delivery = data;
        } catch (error) {
          if (signal.aborted) throw error;
          deliveryError = problem(error);
        }
      }
      return { volume, detail, paused, delivery, deliveryError };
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
    preview: (project: Project, page: Page, items: Item[], paper_key: string | undefined, signal: AbortSignal, auto_repair?: boolean, lettering?: LetteringOptions) =>
      api.request<Layers>(pagePath(project, page) + '/preview', { method: 'POST', signal, timeout: 180000, observeErrors: false,
        body: { expected_revision: page.revision, script: draftScript(page, items), paper_key, auto_repair, lettering } }),
    compose(project: Project, page: Page, items: Item[], auto_repair?: boolean, lettering?: LetteringOptions) {
      return send<{ candidate_id: string; page_revision: number; layout?: Record<string, LayoutRecord> }>(pagePath(project, page) + '/compose', {
        ...edit(page.revision), script: draftScript(page, items), unlock_item_ids: unlocked(page, items), auto_repair, lettering,
      });
    },
    control: (project: Project, job: Job, action: 'pause' | 'terminate') =>
      send(projectPath(project.id) + '/jobs/' + encodeURIComponent(job.id) + ':' + action, {}),
    direct: (volume:Volume,page:Page|undefined,max_calls:number,volume_index:number,language:LanguagePlan,revision:string) =>
      send<Job>(projectPath(volume.project.id)+'/jobs',{action:'run',page_id:page?.id,expected_cursor:volume.snapshot_cursor,
        max_calls,volume_index,language,allow_images:true,allow_cloud:true,text_revision:revision}),
    original: (project: Project,page: Page,signal?: AbortSignal) =>
      get<{items: Omit<Item,'target_text'|'locked'>[]}|null>(pagePath(project,page)+'/transcript',signal),
    ocrReview: (project: Project, page: Page, signal: AbortSignal) =>
      get<OCRReview>(pagePath(project, page) + '/ocr-review', signal),
    decideOCR: (project: Project, page: Page, item: OCRConflict, decision: OCRDecision, client_edit_id: string) =>
      send(pagePath(project, page) + '/ocr-review', {
        client_edit_id, expected_revision: page.revision, item_id: item.item_id, binding: item.binding, ...decision,
      }),
    reviewHistory: (project: Project, action: 'undo' | 'redo', client_edit_id: string) =>
      send(projectPath(project.id) + '/history:' + action, { client_edit_id, expected_revision: project.revision }),
    apply: (volume: Volume,job: JobDetail,page: Page,items?: string[]) =>
      send(projectPath(volume.project.id)+'/jobs/'+encodeURIComponent(job.id)+'/apply/'+encodeURIComponent(page.id),
        {expected_cursor:volume.snapshot_cursor,items}),
    regionOCR: (volume: Volume, page: Page, bounds: Box, ocr: LocalOCR, signal: AbortSignal, review = false) =>
      api.request<{ text: string; review?: OCRConflict }>(pagePath(volume.project, page) + '/region-ocr', { method: 'POST', signal,
        body: { expected_cursor: volume.snapshot_cursor, bounds, ocr, ...(review && ocr === 'hayai' && { review: true }) },
        timeout: 180000, observeErrors: false }),
    translateRegion: (volume: Volume, page: Page, item: Item, ocr: LocalOCR, revision?: string, volumeIndex?: number) =>
      send<Job>(projectPath(volume.project.id) + '/jobs', {
        action: 'region', region_id: item.item_id, page_id: page.id, expected_cursor: volume.snapshot_cursor,
        max_calls: 1, volume_index: volumeIndex ?? volume.language?.volume_index ?? 1, language: textPlan(volume), allow_cloud: true, traditional: { ocr, direction: 'auto' }, text_revision: revision,
        reviewed: [{ source_text: item.source_text, approx_bbox: item.approx_bbox, reading_order: 1, block_type: item.block_type, ...(volume.language ? {speaker:item.speaker, addressee:item.addressee, tone:item.tone} : {}) }],
      }),
    translateMark: (volume: Volume, page: Page, item: Item, revision?: string, volumeIndex?: number) =>
      send<Job>(projectPath(volume.project.id) + '/jobs', {
        action: 'mark', mark_id: item.item_id, page_id: page.id, expected_cursor: volume.snapshot_cursor,
        max_calls: 1, volume_index: volumeIndex ?? volume.language?.volume_index ?? 1, language: textPlan(volume), allow_cloud: true, traditional: { ocr: 'rapidocr', direction: 'auto' }, text_revision: revision,
      }),
    recover: (volume: Volume, job: JobDetail, decision: 'retry' | 'skip' | 'resume', budget?: number, revision?: string,
      vision?: TraditionalRun['vision'], recheck?: RecheckGrant) => send<Job>(projectPath(volume.project.id) + '/jobs:resume', {
        ...(!job.terminate_requested && recheck),
        job_id: job.id, expected_cursor: volume.snapshot_cursor, decision, max_calls: budget,
        allow_cloud: !job.terminate_requested && !job.options?.local_only, traditional: job.options?.traditional,
        language: job.options?.language,
        allow_images: !job.terminate_requested && (!job.options?.traditional || !!vision || !!job.options.language?.ocr_api ||
          !!job.options.language?.visual_api || recheck?.ocr_recheck.provider === 'cloud'),
        text_revision: job.options?.traditional && !job.terminate_requested ? revision : undefined, vision,
      }),
    save(project: Project, page: Page, items: Item[]) {
      return send(pagePath(project, page) + '/script', {
        ...edit(page.revision), script: buildScript(page, items), unlock_item_ids: unlocked(page, items),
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
        traditional: local && { direction: local.direction, ocr: local.ocr, workflow: local.workflow, auto_repair: local.autoRepair, visual_check: local.visualCheck, shorten: local.shorten, lettering: local.lettering },
        ...local?.recheck,
        queue: local?.queue, text_revision: local?.revision, language: local?.language ?? (local ? textPlan(volume) : undefined),
        reviewed: local?.reviewed?.map(({ source_text, approx_bbox, speaker, addressee, tone, block_type, is_mark }, i) =>
          ({ source_text, approx_bbox, speaker, addressee, tone, block_type, is_mark, reading_order: i + 1 })),
        vision: local?.vision, allow_images: local?.vision || local?.allowImages || local?.recheck?.ocr_recheck.provider === 'cloud' ? true : undefined,
      }),
    cancel: (project: Project, job: Job) => send(projectPath(project.id) + '/jobs/' + encodeURIComponent(job.id) + ':cancel', {}),
  };
}
