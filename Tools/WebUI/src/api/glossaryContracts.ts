export type Rules = Record<string, unknown>;
export type RuleValues = Rules;
export type RuleEntry = Record<string, unknown>;
export interface RuleIssue { level: string; message: string }
export interface RuleSummary {
  switch_key: string;
  data_key: string;
  label: string;
  saved_enabled: boolean;
  effective_enabled: boolean;
  count: number;
}
export interface RulePreview {
  profile?: string;
  rules_profile?: string;
  rules: Rules;
  revision: string;
  issues: RuleIssue[];
  summaries: RuleSummary[];
  master_enabled: boolean;
}
export type RulesSnapshot = RulePreview;
export type ImportMode = 'merge' | 'replace';
export interface RulesImportRequest {
  rules_profile: string;
  rules: Rules;
  mode: ImportMode;
  expected_revision: string;
  legacy_mapping_confirmed?: boolean;
}
export interface ImportPreview extends RulePreview {
  summary: Record<string, number>;
  source: RulesImportRequest;
}
export type RulesImportPreview = ImportPreview;
export interface RulesExport { filename: string; content: string; revision: string }
export interface RuleVolumePreview { rules: Rules; revision: string }
export interface SavedRulesChange { profile: string; configurationProfile?: string; before: Rules; after: Rules }
export type GlossarySaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'paused';
