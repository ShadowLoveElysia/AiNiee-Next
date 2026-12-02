// DTO projections from Tools/APIServer/{contracts,responses,system_contracts}.py.
export type TaskType = 'translate' | 'polish' | 'all_in_one';
export interface RuntimeIdentity { runtime_id: string; workspace_id: string; api_version: string }
export interface SystemMode { mode: 'full' | 'monitor' }
export interface RecentProject { path: string; profile: string; rules_profile: string; pinned: boolean }
export interface RecentProjects { projects: RecentProject[]; revision: string }
export interface TaskRequest {
  task_type: TaskType;
  input_path: string;
  profile?: string;
  rules_profile?: string;
  source_lang?: string;
  target_lang?: string;
  output_path?: string;
  runtime_overrides?: Record<string, unknown>;
  step_overrides?: Record<string, unknown>;
  output_policy?: 'resume' | 'archive' | 'cancel';
  output_policy_confirmed?: boolean;
}
export interface TaskStart { success: boolean; task_id?: string | null; status: string; running: boolean; message?: string }
export interface SuccessResponse { success: boolean }
export interface TaskPreview {
  valid: boolean;
  missing_prompts: string[];
  resolved_output_path?: string | null;
  output_exists: boolean;
  cache_exists: boolean;
}
export type UploadResult = { path: string; info: string } | {
  status: 'limit_reached'; limit: number; oldest: string; buffer_available: boolean;
};
export interface QueueItem {
  batch?: unknown;
  task_id: string;
  revision: string;
  protected: boolean;
  locked: boolean;
  input_path: string;
  output_path: string | null;
  task_type: string;
  profile: string | null;
  source_lang: string | null;
  target_lang: string | null;
  status: string;
  is_actually_processing: boolean;
}
export interface TaskLog { timestamp: number; message: string; type: string; seq: number }
export interface TaskChartPoint { time: string; rpm: number; tpm: number; totalTokens?: number | null; seq: number }
export interface TaskComparison { source: string; translation: string }
export type TaskControlAction = 'pause' | 'resume' | 'decrease_threads' | 'increase_threads'
  | 'decrease_batch' | 'increase_batch' | 'skip_file' | 'switch_api';
export interface TaskControlState {
  paused?: boolean;
  pause_pending?: boolean;
  can_pause?: boolean;
  can_resume?: boolean;
  can_adjust_threads?: boolean;
  can_adjust_batch?: boolean;
  can_skip?: boolean;
  can_switch_api?: boolean;
  file?: string;
  threads?: number;
  thread_ceiling?: number;
  lines_limit?: number;
  tokens_limit?: number;
  token_mode?: boolean;
  provider?: string;
}
export interface TaskControlReceipt {
  command_id: string;
  task_id: string;
  context_id: string;
  action: TaskControlAction;
  status: 'queued' | 'delivered' | 'processed' | 'rejected' | 'expired';
  state: TaskControlState;
  reason?: string | null;
}
export interface TaskStatus {
  batch?: unknown;
  task_id: string | null;
  task_type?: string | null;
  status: string;
  running: boolean;
  started_at?: string | null;
  finished_at?: string | null;
  stats: {
    totalProgress: number; completedProgress: number; currentFile: string; elapsedTime: number;
    rpm?: number; tpm?: number; totalTokens?: number; successRate?: number; errorRate?: number;
  };
  logs: TaskLog[];
  chart_data?: TaskChartPoint[];
  comparison?: TaskComparison | null;
  comparison_updated_at?: number;
  control?: { context_id: string; state: TaskControlState; last_command?: TaskControlReceipt | null } | null;
  cursors: { logs: number; chart: number; comparison: number };
  cursors_reset: { logs: boolean; chart: boolean; comparison: boolean };
}
