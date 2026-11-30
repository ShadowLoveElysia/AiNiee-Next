import { useState } from 'react';
import { LoaderCircle, ScanText, Sparkles } from 'lucide-react';
import type { useGlossaryExtraction } from '../api/useGlossaryExtraction';
import { useResource } from '../api/useResource';
import { ApiClient } from '../api/client';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { ExtractionProfileSelect } from './ExtractionSelectors';

export function GlossaryExtractionSettings({ store, api, active }: { store: ReturnType<typeof useGlossaryExtraction>; api: ApiClient; active: boolean }) {
  const [showPrompt, setShowPrompt] = useState(false);
  const prompt = useResource<{ content: string }>(api, `/prompt-documents/System/${encodeURIComponent(store.settings.promptFile)}`, active && showPrompt);
  const s = store.settings;
  const invalidRange = store.percent === '' || !Number.isInteger(store.percent) || store.percent < 1 || store.percent > 100;
  const invalidFrequency = store.minimum === '' || !Number.isInteger(store.minimum) || store.minimum < 1;
  return <section className="panel extraction-settings"><h2>{t('gui.extraction.settings')}</h2>
    <div className="extraction-config-row"><div className="field"><label htmlFor="extraction-prompt">{t('gui.extraction.promptFile')}</label><select id="extraction-prompt" value={s.promptFile} disabled={store.busy} onChange={(event) => store.updateSettings({ promptFile: event.target.value })}>
      {[...new Set([s.promptFile, ...(store.promptFiles.data || [])])].filter(Boolean).map((filename) => <option value={filename} key={filename}>{filename}</option>)}</select><span className="field-hint">Resource/Prompt/System/{s.promptFile}</span></div>
      <ExtractionProfileSelect store={store} active={active} /></div>
    <button type="button" className="text-button" aria-expanded={showPrompt} onClick={() => setShowPrompt((value) => !value)}>{t('gui.extraction.previewPrompt')}</button>
    {showPrompt && <div className="extraction-prompt-preview">{prompt.error && <Feedback message={prompt.error} retry={prompt.retry} />}{prompt.loading && <LoaderCircle size={16} className="spin" />}<pre>{prompt.data?.content}</pre></div>}
    <div className="extraction-range-fields"><div className="field"><label htmlFor="extraction-percent">{t('gui.extraction.percent')}</label><input id="extraction-percent" type="number" min={1} max={100} value={store.percent} disabled={store.busy || s.analysisLines !== ''} onChange={(event) => { store.setPercent(event.target.value === '' ? '' : event.target.valueAsNumber); store.setScan(undefined); }} /></div>
      <div className="field"><label htmlFor="extraction-lines">{t('gui.extraction.analysisLines')}</label><input id="extraction-lines" type="number" min={1} value={s.analysisLines} placeholder={t('gui.common.inherit')} disabled={store.busy} onChange={(event) => store.updateSettings({ analysisLines: event.target.value === '' ? '' : event.target.valueAsNumber })} /></div></div>
    <div className="field"><label htmlFor="extraction-mode">{t('gui.extraction.mode')}</label><select id="extraction-mode" value={store.mode} disabled={store.busy} onChange={(event) => store.setMode(event.target.value)}>{['full', 'split', 'incremental_split'].map((mode) => <option key={mode} value={mode}>{t(`gui.extraction.mode.${mode}`)}</option>)}</select></div>
    {store.mode === 'incremental_split' && <div className="field"><label htmlFor="extraction-split-tokens">{t('gui.extraction.splitTokens')}</label><input id="extraction-split-tokens" type="number" min={1} max={256000} value={s.splitTokens} disabled={store.busy} onChange={(event) => store.updateSettings({ splitTokens: event.target.value === '' ? '' : event.target.valueAsNumber })} /></div>}
    <label className="glossary-checkbox"><input type="checkbox" checked={store.translateDuring} disabled={store.busy} onChange={(event) => store.setTranslateDuring(event.target.checked)} />{t('gui.extraction.translateDuring')}</label>
    <label className="glossary-checkbox"><input type="checkbox" checked={s.incremental} disabled={store.busy} onChange={(event) => store.updateSettings({ incremental: event.target.checked })} />{t('gui.extraction.incremental')}</label>
    <p className="field-hint extraction-incremental-hint">{t('gui.extraction.volumeHint')}</p>
    <details><summary>{t('gui.providers.advanced')}</summary><div className="field"><label htmlFor="extraction-frequency">{t('gui.extraction.minimum')}</label><input id="extraction-frequency" type="number" min={1} value={store.minimum} disabled={store.busy} onChange={(event) => store.setMinimum(event.target.value === '' ? '' : event.target.valueAsNumber)} /></div>
      {s.incremental && <div className="extraction-incremental-options"><label className="glossary-checkbox"><input type="checkbox" checked={s.allowNew} disabled={store.busy} onChange={(event) => store.updateSettings({ allowNew: event.target.checked })} />{t('gui.extraction.allowNew')}</label>
        <label className="glossary-checkbox"><input type="checkbox" checked={s.replaceExisting} disabled={store.busy} onChange={(event) => store.updateSettings({ replaceExisting: event.target.checked })} />{t('gui.extraction.allowUpdates')}</label>
        </div>}
    </details>
    {store.scan && <p className="extraction-scan" role="status">{t('gui.extraction.scanResult', { lines: store.scan.total_lines, tokens: store.scan.estimated_tokens })}</p>}
    <p className="field-hint">{t('gui.extraction.requestHint')}</p>
    <footer className="form-footer"><button type="button" className="secondary-button" disabled={store.busy || !store.sources.length || invalidRange || store.invalidSettings} onClick={() => void store.scanSources()}>{store.scanning ? <LoaderCircle size={16} className="spin" /> : <ScanText size={16} />}{t('gui.extraction.scan')}</button>
      <button type="button" className="primary-button" disabled={store.busy || !store.sources.length || invalidRange || invalidFrequency || store.invalidSettings} onClick={() => void store.analyze()}>{store.job.busy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{t('gui.extraction.start')}</button></footer>
  </section>;
}
