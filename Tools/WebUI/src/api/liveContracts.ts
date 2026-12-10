export type LiveMode = 'live' | 'video';
export type LiveRuntimeAction = 'probe' | 'devices' | 'applications' | 'install' | 'configure' | 'download' | 'ffmpeg';
export const LIVE_TEXT_LANGUAGES = ['zh', 'en', 'ja', 'ko', 'yue', 'zh-Hant', 'fr', 'de', 'es', 'ru'] as const;

export interface LiveSettingsField {
  type: 'boolean' | 'integer' | 'object' | 'string';
  enum?: (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
}

export interface LiveSettings {
  values: Record<string, unknown>;
  revision: string;
  schema: Record<string, LiveSettingsField>;
}

export interface LiveFonts {
  fonts: string[];
}

export interface LiveModel {
  key: string; name: string; repo: string; revision: string; directory: string; backend: string;
  download_gb: number; present: boolean;
  [key: string]: unknown;
}

export interface LiveModels {
  model_root: string;
  translation: LiveModel[];
  recognition: LiveModel[];
}

export interface LiveRuntime {
  python: string; managed_python: string; managed_installed: boolean; runtime_root?: string;
  ffmpeg: string | null; ffprobe: string | null;
  application_audio_supported: boolean; video_extensions: string[]; probe_required: boolean;
  [key: string]: unknown;
}

export interface LiveRuntimeOptions {
  device?: string; family?: string; recognizer?: string; asr_device?: string; asr_endpoint?: string;
  model_root?: string; download_scope?: 'all' | 'asr' | 'llm'; package_source?: 'nju' | 'official';
}

export interface LiveApplication {
  pid: number; name: string; started: string;
  [key: string]: unknown;
}

export interface LiveRuntimeResult {
  ready?: boolean; python?: string; runtime_python?: string; version?: string; missing?: string[];
  compute_error?: string | null; gpu?: string; cuda?: boolean; platform?: string; architecture?: string;
  speakers?: string[]; applications?: LiveApplication[];
  versions?: Record<string, string>; import_errors?: Record<string, string>;
  compute?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface LiveEvent {
  seq: number; type: string;
  source_text?: string; translated_text?: string; message?: string; request_id?: string;
  start_ms?: number; end_ms?: number; sequence?: number; code?: string;
  [key: string]: unknown;
}

export interface LiveJob {
  job_id: string; kind: string; status: string; running: boolean; created_at: string;
  finished_at?: string | null; result: LiveRuntimeResult | null; error: Record<string, unknown> | null;
  metadata: Record<string, unknown>; events: LiveEvent[]; cursor: number; cursor_reset: boolean;
  options?: LiveRuntimeOptions;
}

export interface LiveSessionOptions {
  model_root?: string; family?: string; source_lang?: string; target_lang?: string;
  speaker?: string; device?: string; asr_device?: string; recognizer?: string; asr_endpoint?: string;
  endpoint_silence_ms?: number; target_segment_ms?: number; max_segment_ms?: number;
  context_segments?: number; cache_ram_mib?: number;
  application_pid?: number; application_started?: string; application_name?: string;
  glossary?: Record<string, string>[]; glossary_profile?: string;
  recording?: boolean; record_directory?: string;
  input_path?: string; output_directory?: string; subtitle_mode?: 'soft' | 'hard';
  glossary_mode?: 'temporary' | 'manual'; asr_mode?: 'local' | 'cloud'; translation_mode?: 'local' | 'cloud';
  video_encoder?: string; cloud_asr_endpoint?: string; cloud_asr_model?: string; cloud_asr_api_key?: string;
}

export interface LiveSession {
  session_id: string | null; mode: LiveMode | null; status: string; running: boolean; ready: boolean;
  result: Record<string, unknown> | null; error: Record<string, unknown> | null;
  events: LiveEvent[]; cursor: number; cursor_reset: boolean; recording: boolean; record_path: string | null;
}

export interface LiveCaption {
  source_text: string | null; translated_text: string | null;
  start_ms: number | null; end_ms: number | null; sequence: number | null;
}

export interface LiveHistory {
  session_id: string; generation: number; total: number; start: number; items: LiveCaption[];
}

export interface LiveTextRequest { session_id: string; request_id: string }

export interface LiveDesktopCapabilities {
  platform: string; supported: boolean; mouse_passthrough_supported: boolean;
  local_request: boolean; permission_required: boolean; reason: string | null;
  permission_hints?: string[];
  [key: string]: unknown;
}

export interface LiveOverlayStyle {
  opacity?: number; font_size?: number; font_family?: string; font_bold?: boolean;
  translation_color?: string; source_color?: string; background_color?: string;
  stroke_width?: number; stroke_color?: string; show_source?: boolean; width?: number; height?: number;
}

export interface LiveOverlay {
  session_id: string | null; available: boolean; running: boolean; visible: boolean; locked: boolean; topmost: boolean;
  permission_granted?: boolean;
  status: 'closed' | 'starting' | 'running' | 'failed' | 'stopping'; error: string | null;
  style: LiveOverlayStyle;
}

export interface LiveOverlayUpdate {
  visible?: boolean; locked?: boolean; topmost?: boolean; reset_position?: boolean; style?: LiveOverlayStyle;
}
