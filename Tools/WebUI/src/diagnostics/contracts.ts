import type { Job } from '../api/useJob';

export type DiagnosticSource = 'api' | 'frontend' | 'task' | 'job';
export type DiagnosticMode = 'local' | 'deep' | 'check';
export interface DiagnosticInput {
  code: string;
  source: DiagnosticSource;
  message: string;
  path?: string;
  taskId?: string;
  stage?: string;
  blocking?: boolean;
  evidence?: string[];
  affectedIds?: string[];
  runtimeId?: string;
  workspaceId?: string;
}
export interface DiagnosticResult {
  is_matched: boolean;
  is_code_bug: boolean;
  error_type: string;
  root_cause: string;
  solution: string;
  self_check?: string[] | null;
  confidence: number;
  matched_rule: string;
  token_cost: number;
  source: 'local' | 'llm';
  llm_status: 'not_requested' | 'completed' | 'failed' | 'unavailable';
  platform?: string | null;
  model?: string | null;
  evidence: string[];
  missing_information: string[];
  steps: string[];
  verification: string[];
  verification_status: 'verified' | 'unresolved' | 'unknown';
  checks: { id: string; status: 'pass' | 'fail' | 'unknown'; message: string }[];
  available_checks: string[];
}
export interface DiagnosticPreferences {
  auto_llm: boolean;
  platform: string | null;
  model: string | null;
  revision: string;
  profile: string;
}
export type DiagnosticJob = Job<DiagnosticResult>;
export interface DiagnosticIncident {
  id: string;
  key: string;
  input: DiagnosticInput;
  firstSeen: number;
  lastSeen: number;
  occurrences: number;
  status: 'detected' | 'analysing' | 'checking' | 'ready' | 'failed' | 'cancelled' | 'disconnected';
  result?: DiagnosticResult;
  localResult?: DiagnosticResult;
  jobId?: string;
  requestId?: string;
  receiptMissing?: boolean;
  stale?: boolean;
  error?: string;
  userNote: string;
  automaticAttempted: boolean;
  failedRecheck?: boolean;
  archived: boolean;
}
export const diagnosticBusy = (incident: DiagnosticIncident) => incident.status === 'analysing' || incident.status === 'checking';

