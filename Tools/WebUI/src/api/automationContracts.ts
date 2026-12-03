export interface AutomationStatus {
  scheduler: { running: boolean; task_count: number; enabled_count: number };
  watch: { running: boolean; rule_count: number; enabled_count: number; pending_files: number; total_processed: number };
  owned_task_ids: string[];
}

export interface AutomationSchedule {
  id: string; name: string; enabled: boolean; trigger_type: string; schedule: string;
  input_path: string; output_path: string; profile: string; task_type: string;
  next_run: string | null; last_run: string | null; last_status: string; run_count: number;
  pending_event: boolean; pending_event_count: number;
}

export interface AutomationWatchRule {
  id: string; enabled: boolean; watch_path: string; file_patterns: string[];
  files_processed: number; last_activity: string | null;
}

export interface AutomationLog {
  time?: string; timestamp?: number; updated_at?: string; level?: string; type?: string; message: string;
}

export interface AutomationRun {
  task_id?: string; run_id?: string; status?: string; running?: boolean; owned?: boolean;
  task_name?: string; file_name?: string; input_path?: string; output_path?: string; message?: string;
  task_type?: string; percent?: number; started_at?: string | number; updated_at?: string; finished_at?: string | number;
  created_at?: string | number; logs?: AutomationLog[];
  workflow?: string; step_index?: number; step_total?: number; step_name?: string;
  stats?: { totalProgress?: number; completedProgress?: number; currentFile?: string };
}

export interface AutomationFile {
  rule_id: string; path: string; file: string; path_type: string; matched: boolean; status: string;
  workflow: string; detected_at: string;
}

export interface AutomationFileSnapshot {
  rule_id: string; watch_path: string; truncated: boolean; omitted: number; files: AutomationFile[];
}
