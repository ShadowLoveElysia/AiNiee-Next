import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Copy, Download, Play, Plus, Save, Square, Trash2 } from 'lucide-react';
import type { useLiveTranslation } from '../api/useLiveTranslation';
import { LIVE_TEXT_LANGUAGES, type LiveSessionOptions, type LiveSettings } from '../api/liveContracts';
import { useApiClient } from '../api/ApiContext';
import { errorMessage } from '../api/client';
import { Feedback, QuietLoading } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { PathField } from './PathField';
import { t } from '../i18n';
import './liveTools.css';

type LiveStore = ReturnType<typeof useLiveTranslation>;
interface Props { store: LiveStore; active: boolean }
interface Term { source_lang: string; source: string; target_lang: string; target: string }
type Profiles = Record<string, Term[]>;
const textLength = (value: string) => [...value].length;
const textValue = (values: Record<string, unknown> | undefined, key: string, fallback = '') => String(values?.[key] ?? fallback);
const profilesValue = (settings?: LiveSettings) => (settings?.values.glossary_profiles || {}) as Profiles;
const artifactUrl = (sessionId: string, artifact: string) => `/api/media/sessions/${encodeURIComponent(sessionId)}/files/${artifact}`;

function LanguageOptions({ auto = false }: { auto?: boolean }) {
  return <>{(auto ? ['auto', ...LIVE_TEXT_LANGUAGES] : LIVE_TEXT_LANGUAGES).map((value) =>
    <option key={value} value={value}>{t(`media_mutual_lang_${value}`)}</option>)}</>;
}

export function LiveHistoryPanel({ store, active }: Props) {
  const api = useApiClient();
  const id = store.session?.session_id;
  const [pageStart, setPageStart] = useState<number | 'latest'>('latest');
  const [confirmClear, setConfirmClear] = useState(false);
  const [directory, setDirectory] = useState('');
  const current = useRef(store); current.current = store;
  const lastCaption = store.session?.events.filter((event) => event.type === 'caption').at(-1)?.seq;
  useEffect(() => {
    setDirectory(textValue(store.settings.data?.values, 'record_directory'));
  }, [store.settings.data?.revision]);
  useEffect(() => { setPageStart('latest'); setConfirmClear(false); }, [id]);
  useEffect(() => {
    if (!active || !id) return;
    let cancelled = false;
    void (async () => {
      const first = await current.current.readHistory(pageStart === 'latest' ? 0 : pageStart, 100);
      if (!cancelled && first?.session_id === id && pageStart === 'latest' && first.total > 100) {
        await current.current.readHistory(first.total - 100, 100);
      }
    })();
    return () => { cancelled = true; };
  }, [active, id, pageStart, pageStart === 'latest' ? lastCaption : undefined]);
  const history = store.history?.session_id === id ? store.history : undefined;
  const recording = store.session?.running ? store.session.recording : store.settings.data?.values.recording === true;
  const disabled = !active || store.readOnly || !!store.pending;
  const saveLocked = disabled || !!store.session?.running || !!store.job?.running;
  return <section className="live-tool-panel" aria-label={t('media_show_history')}>
    <header className="live-tool-heading"><h2>{t('media_show_history')}</h2>
      <button type="button" className="text-button danger-button" disabled={disabled || !history?.total} onClick={() => { store.clearActionError(); setConfirmClear(true); }}><Trash2 size={15} />{t('gui.live.clearHistory')}</button>
    </header>
    {store.historyError && <Feedback message={store.historyError} retry={() => void store.readHistory(history?.start || 0, 100)} />}
    {store.historyLoading && !history && <QuietLoading label={t('gui.common.loading')} />}
    {!id && <p className="muted">{t('gui.live.sessionRequired')}</p>}
    {history && <>
      <div className="live-history-list">{history.items.length ? history.items.map((caption, index) => <article key={`${history.generation}:${history.start + index}`}>
        {store.settings.data?.values.show_source !== false && <p className="live-history-source">{caption.source_text}</p>}
        <p>{caption.translated_text}</p>
      </article>) : <p className="muted">{t('media_history_empty')}</p>}</div>
      <footer className="live-tool-actions live-history-pagination">
        <button type="button" className="text-button" disabled={store.historyLoading || history.start === 0} onClick={() => setPageStart(Math.max(0, history.start - 100))}>{t('media_history_older')}</button>
        <button type="button" className="text-button" disabled={store.historyLoading || history.start + history.items.length >= history.total} onClick={() => setPageStart(history.start + 100)}>{t('media_history_newer')}</button>
        <button type="button" className="text-button" disabled={store.historyLoading} onClick={() => { setPageStart('latest'); void store.readHistory(Math.max(0, history.total - 100), 100); }}>{t('media_history_latest')}</button>
        <span className="muted">{t('media_history_page', { start: history.total ? history.start + 1 : 0, end: history.start + history.items.length, total: history.total })}</span>
      </footer>
    </>}
    <div className="live-recording-controls">
      <label className="live-tool-toggle"><input type="checkbox" role="switch" checked={recording} disabled={disabled || (!store.session?.running && !!store.job?.running)} onChange={(event) => {
        if (store.session?.running) void store.setRecording(event.target.checked, directory);
        else void store.saveSettings({ recording: event.target.checked });
      }} />{t('media_recording')}</label>
      <div className="field"><label>{t('media_record_directory')}</label><PathField api={api} label={t('media_record_directory')} value={directory}
        disabled={disabled || (store.session?.running ? store.session.recording : !!store.job?.running)} onChange={setDirectory} /></div>
      {directory !== textValue(store.settings.data?.values, 'record_directory') && <button type="button" className="text-button" disabled={saveLocked || !directory.trim()}
        onClick={() => void store.saveSettings({ record_directory: directory.trim() })}><Save size={15} />{t('gui.common.save')}</button>}
      {store.session?.record_path && <p className="muted live-tool-path">{store.session.record_path}</p>}
      {id && store.session?.record_path && !store.session.recording && <a className="text-button" href={artifactUrl(id, 'record')} download><Download size={15} />{t('gui.live.downloadRecord')}</a>}
    </div>
    {confirmClear && <GlossaryDialog active={active} title={t('gui.live.clearHistory')} busy={!!store.pending} onClose={() => setConfirmClear(false)}>
      <p className="live-tool-confirm">{t('gui.live.clearHistoryConfirm')}</p>{store.actionError && <Feedback message={store.actionError} />}<footer className="form-footer">
        <button type="button" className="secondary-button" disabled={!!store.pending} onClick={() => setConfirmClear(false)}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={disabled} onClick={async () => {
          if (await store.clearHistory()) { setConfirmClear(false); setPageStart('latest'); void store.readHistory(0, 100); }
        }}>{t('gui.live.clearHistory')}</button>
      </footer>
    </GlossaryDialog>}
  </section>;
}

export function LiveMutualPanel({ store, active }: Props) {
  const [source, setSource] = useState('zh');
  const [target, setTarget] = useState('ja');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [limit, setLimit] = useState('0');
  const [requestId, setRequestId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<{ text: string; source: string; target: string }>();
  const epoch = useRef(0);
  const request = useRef('');
  const current = useRef(store); current.current = store;
  const id = store.session?.session_id;
  useEffect(() => {
    const values = current.current.settings.data?.values;
    const from = textValue(values, 'target', 'zh');
    const to = textValue(values, 'source', 'ja');
    setSource(from); setTarget(to === 'auto' ? 'ja' : to === from ? (from === 'en' ? 'zh' : 'en') : to);
  }, [id]);
  useEffect(() => { setLimit(String(store.settings.data?.values.chat_character_limit || 0)); }, [id, store.settings.data?.values.chat_character_limit]);
  useEffect(() => {
    epoch.current++;
    setInput(''); setOutput(''); setSubmitted(undefined); setMessage(''); setError(''); setRequestId('');
    return () => {
      epoch.current++;
      if (request.current && request.current !== 'submitting' && id) void current.current.cancelText(request.current, id);
      request.current = '';
    };
  }, [active, id]);
  useEffect(() => {
    if (!store.session?.running && request.current) { epoch.current++; request.current = ''; setRequestId(''); setMessage(''); }
  }, [store.session?.running]);
  useEffect(() => {
    if (!active || !requestId) return;
    const event = store.session?.events.find((item) => item.request_id === requestId && ['mutual_result', 'mutual_error'].includes(item.type));
    if (event) {
      request.current = ''; setRequestId('');
      if (event.type === 'mutual_result') { setOutput(event.translated_text || ''); setMessage(t('media_mutual_done')); }
      else { setError(t('media_mutual_failed')); setMessage(''); }
    } else if (store.session?.events.some((item) => item.request_id === requestId && item.type === 'mutual_started')) setMessage(t('media_mutual_working'));
  }, [active, requestId, store.session]);
  const maxCharacters = Number(limit);
  const validLimit = limit.trim() !== '' && Number.isInteger(maxCharacters) && maxCharacters >= 0 && maxCharacters <= 1000;
  const ready = active && store.session?.mode === 'live' && store.session.running && store.session.ready && !store.sessionError;
  const disabled = !ready || store.readOnly || !!store.pending || !!requestId;
  const inputLength = textLength(input.trim());
  const outputLength = textLength(output);
  const canShorten = validLimit && maxCharacters > 0 && outputLength > maxCharacters && submitted?.text === input.trim() && submitted.source === source && submitted.target === target;
  const submit = async (shorten = false) => {
    if (disabled || request.current || inputLength === 0 || inputLength > 2000 || source === target || !validLimit) return;
    const generation = epoch.current;
    request.current = 'submitting'; setRequestId('submitting'); setError(''); setMessage('');
    const result = await store.translateText(input.trim(), source, target, shorten ? maxCharacters : 0);
    if (epoch.current !== generation) {
      if (result) void current.current.cancelText(result.request_id, result.session_id);
      return;
    }
    request.current = result?.request_id || ''; setRequestId(result?.request_id || '');
    if (result) { setSubmitted({ text: input.trim(), source, target }); setOutput(''); setMessage(t('media_mutual_queued')); }
  };
  return <section className="live-tool-panel" aria-label={t('media_mutual_title')}>
    <header className="live-tool-heading"><h2>{t('media_mutual_title')}</h2></header>
    <p className="muted live-tool-hint">{t('media_mutual_hint')}</p>
    {!ready && <p className="muted">{t('media_mutual_unavailable')}</p>}
    <div className="live-mutual-languages">
      <label>{t('media_mutual_source')}<select value={source} disabled={!!requestId} onChange={(event) => setSource(event.target.value)}><LanguageOptions auto /></select></label>
      <button type="button" className="icon-button" aria-label={t('media_mutual_swap')} disabled={!!requestId || source === 'auto'} onClick={() => { setSource(target); setTarget(source); }}><ArrowLeftRight size={18} /></button>
      <label>{t('media_mutual_target')}<select value={target} disabled={!!requestId} onChange={(event) => setTarget(event.target.value)}><LanguageOptions /></select></label>
    </div>
    <div className="live-mutual-grid">
      <label>{t('media_mutual_input')}<textarea value={input} spellCheck={false} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit(); }
      }} /></label>
      <label>{t('media_mutual_output')}<textarea value={output} readOnly /></label>
    </div>
    <div className="live-tool-actions">
      <label className="live-tool-number">{t('media_chat_limit')}<input type="number" min={0} max={1000} step={1} value={limit} onChange={(event) => setLimit(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }}
        onBlur={() => { if (validLimit && !store.readOnly && !store.pending && maxCharacters !== Number(store.settings.data?.values.chat_character_limit || 0)) void store.saveSettings({ chat_character_limit: maxCharacters }); }} /></label>
      {validLimit && maxCharacters !== Number(store.settings.data?.values.chat_character_limit || 0) && <button type="button" className="text-button" disabled={!active || store.readOnly || !!store.pending}
        onClick={() => void store.saveSettings({ chat_character_limit: maxCharacters })}><Save size={14} />{t('gui.common.save')}</button>}
      <span className="muted">{t(validLimit && maxCharacters > 0 ? outputLength > maxCharacters ? 'media_chat_count_over' : 'media_chat_count_limit' : 'media_chat_count',
        { source: textLength(input), output: outputLength, limit: validLimit ? maxCharacters : 0, excess: Math.max(0, outputLength - maxCharacters) })}</span>
    </div>
    {(!validLimit || inputLength > 2000 || source === target) && <p className="field-error">{t(!validLimit ? 'media_chat_limit_invalid' : source === target ? 'media_mutual_same_language' : 'media_mutual_length', { limit: 2000 })}</p>}
    {error && <Feedback message={error} />}
    {message && <p className="live-tool-notice" role="status">{message}</p>}
    <footer className="live-tool-actions">
      <button type="button" className="primary-button" disabled={disabled || !inputLength || inputLength > 2000 || source === target || !validLimit} onClick={() => void submit()}><Play size={15} />{t('media_mutual_translate')}</button>
      {requestId && <button type="button" className="text-button" disabled={store.readOnly || !!store.pending || requestId === 'submitting'} onClick={async () => {
        if (await store.cancelText(requestId, id || undefined)) { request.current = ''; setRequestId(''); setMessage(''); }
      }}>{t('gui.common.cancel')}</button>}
      <button type="button" className="text-button" disabled={disabled || !canShorten} onClick={() => void submit(true)}>{t('media_chat_shorten')}</button>
      <button type="button" className="text-button" disabled={!output} onClick={async () => {
        try { await navigator.clipboard.writeText(output); setMessage(t('media_mutual_copied')); }
        catch (failure) { setError(errorMessage(failure)); }
      }}><Copy size={15} />{t('media_mutual_copy')}</button>
      <button type="button" className="text-button" disabled={!!requestId} onClick={() => { setInput(''); setOutput(''); setSubmitted(undefined); setMessage(''); setError(''); }}>{t('media_mutual_clear')}</button>
    </footer>
  </section>;
}

export function LiveGlossaryPanel({ store, active }: Props) {
  const [name, setName] = useState('');
  const [rows, setRows] = useState<Term[]>([]);
  const [profiles, setProfiles] = useState<Profiles>({});
  const [revision, setRevision] = useState('');
  const [selected, setSelected] = useState<number>();
  const [entry, setEntry] = useState<Term>({ source_lang: 'ja', source: '', target_lang: 'zh', target: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [discard, setDiscard] = useState<{ name: string; reload?: boolean }>();
  const [notice, setNotice] = useState('');
  const [baseline, setBaseline] = useState(JSON.stringify({ name: '', rows: [] }));
  const dirty = JSON.stringify({ name, rows }) !== baseline;
  useEffect(() => {
    if (!store.settings.data || dirty) return;
    const settings = store.settings.data;
    const next = profilesValue(settings);
    setProfiles(next); setRevision(settings.revision);
    const selection = name && name in next ? name : textValue(settings.values, 'glossary_profile');
    setName(selection); setRows(next[selection] || []); setSelected(undefined); setBaseline(JSON.stringify({ name: selection, rows: next[selection] || [] }));
  }, [store.settings.data]);
  const load = (value: string) => {
    setName(value); setRows(profiles[value] || []); setSelected(undefined); setNotice(''); setBaseline(JSON.stringify({ name: value, rows: profiles[value] || [] }));
  };
  const blocked = !active || store.readOnly || store.busy || !!store.session?.running || !!store.job?.running || !revision;
  const validEntry = entry.source_lang !== entry.target_lang && [entry.source, entry.target].every((term) => term.trim() && textLength(term.trim()) <= 128 && !/[\r\n\t]/.test(term));
  const save = async () => {
    if (blocked || !name.trim() || textLength(name.trim()) > 64 || (Object.keys(profiles).length >= 50 && !(name.trim() in profiles))) return;
    const result = await store.saveSettings({ glossary_profiles: { ...profiles, [name.trim()]: rows }, glossary_profile: name.trim() }, revision);
    if (result) {
      const next = profilesValue(result); const savedRows = next[name.trim()] || rows;
      setProfiles(next); setRevision(result.revision); setName(name.trim()); setRows(savedRows);
      setBaseline(JSON.stringify({ name: name.trim(), rows: savedRows })); setNotice(t('media_glossary_saved'));
    }
  };
  return <section className="live-tool-panel" aria-label={t('media_glossary_title')}>
    <header className="live-tool-heading"><h2>{t('media_glossary_title')}</h2><select aria-label={t('media_glossary_title')} value={name in profiles ? name : ''} onChange={(event) => dirty ? setDiscard({ name: event.target.value }) : load(event.target.value)}>
      <option value="">{t('media_glossary_off')}</option>{Object.keys(profiles).map((profile) => <option key={profile} value={profile}>{profile}</option>)}
    </select></header>
    <p className="muted live-tool-hint">{t('media_glossary_hint')}</p>
    <div className="field"><label htmlFor="live-glossary-name">{t('media_glossary_name')}</label><input id="live-glossary-name" value={name} disabled={blocked} maxLength={128} onChange={(event) => setName(event.target.value)} /></div>
    <div className="live-glossary-table"><table><thead><tr><th>{t('media_mutual_source')}</th><th>{t('media_glossary_source_term')}</th><th>{t('media_mutual_target')}</th><th>{t('media_glossary_target_term')}</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index} className={selected === index ? 'selected' : ''} tabIndex={0} aria-selected={selected === index}
        onClick={() => { setSelected(index); setEntry(row); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(index); setEntry(row); } }}>
        <td>{t(`media_mutual_lang_${row.source_lang}`)}</td><td>{row.source}</td><td>{t(`media_mutual_lang_${row.target_lang}`)}</td><td>{row.target}</td>
      </tr>)}</tbody></table></div>
    <div className="live-glossary-fields">
      <label>{t('media_mutual_source')}<select value={entry.source_lang} disabled={blocked} onChange={(event) => setEntry({ ...entry, source_lang: event.target.value })}><LanguageOptions /></select></label>
      <label>{t('media_glossary_source_term')}<input value={entry.source} disabled={blocked} maxLength={256} onChange={(event) => setEntry({ ...entry, source: event.target.value })} /></label>
      <label>{t('media_mutual_target')}<select value={entry.target_lang} disabled={blocked} onChange={(event) => setEntry({ ...entry, target_lang: event.target.value })}><LanguageOptions /></select></label>
      <label>{t('media_glossary_target_term')}<input value={entry.target} disabled={blocked} maxLength={256} onChange={(event) => setEntry({ ...entry, target: event.target.value })} /></label>
    </div>
    <footer className="live-tool-actions">
      <button type="button" className="text-button" disabled={blocked || !validEntry || (selected === undefined && rows.length >= 100)} onClick={() => {
        const value = { ...entry, source: entry.source.trim(), target: entry.target.trim() };
        setRows(selected === undefined ? [...rows, value] : rows.map((row, index) => index === selected ? value : row));
        setSelected(undefined); setEntry({ ...entry, source: '', target: '' }); setNotice('');
      }}><Plus size={15} />{t('media_glossary_add_update')}</button>
      <button type="button" className="text-button danger-button" disabled={blocked || selected === undefined} onClick={() => { setRows(rows.filter((_, index) => index !== selected)); setSelected(undefined); setNotice(''); }}><Trash2 size={15} />{t('media_glossary_remove')}</button>
      <button type="button" className="primary-button" disabled={blocked || !name.trim() || textLength(name.trim()) > 64} onClick={() => void save()}><Save size={15} />{t('media_glossary_save')}</button>
      <button type="button" className="text-button danger-button" disabled={blocked || !(name in profiles)} onClick={() => { store.clearActionError(); setConfirmDelete(true); }}>{t('media_glossary_delete')}</button>
      <button type="button" className="text-button" disabled={blocked} onClick={() => setDiscard({ name: '', reload: true })}>{t('gui.tools.discardReload')}</button>
      {dirty && <span className="muted">{t('media_glossary_unsaved')}</span>}
    </footer>
    {notice && <p className="live-tool-notice" role="status">{notice}</p>}
    {confirmDelete && <GlossaryDialog active={active} title={t('media_glossary_delete')} busy={!!store.pending} onClose={() => setConfirmDelete(false)}>
      <p className="live-tool-confirm">{t('media_glossary_delete_confirm')}</p>{store.actionError && <Feedback message={store.actionError} />}<footer className="form-footer">
        <button type="button" className="secondary-button" disabled={!!store.pending} onClick={() => setConfirmDelete(false)}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={blocked} onClick={async () => {
          const remaining = Object.fromEntries(Object.entries(profiles).filter(([key]) => key !== name));
          const result = await store.saveSettings({ glossary_profiles: remaining, glossary_profile: store.settings.data?.values.glossary_profile === name ? '' : store.settings.data?.values.glossary_profile }, revision);
          if (result) { setProfiles(profilesValue(result)); setRevision(result.revision); load(''); setConfirmDelete(false); }
        }}>{t('media_glossary_delete')}</button>
      </footer>
    </GlossaryDialog>}
    {discard !== undefined && <GlossaryDialog active={active} title={t('media_glossary_unsaved')} onClose={() => setDiscard(undefined)}>
      <p className="live-tool-confirm">{t('gui.providers.discardPrompt')}</p><footer className="form-footer"><button type="button" className="secondary-button" onClick={() => setDiscard(undefined)}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" onClick={() => {
          if (discard.reload) { load(''); setRevision(''); store.settings.retry(); }
          else load(discard.name);
          setDiscard(undefined);
        }}>{t('gui.providers.discard')}</button></footer>
    </GlossaryDialog>}
  </section>;
}

interface VideoDraft {
  input: string; output: string; subtitle: string; asr: 'local' | 'cloud'; translation: 'local' | 'cloud';
  recognizer: string; family: string; encoder: string; glossaryMode: 'temporary' | 'manual'; glossaryProfile: string;
  endpoint: string; model: string; key: string; source: string; target: string;
}

export function LiveVideoPanel({ store, active }: Props) {
  const api = useApiClient();
  const [draft, setDraft] = useState<VideoDraft>({ input: '', output: '', subtitle: '', asr: 'local', translation: 'local', recognizer: 'sensevoice', family: 'index', encoder: 'auto', glossaryMode: 'temporary', glossaryProfile: '', endpoint: '', model: '', key: '', source: 'ja', target: 'zh' });
  const [confirmation, setConfirmation] = useState<'start' | 'ffmpeg'>();
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!store.settings.data || dirty) return;
    const values = store.settings.data.values;
    setDraft((previous) => ({ ...previous, subtitle: textValue(values, 'video_subtitle_mode'), asr: 'local',
      translation: values.video_translation_mode === 'cloud' ? 'cloud' : 'local', recognizer: textValue(values, 'video_recognizer', 'sensevoice'),
      family: textValue(values, 'video_translation_family', 'index'), encoder: textValue(values, 'video_encoder', 'auto'),
      endpoint: textValue(values, 'cloud_asr_endpoint'), model: textValue(values, 'cloud_asr_model'),
      source: textValue(values, 'source', 'ja'), target: textValue(values, 'target', 'zh') }));
  }, [store.settings.data?.revision]);
  const change = <K extends keyof VideoDraft>(key: K, value: VideoDraft[K]) => { setDraft((previous) => ({ ...previous, [key]: value })); setDirty(true); };
  const values = store.settings.data?.values;
  const profiles = profilesValue(store.settings.data);
  const blocked = !active || store.readOnly || !!store.pending || !!store.session?.running || !!store.job?.running || !store.settings.data;
  const selectedRecognizer = store.models.data?.recognition.find((model) => model.key === draft.recognizer);
  const selectedFamily = store.models.data?.translation.find((model) => model.key === draft.family);
  const missingModels = draft.asr === 'local' && selectedRecognizer?.backend !== 'vllm' && !selectedRecognizer?.present || draft.translation === 'local' && !selectedFamily?.present;
  let validCloud = true;
  if (draft.asr === 'cloud') {
    try { const endpoint = new URL(draft.endpoint); validCloud = endpoint.protocol === 'https:' && !endpoint.username && !endpoint.password && !!draft.model.trim() && !!(draft.key.trim() || values?.cloud_asr_api_key); }
    catch { validCloud = false; }
  }
  const valid = !!draft.input.trim() && !!draft.output.trim() && ['soft', 'hard'].includes(draft.subtitle) && validCloud
    && (draft.glossaryMode !== 'manual' || !!profiles[draft.glossaryProfile]?.length);
  const start = async () => {
    if (blocked || !valid || missingModels) return;
    const changes = { video_subtitle_mode: draft.subtitle, video_recognizer: draft.recognizer, video_translation_family: draft.family,
      video_asr_mode: draft.asr, video_translation_mode: draft.translation, video_encoder: draft.encoder,
      ...(draft.asr === 'cloud' ? { cloud_asr_endpoint: draft.endpoint.trim(), cloud_asr_model: draft.model.trim(), ...(draft.key.trim() ? { cloud_asr_api_key: draft.key.trim() } : {}) } : {}) };
    const saved = await store.saveSettings(changes);
    if (!saved) return;
    const options: LiveSessionOptions = { input_path: draft.input.trim(), output_directory: draft.output.trim(), subtitle_mode: draft.subtitle as 'soft' | 'hard',
      asr_mode: draft.asr, translation_mode: draft.translation, recognizer: draft.recognizer, family: draft.family, video_encoder: draft.encoder,
      source_lang: draft.source, target_lang: draft.target,
      glossary_mode: draft.glossaryMode, glossary: draft.glossaryMode === 'manual' ? profiles[draft.glossaryProfile].map((row) => ({ ...row })) : [],
      glossary_profile: '', recording: false,
    };
    if (await store.start(options, 'video')) { setConfirmation(undefined); setDraft((previous) => ({ ...previous, key: '' })); setDirty(false); }
  };
  const videoSession = store.session?.mode === 'video' ? store.session : undefined;
  const progress = [...(videoSession?.events || [])].reverse().find((event) => event.type === 'video_progress');
  const total = typeof progress?.total === 'number' && progress.total > 0 ? progress.total : 0;
  const completed = typeof progress?.completed === 'number' ? Math.max(0, Math.min(progress.completed, total)) : 0;
  return <section className="live-tool-panel" aria-label={t('media_video_title')}>
    <header className="live-tool-heading"><h2>{t('media_video_title')}</h2><button type="button" className="text-button" disabled={blocked} onClick={() => { store.clearActionError(); setConfirmation('ffmpeg'); }}>{t('media_video_ffmpeg_check')}</button></header>
    <div className="live-video-fields">
      <div className="field"><label>{t('media_video_input')}</label><PathField api={api} value={draft.input} mode="file" label={t('media_video_input')} disabled={blocked} onChange={(value) => {
        setDraft((previous) => ({ ...previous, input: value, glossaryMode: 'temporary', glossaryProfile: '' })); setDirty(true);
      }} /></div>
      <div className="field"><label>{t('media_video_output')}</label><PathField api={api} value={draft.output} label={t('media_video_output')} disabled={blocked} onChange={(value) => change('output', value)} /></div>
      {(['source', 'target'] as const).map((key) => <label key={key}>{t(key === 'source' ? 'media_source_language' : 'media_target_language')}<select value={draft[key]} disabled={blocked} onChange={(event) => change(key, event.target.value)}>
        {store.settings.data?.schema[key]?.enum?.filter((language): language is string => typeof language === 'string').map((language) => <option key={language} value={language}>{t(`media_mutual_lang_${language}`)}</option>)}
      </select></label>)}
      <label>{t('media_video_mode_title')}<select value={draft.subtitle} disabled={blocked} onChange={(event) => change('subtitle', event.target.value)}>
        <option value="">{t('media_video_mode_unset')}</option><option value="soft">{t('media_video_soft')}</option><option value="hard">{t('media_video_hard')}</option>
      </select></label>
      <label>{t('media_video_encoder')}<select value={draft.encoder} disabled={blocked || draft.subtitle !== 'hard'} onChange={(event) => change('encoder', event.target.value)}>
        {['auto', 'libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'].map((encoder) => <option key={encoder} value={encoder}>{encoder}</option>)}
      </select></label>
      <label>{t('media_video_asr_title')}<select value={draft.asr} disabled={blocked} onChange={(event) => change('asr', event.target.value as 'local' | 'cloud')}>
        <option value="local">{t('media_video_tui_asr_local')}</option><option value="cloud">{t('media_video_asr_cloud')}</option>
      </select></label>
      {draft.asr === 'local' ? <label>{t('media_recognizer')}<select value={draft.recognizer} disabled={blocked} onChange={(event) => change('recognizer', event.target.value)}>
        {store.models.data?.recognition.map((model) => <option key={model.key} value={model.key}>{model.name}</option>)}
      </select></label> : <fieldset className="live-video-cloud" disabled={blocked}><legend>{t('media_video_asr_title')}</legend>
        <p className="muted">{t('media_video_asr_hint')}</p>
        <label>{t('media_video_asr_endpoint')}<input type="url" value={draft.endpoint} onChange={(event) => change('endpoint', event.target.value)} /></label>
        <label>{t('media_video_asr_model')}<input value={draft.model} onChange={(event) => change('model', event.target.value)} /></label>
        <label>{t('media_video_asr_api_key')}<input type="password" autoComplete="new-password" value={draft.key} placeholder={values?.cloud_asr_api_key ? t('media_video_asr_key_keep') : ''} onChange={(event) => change('key', event.target.value)} /></label>
        {!validCloud && <p className="field-error">{t('media_video_asr_invalid')}</p>}
      </fieldset>}
      <label>{t('media_video_translation_title')}<select value={draft.translation} disabled={blocked} onChange={(event) => change('translation', event.target.value as 'local' | 'cloud')}>
        <option value="local">{t('media_video_translation_local')}</option><option value="cloud">{t('media_video_translation_cloud')}</option>
      </select></label>
      {draft.translation === 'local' && <label>{t('media_translator')}<select value={draft.family} disabled={blocked} onChange={(event) => change('family', event.target.value)}>
        {store.models.data?.translation.map((model) => <option key={model.key} value={model.key}>{model.name}</option>)}
      </select></label>}
      <label>{t('media_video_glossary_source')}<select value={draft.glossaryMode} disabled={blocked} onChange={(event) => change('glossaryMode', event.target.value as 'temporary' | 'manual')}>
        <option value="temporary">{t('media_video_glossary_temporary')}</option><option value="manual">{t('media_video_glossary_manual')}</option>
      </select></label>
      {draft.glossaryMode === 'manual' && <select aria-label={t('media_glossary_title')} value={draft.glossaryProfile} disabled={blocked} onChange={(event) => change('glossaryProfile', event.target.value)}>
        <option value="">{t('media_video_glossary_choose')}</option>{Object.entries(profiles).filter(([, entries]) => entries.length).map(([name]) => <option key={name} value={name}>{name}</option>)}
      </select>}
    </div>
    {missingModels && <p className="muted">{t('media_models_missing')}</p>}
    <footer className="live-tool-actions"><button type="button" className="primary-button" disabled={blocked || !valid || missingModels} onClick={() => { store.clearActionError(); setConfirmation('start'); }}><Play size={15} />{t('media_video_start')}</button>
      {videoSession?.running && <button type="button" className="secondary-button live-stop-button" disabled={store.readOnly || !!store.pending} onClick={() => void store.stop()}><Square size={15} />{t('media_video_cancel')}</button>}
    </footer>
    {progress && <div className="live-video-progress"><p className="live-tool-notice" role="status">{t(`media_video_stage_${String(progress.stage || '')}`, undefined, String(progress.message || progress.stage || ''))}{total ? ` · ${completed}/${total}` : ''}</p>
      <progress aria-label={t('media_video_title')} max={total || 1} value={total ? completed : undefined} />
      {typeof progress.elapsed_seconds === 'number' && <p className="muted">{t('media_video_tui_elapsed', { seconds: Math.round(progress.elapsed_seconds) })}</p>}
    </div>}
    {videoSession?.session_id && videoSession.result && <div className="live-tool-actions">{(['video', 'source_srt', 'translated_srt'] as const).filter((artifact) => !!videoSession.result?.[artifact]).map((artifact) => <a className="text-button" key={artifact}
      href={artifactUrl(videoSession.session_id!, artifact)} download><Download size={15} />{artifact === 'video' ? t('media_video_title') : `${t(artifact === 'source_srt' ? 'media_history_source' : 'media_history_translation')} SRT`}</a>)}</div>}
    {confirmation && <GlossaryDialog active={active} title={t(confirmation === 'start' ? 'media_video_start' : 'media_video_ffmpeg_check')} busy={!!store.pending} onClose={() => setConfirmation(undefined)}>
      <div className="live-tool-confirm">{confirmation === 'ffmpeg' ? <p>{t('gui.live.prepareFFmpegHint')}</p> : <>
        <p className="live-tool-path">{draft.input} → {draft.output}</p><p>{t(draft.subtitle === 'hard' ? 'media_video_hard' : 'media_video_soft')}</p>
        <p>{t(draft.asr === 'cloud' ? 'media_video_asr_cloud' : 'media_video_tui_asr_local')}{draft.asr === 'cloud' ? ` · ${draft.endpoint}` : ` · ${selectedRecognizer?.name || draft.recognizer}`}</p>
        <p>{t(draft.translation === 'cloud' ? 'media_video_translation_cloud' : 'media_video_translation_local')}</p>
        {(!store.runtime.data?.ffmpeg || !store.runtime.data.ffprobe) && <p>{t('gui.live.prepareFFmpegHint')}</p>}
      </>}</div>
      {store.actionError && <Feedback message={store.actionError} />}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={!!store.pending} onClick={() => setConfirmation(undefined)}>{t('gui.common.cancel')}</button>
        <button type="button" className="primary-button" disabled={blocked || (confirmation === 'start' && (!valid || missingModels))} onClick={async () => {
          if (confirmation === 'start') await start();
          else if (await store.runRuntime('ffmpeg')) setConfirmation(undefined);
        }}><Check size={15} />{t('media_video_confirm')}</button></footer>
    </GlossaryDialog>}
  </section>;
}
