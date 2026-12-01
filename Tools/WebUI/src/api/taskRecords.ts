export interface ExecutionRecord {
  is_batch?: boolean;
  batch_id?: string;
  books?: unknown[];
  batch_snapshot?: unknown;
  task_id: string;
  input_path: string;
  output_path?: string | null;
  task_type?: string;
  profile?: string | null;
  rules_profile?: string | null;
  source_lang?: string | null;
  target_lang?: string | null;
  threads?: number | null;
  apis?: { role: string; provider?: string | null; model?: string | null; threads?: number | null }[];
  elapsed_seconds?: number | null;
  total_tokens?: number | null;
  started_at?: string | null;
  finished_at?: string | null;
  status: string;
  lines_limit?: number;
  tokens_limit?: number;
  tokens_limit_switch?: boolean;
  retry?: number;
  timeout?: number;
  rounds?: number;
}

export function sameInput(left: string, right: string): boolean {
  const normalize = (value: string) => {
    const path = value.replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[A-Za-z]:\//.test(path) ? path.toLowerCase() : path;
  };
  return normalize(left) === normalize(right);
}
