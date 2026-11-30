import { useState } from 'react';
import type { useGlossaryExtraction } from '../api/useGlossaryExtraction';
import { ApiClient } from '../api/client';
import { t } from '../i18n';
import { FileImport, fileName } from './FileImport';
import { ImportedFileCard } from './ImportedFileCard';
import { PathPicker } from './PathPicker';

export function GlossaryExtractionSources({ store, api }: { store: ReturnType<typeof useGlossaryExtraction>; api: ApiClient }) {
  const [replacing, setReplacing] = useState<string>();
  return <section className="panel extraction-input"><h2>{t('gui.extraction.source')}</h2>
    <FileImport api={api} disabled={store.busy} onFile={(file) => { if (file) void store.addSources([file]); }} onFiles={(files) => void store.addSources(files)}
      onBusy={store.setUploading} onInvalidate={() => store.setScan(undefined)} />
    <div className="extraction-sources">{store.sources.map((file) => <ImportedFileCard key={file.path} file={file} disabled={store.busy}
      onReplace={() => setReplacing(file.path)} onRemove={() => { store.setSources((current) => current.filter((item) => item.path !== file.path)); store.setScan(undefined); }}>
      {store.settings.incremental && <div className="extraction-source-volume"><label htmlFor={`source-volume-${store.sources.indexOf(file)}`}>{t('gui.extraction.sourceVolume')}</label>
        <input id={`source-volume-${store.sources.indexOf(file)}`} type="number" min={0} disabled={store.busy} value={file.volume}
          placeholder={t('gui.extraction.volumeUnknown')}
          aria-label={t('gui.extraction.volumeFor', { file: file.name })} onChange={(event) => store.setSourceVolume(file.path, event.target.value === '' ? '' : event.target.valueAsNumber)} />
        <small>{t('gui.extraction.volumeReview')}</small></div>}
    </ImportedFileCard>)}</div>
    {store.preparing && <p className="muted" role="status">{t('gui.extraction.preparingSources')}</p>}
    {replacing && <PathPicker api={api} mode="any" initialPath={replacing} title={t('gui.fileImport.selectInputPath')} onClose={() => setReplacing(undefined)}
      onSelect={(path) => { void store.addSources([{ path, name: fileName(path) }], replacing); setReplacing(undefined); }} />}
  </section>;
}
