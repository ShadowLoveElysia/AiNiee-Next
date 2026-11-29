import { useEffect, useState } from 'react';
import { FileJson, LoaderCircle } from 'lucide-react';
import { ApiClient } from '../api/client';
import type { ImportPreview, Rules } from '../api/glossaryContracts';
import { t } from '../i18n';
import { GlossaryDialog } from './GlossaryDialog';
import { Feedback } from './Feedback';
import { PathPicker } from './PathPicker';
import { fileName } from './FileImport';
import { displayValue, RULE_CATEGORIES, ruleCount, ruleEntries } from './glossaryFields';

export function GlossaryImport({ api, busy, error, onClose, parse, parseFile, previewImport, applyImport, active }: {
  api: ApiClient; busy: boolean; error: string; onClose: () => void; active: boolean;
  parse: (content: string, repair?: boolean) => Promise<Rules | undefined>;
  parseFile: (path: string, repair?: boolean) => Promise<Rules | undefined>;
  previewImport: (rules: Rules, mode: 'merge' | 'replace', legacyMappingConfirmed?: boolean) => Promise<ImportPreview | undefined>;
  applyImport: (preview: ImportPreview) => Promise<boolean>;
}) {
  const [content, setContent] = useState('');
  const [filename, setFilename] = useState('');
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [preview, setPreview] = useState<ImportPreview>();
  const [selectedPath, setSelectedPath] = useState('');
  const [choosingPath, setChoosingPath] = useState(false);
  const [fileNeedsParse, setFileNeedsParse] = useState(false);
  useEffect(() => { if (!active) setChoosingPath(false); }, [active]);
  const [pending, setPending] = useState(false);
  const [mappedReviewed, setMappedReviewed] = useState(false);
  const blocked = busy || pending;
  const inspect = async (repair = false) => {
    setPending(true); setPreview(undefined);
    try {
      const rules = fileNeedsParse ? await parseFile(selectedPath, repair) : await parse(content, repair);
      if (rules) {
        if (fileNeedsParse) { setContent(JSON.stringify(rules, null, 2)); setFileNeedsParse(false); }
        setPreview(await previewImport(rules, mode, mappedReviewed));
      }
    } finally { setPending(false); }
  };
  const selectFile = async (path: string) => {
    setChoosingPath(false); setPreview(undefined); setContent(''); setFilename(fileName(path));
    setSelectedPath(path); setFileNeedsParse(true); setPending(true);
    try {
      const rules = await parseFile(path);
      if (rules) { setContent(JSON.stringify(rules, null, 2)); setFileNeedsParse(false); }
    } finally { setPending(false); }
  };
  return <GlossaryDialog title={t('gui.glossary.import')} onClose={onClose} busy={blocked} wide active={active}>
    <button type="button" className="glossary-import-file" disabled={blocked} aria-label={t('gui.glossary.chooseJson')} title={selectedPath || undefined} onClick={() => setChoosingPath(true)}>
      {pending ? <LoaderCircle size={22} className="spin" /> : <FileJson size={22} />}<span>{filename || t('gui.glossary.chooseJson')}</span>
    </button>
    {choosingPath && active && <PathPicker api={api} mode="file" title={t('gui.glossary.chooseJson')} initialPath={selectedPath}
      onClose={() => setChoosingPath(false)} onSelect={(path) => void selectFile(path)} />}
    <div className="field"><label htmlFor="glossary-import-content">{t('gui.glossary.pasteJson')}</label>
      <textarea id="glossary-import-content" className="glossary-json" value={content} rows={7} disabled={blocked} spellCheck={false}
        onChange={(event) => { setContent(event.target.value); setFileNeedsParse(false); setPreview(undefined); }} /></div>
    <div className="field"><label htmlFor="glossary-import-mode">{t('gui.glossary.importMode')}</label>
      <select id="glossary-import-mode" value={mode} disabled={blocked} onChange={(event) => { setMode(event.target.value as 'merge' | 'replace'); setPreview(undefined); }}>
        <option value="merge">{t('gui.glossary.merge')}</option><option value="replace">{t('gui.glossary.replace')}</option></select>
      <span className="field-hint">{t(mode === 'merge' ? 'gui.glossary.mergeHint' : 'gui.glossary.replaceHint')}</span></div>
    <details className="glossary-import-advanced"><summary>{t('gui.glossary.advanced')}</summary>
      <label className="glossary-checkbox"><input type="checkbox" checked={mappedReviewed} disabled={blocked} onChange={(event) => { setMappedReviewed(event.target.checked); setPreview(undefined); }} />{t('gui.glossary.mappingReviewed')}</label>
      <button type="button" className="text-button" disabled={(!content.trim() && !fileNeedsParse) || blocked} onClick={() => void inspect(true)}>{t('gui.glossary.repairJson')}</button>
    </details>
    {error && <Feedback message={error} />}
    {preview && <div className="glossary-import-preview"><h3>{t('gui.glossary.importResult')}</h3>
      <dl>{RULE_CATEGORIES.filter((category) => category.data in preview.source.rules).map((category) => <div key={category.id}><dt>{t(`gui.glossary.category.${category.id}`)}</dt><dd>{ruleCount(preview.rules, category)}</dd></div>)}</dl>
      {RULE_CATEGORIES.filter((category) => category.data in preview.source.rules).map((category) => <details className="glossary-import-sample" key={category.id}>
        <summary>{t(`gui.glossary.category.${category.id}`)}</summary>
        {category.source ? ruleEntries(preview.rules, category).slice(0, 20).map((entry, index) => <div className="glossary-volume-row" key={index}>
          <strong>{displayValue(entry[category.source])}</strong><span>{displayValue(entry[category.target]) || '—'}</span></div>)
          : <p>{String(preview.rules[category.data] || '')}</p>}
      </details>)}
      {preview.issues.length > 0 && <details className="glossary-import-sample"><summary>{t('gui.glossary.checkIssues', { count: preview.issues.length })}</summary>
        <ul>{preview.issues.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul></details>}
    </div>}
    <footer className="form-footer"><button type="button" className="secondary-button" disabled={blocked} onClick={onClose}>{t('gui.glossary.cancel')}</button>
      {preview ? <button type="button" className="primary-button" disabled={blocked} onClick={async () => { if (await applyImport(preview)) onClose(); }}>{blocked && <LoaderCircle size={16} className="spin" />}{t('gui.glossary.confirmImport')}</button>
        : <button type="button" className="primary-button" disabled={(!content.trim() && !fileNeedsParse) || blocked} onClick={() => void inspect()}>{blocked && <LoaderCircle size={16} className="spin" />}{t('gui.glossary.previewImport')}</button>}
    </footer>
  </GlossaryDialog>;
}
