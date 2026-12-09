import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiClient, errorMessage } from './client';
import { useJob } from './useJob';
import { useResource } from './useResource';
import type { ImportPreview, RuleEntry, Rules, RuleMergeOptions, RulesExport } from './glossaryContracts';
import type { DraftFile } from '../components/FileImport';
import { downloadRules, RULE_CATEGORIES, ruleEntries, type RuleCategory } from '../components/glossaryFields';
import { useNotify } from '../components/Notifications';
import { t } from '../i18n';
import { incompleteExamples, selectExtractionRules } from './extractionDraft';
import { useGlossary } from './useGlossary';

interface AnalysisResult { merged_rules: Rules; extracted_rules?: Rules; review_rules?: Rules; prompt_file?: string; partial: boolean; volumes: { input_path: string; completed_batches: number; failed_batches: number }[] }
interface Candidates { candidates: { src: string; options: { dst: string; info?: string }[] }[]; missing: string[] }
export interface ExtractionContext {
  api: ApiClient; rulesProfile: string; active: boolean; disabled: boolean;
  onMergedTarget?: (name: string) => Promise<unknown>;
}

export interface ExtractionSettings {
  promptFile: string; analysisLines: number | ''; splitTokens: number | '';
  incremental: boolean; allowNew: boolean; replaceExisting: boolean;
  candidateMode: 'candidates' | 'batch';
}
export interface AnalysisSource extends DraftFile { volume: number | ''; predicted_volume: number | null }

export function useGlossaryExtraction({ api, rulesProfile, active, disabled, onMergedTarget }: ExtractionContext) {
  const [sources, setSources] = useState<AnalysisSource[]>([]);
  const [preparing, setPreparing] = useState(false);
  const sourceRequest = useRef<AbortController | null>(null);
  const [profile, setProfile] = useState('');
  const [percent, setPercent] = useState<number | ''>(100);
  const [mode, setMode] = useState('full');
  const [translateDuring, setTranslateDuring] = useState(false);
  const [minimum, setMinimum] = useState<number | ''>(1);
  const [rounds, setRounds] = useState<number | ''>(3);
  const [uploading, setUploading] = useState(false);
  const [scan, setScan] = useState<{ total_lines: number; estimated_tokens: number }>();
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Rules>();
  const [partial, setPartial] = useState(false);
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  const [excluded, setExcluded] = useState<Record<string, number[]>>({});
  const [settings, setSettings] = useState<ExtractionSettings>({ promptFile: 'glossary_extract_zh.txt', analysisLines: '',
    splitTokens: 200000, incremental: false, allowNew: true, replaceExisting: true, candidateMode: 'candidates' });
  const [resultMerge, setResultMerge] = useState<RuleMergeOptions>();
  const [resultPrompt, setResultPrompt] = useState('');
  const [analysisJobId, setAnalysisJobId] = useState<string>();
  const [lastMergedTarget, setLastMergedTarget] = useState('');
  const [resultPlan, setResultPlan] = useState('');
  const [candidates, setCandidates] = useState<Candidates['candidates']>([]);
  const [preview, setPreview] = useState<ImportPreview>();
  const [applying, setApplying] = useState(false);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const scanRequest = useRef<AbortController | null>(null);
  const profiles = useResource<string[]>(api, '/profiles', active);
  const targets = useGlossary(api, active, disabled, rulesProfile);
  const referenceProfile = useRef(rulesProfile);
  useEffect(() => {
    if (!active || targets.busy || referenceProfile.current === rulesProfile) return;
    void targets.selectProfile(rulesProfile, true).then((loaded) => { if (loaded) referenceProfile.current = rulesProfile; });
  }, [active, rulesProfile, targets.busy]);
  const promptFiles = useResource<string[]>(api, '/prompts/System', active);
  // The page deck keeps this workspace mounted while sidebar tabs change.
  const job = useJob<AnalysisResult | Candidates>(api, `${rulesProfile}:${profile}`, true);
  const notify = useNotify();
  const busy = disabled || job.busy || uploading || scanning || applying || preparing || creatingProfile || targets.busy;
  const terms = result ? ruleEntries(result, RULE_CATEGORIES[0]) : [];
  const available = terms.filter((_, index) => !excluded.terms?.includes(index));
  const selectedRules = useMemo(() => selectExtractionRules(result || {}, included, excluded), [result, included, excluded]);
  const missingExamples = incompleteExamples(selectedRules);
  const currentPlan = JSON.stringify({ incremental: settings.incremental,
    inputs: sources.map((source) => [source.path, source.name, settings.incremental ? source.volume : null]) });
  const resultOutdated = !!result && resultPlan !== currentPlan;
  const invalidSettings = !settings.promptFile || settings.analysisLines !== '' && (!Number.isInteger(settings.analysisLines) || settings.analysisLines < 1)
    || mode === 'incremental_split' && (settings.splitTokens === '' || !Number.isInteger(settings.splitTokens) || settings.splitTokens < 1 || settings.splitTokens > 256000)
    || settings.incremental && (!settings.allowNew && !settings.replaceExisting
      || sources.some((file) => file.volume === '' || !Number.isInteger(file.volume) || file.volume < 0));
  useEffect(() => () => { scanRequest.current?.abort(); sourceRequest.current?.abort(); }, []);
  const addSources = async (files: DraftFile[], replacing?: string) => {
    if (sourceRequest.current || !files.length || disabled) return;
    const controller = new AbortController(); sourceRequest.current = controller; setPreparing(true); setError('');
    try {
      const found = await api.request<(DraftFile & { predicted_volume: number | null })[]>('/files/analysis-inputs', {
        method: 'POST', body: { files: files.map(({ path, name }) => ({ path, name })) }, signal: controller.signal, timeout: 60000,
      });
      const kept = sources.filter((file) => file.path !== replacing);
      const unique = new Map(kept.map((file) => [file.path, file]));
      found.forEach((file) => { if (!unique.has(file.path)) unique.set(file.path, { ...file, volume: file.predicted_volume ?? '' }); });
      if (unique.size > 100) throw new Error(t('gui.extraction.tooManyFiles'));
      setSources([...unique.values()]); setScan(undefined);
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { sourceRequest.current = null; setPreparing(false); }
  };
  const setSourceVolume = (path: string, volume: number | '') => setSources((current) => current.map((file) => file.path === path ? { ...file, volume } : file));
  const createProfile = async (name: string, base: string) => {
    if (busy) return false;
    setCreatingProfile(true); setProfileError('');
    try {
      await api.request('/profiles/create', { method: 'POST', body: { name, base: base || undefined } });
      profiles.retry(); setProfile(name.replace(/\.json$/i, '')); return true;
    } catch (failure) { setProfileError(errorMessage(failure)); return false; }
    finally { setCreatingProfile(false); }
  };
  const scanSources = async () => {
    if (busy || !sources.length || scanRequest.current) return;
    const controller = new AbortController(); scanRequest.current = controller; setScanning(true); setError('');
    try {
      let total = 0, tokens = 0;
      for (const source of sources) {
        const { data } = await api.request<{ data: { total_lines: number; estimated_tokens: number } }>('/review/glossary/scan', {
          method: 'POST', body: { input_path: source.path, profile: profile || undefined, rules_profile: rulesProfile, analysis_percent: percent,
            analysis_lines: settings.analysisLines || undefined }, signal: controller.signal, timeout: 120000,
        });
        total += data.total_lines; tokens += data.estimated_tokens;
      }
      setScan({ total_lines: total, estimated_tokens: tokens });
    } catch (failure) { if (!controller.signal.aborted) setError(errorMessage(failure)); }
    finally { scanRequest.current = null; setScanning(false); }
  };
  const analyze = async () => {
    if (busy || invalidSettings || !sources.length || percent === '' || !Number.isInteger(percent) || percent < 1 || percent > 100 || minimum === '' || !Number.isInteger(minimum) || minimum < 1) return;
    setError('');
    const merge: RuleMergeOptions = { enabled: settings.incremental, new: settings.incremental && settings.allowNew, replace: settings.incremental && settings.replaceExisting };
    const requestedPrompt = settings.promptFile;
    const requestedPlan = currentPlan;
    const response = await job.start('/review/glossary/analyze', { profile: profile || undefined, rules_profile: rulesProfile,
      inputs: sources.map((file) => ({ input_path: file.path, ...(merge.enabled ? { source_label: file.name, source_volume: file.volume } : {}) })),
      analysis_percent: percent, analysis_lines: settings.analysisLines || undefined, analysis_mode: mode,
      prompt_file: requestedPrompt, translate_during_analysis: translateDuring, min_frequency: minimum,
      new: merge.enabled && merge.new, replace: merge.enabled && merge.replace,
      incremental_split_target_tokens: mode === 'incremental_split' ? settings.splitTokens : undefined, confirmed: true,
    });
    if (response && 'merged_rules' in response) {
      setResult(response.review_rules || response.extracted_rules || response.merged_rules); setPartial(response.partial);
      setResultMerge(merge); setResultPrompt(response.prompt_file || requestedPrompt); setIncluded({}); setExcluded({}); setCandidates([]);
      setAnalysisJobId(job.getJobId());
      setResultPlan(requestedPlan);
    }
  };
  const translate = async () => {
    if (busy || !available.length || available.length > 5000 || rounds === '' || !Number.isInteger(rounds) || rounds < 1 || rounds > 10) return;
    const response = await job.start('/review/glossary/translate', { profile: profile || undefined, rules_profile: rulesProfile,
      terms: available, mode: settings.candidateMode, rounds, confirmed: true });
    if (response && 'candidates' in response) {
      setCandidates(response.candidates);
      if (response.missing.length) notify(t('gui.extraction.missingCandidates', { count: response.missing.length }), true);
    }
  };
  const updateTerm = (index: number, changes: RuleEntry) => setResult((current) => current && ({ ...current,
    prompt_dictionary_data: terms.map((entry, position) => position === index ? { ...entry, ...changes } : entry),
  }));
  const updateEntry = (category: RuleCategory, index: number | undefined, entry: RuleEntry) => setResult((current) => {
    if (!current) return current;
    const entries = [...ruleEntries(current, category)];
    if (index === undefined) entries.push(entry); else entries[index] = entry;
    return { ...current, [category.data]: entries };
  });
  const updateText = (category: RuleCategory, content: string) => setResult((current) => current && ({ ...current, [category.data]: content }));
  const toggleEntry = (category: RuleCategory, index: number, checked: boolean) => setExcluded((current) => ({ ...current,
    [category.id]: checked ? (current[category.id] || []).filter((value) => value !== index) : [...(current[category.id] || []), index],
  }));
  const prepareMerge = async () => {
    if (!result || busy || missingExamples || resultOutdated) return;
    if (!await targets.reload(true)) return;
    const selection = Object.fromEntries(RULE_CATEGORIES.filter((category) => category.source && category.data in selectedRules).map((category) => [category.data,
      ruleEntries(result, category).map((_, index) => index).filter((index) => !excluded[category.id]?.includes(index))]));
    const receipt = await targets.importPreview(selectedRules, 'merge', false, resultMerge, analysisJobId ? { jobId: analysisJobId, selection } : undefined);
    if (receipt) setPreview(receipt);
  };
  const exportDraft = async () => {
    if (!result || busy) return;
    try {
      const data = await api.request<RulesExport>('/review/rules/export', { method: 'POST', body: { rules_profile: rulesProfile, rules: result, format: 'structured' } });
      downloadRules(data.filename, data.content);
    } catch (failure) { setError(errorMessage(failure)); }
  };
  const confirmMerge = async () => {
    if (!preview || applying || disabled) return;
    setApplying(true);
    try {
      const target = targets.selected;
      if (await targets.applyImport(preview)) {
        setPreview(undefined); notify(t('gui.extraction.merged'));
        setLastMergedTarget(target);
      }
    } finally { setApplying(false); }
  };
  return {
    sources, setSources, profile, setProfile, percent, setPercent,
    mode, setMode, translateDuring, setTranslateDuring, minimum, setMinimum,
    rounds, setRounds, uploading, setUploading, scan, setScan,
    scanning, error, result, partial, included, setIncluded,
    excluded, candidates, preview, setPreview, applying,
    profiles, job, busy, terms, available, addSources,
    scanSources, analyze, translate, updateTerm, prepareMerge, confirmMerge,
    settings, updateSettings: (changes: Partial<ExtractionSettings>) => { setSettings((current) => ({ ...current, ...changes })); setScan(undefined); },
    promptFiles, resultPrompt, invalidSettings, selectedRules, missingExamples, updateEntry, updateText, toggleEntry, exportDraft,
    preparing, setSourceVolume, resultIncremental: resultMerge?.enabled === true,
    resultOutdated,
    targets, createProfile, creatingProfile, profileError,
    leaveWorkspace: async () => { if (lastMergedTarget && lastMergedTarget !== rulesProfile) await onMergedTarget?.(lastMergedTarget); },
  };
}
