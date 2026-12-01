import type { TaskRequest, TaskType } from './contracts';

export type BatchPhase = 'translate' | 'polish';
export interface BatchInput { input_path: string; volume?: number | null; series?: string }
export interface BatchDecisions {
  book_policy?: 'keep' | 'match';
  risk_policy?: 'auto' | 'accept' | 'cancel';
  risk_confirmed?: boolean;
  incremental_policy?: 'use' | 'skip' | 'continue';
  confirmed?: boolean;
}
export interface BatchRequest extends Omit<TaskRequest, 'input_path'> {
  resume?: boolean;
  inputs: BatchInput[];
  max_parallel_books?: number;
  decisions?: BatchDecisions;
  preflight_version?: string;
  concurrency_budget?: Partial<Record<BatchPhase, number>>;
}
export interface BatchPreflightBook {
  child_id: string;
  input_path: string;
  name: string;
  output_path: string;
  volume: number | null;
  predicted_volume: number | null;
  series: string;
  phase_concurrency: Partial<Record<BatchPhase, number>>;
  valid: boolean;
  errors: string[];
}
export interface BatchTerminology {
  name: string;
  path: string;
  enabled: boolean;
  incremental_enabled: boolean;
  incremental_available: boolean;
  incremental_used: boolean;
  entry_count: number;
  incremental_entry_count: number;
  phase_tables?: Partial<Record<BatchPhase, Omit<BatchTerminology, 'phase_tables'>>>;
}
export interface BatchPreflight {
  version: string;
  preflight_version: string;
  task_type: TaskType;
  book_count: number;
  configured_book_limit: number;
  book_limit: number;
  warning_threshold: number;
  phase_budgets: Partial<Record<BatchPhase, number>>;
  configured_phase_budgets?: Partial<Record<BatchPhase, number>>;
  phase_totals: Partial<Record<BatchPhase, number>>;
  total_concurrency: number;
  allocation_mode: 'configured' | 'auto';
  budget_exceeded: boolean;
  books: BatchPreflightBook[];
  terminology: BatchTerminology;
  risks: { code: string; message: string }[];
  required_decisions: string[];
  ready: boolean;
  cancelled: boolean;
  decisions: BatchDecisions;
  missing_prompts?: string[];
  configuration_errors?: { code: string; message: string }[];
}
