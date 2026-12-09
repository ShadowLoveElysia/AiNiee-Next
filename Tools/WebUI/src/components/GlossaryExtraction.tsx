import { ArrowLeft, Check, GitMerge, LoaderCircle, Square } from 'lucide-react';
import { useGlossaryExtraction, type ExtractionContext } from '../api/useGlossaryExtraction';
import { t } from '../i18n';
import { Feedback } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { RULE_CATEGORIES } from './glossaryFields';
import { GlossaryExtractionResults } from './GlossaryExtractionResults';
import { GlossaryExtractionSettings } from './GlossaryExtractionSettings';
import { GlossaryExtractionSources } from './GlossaryExtractionSources';

interface Props extends ExtractionContext { onBack: () => void }

export function GlossaryExtraction({ onBack, ...context }: Props) {
  const { api, active, disabled } = context;
  const store = useGlossaryExtraction(context);
  const stage = store.job.job?.status === 'stopping' ? 'stopping' : store.job.job?.progress?.stage;
  const progressLabel = stage ? t(`gui.extraction.stage.${stage}`, {}, t('gui.extraction.running')) : t('gui.extraction.running');
  return <div className="extraction-workspace">
    <header className="page-heading extraction-heading"><div className="embedded-heading"><button type="button" className="icon-button" aria-label={t('gui.extraction.back')} disabled={store.job.busy || store.applying || store.uploading} onClick={async () => { await store.leaveWorkspace(); onBack(); }}><ArrowLeft size={20} /></button>
      <div><h2>{t('gui.extraction.title')}</h2></div></div>
      {store.job.busy && <button className="secondary-button" onClick={store.job.stop}><Square size={15} />{t('gui.extraction.stop')}</button>}
    </header>
    <div className="extraction-grid"><GlossaryExtractionSources store={store} api={api} /><GlossaryExtractionSettings store={store} api={api} active={active} /></div>
    {(store.error || store.job.error || store.profiles.error) && <Feedback message={store.error || store.job.error || store.profiles.error!} />}
    {store.job.busy && <div className="extraction-progress" role="status"><LoaderCircle size={18} className="spin" />{progressLabel}</div>}
    {store.result && <GlossaryExtractionResults store={store} active={active} />}
    {store.preview && <GlossaryDialog active={active} busy={store.applying} title={t('gui.extraction.confirmMerge')} icon={<GitMerge size={19} aria-hidden="true" />} onClose={() => store.setPreview(undefined)}><p className="glossary-dialog-copy">{t('gui.extraction.mergeHint', { profile: store.targets.selected })}</p>
      <dl className="task-setting-details">{RULE_CATEGORIES.filter((item) => item.data in store.preview!.summary).map((item) => <div key={item.id}><dt>{t(`gui.glossary.category.${item.id}`)}</dt><dd>{store.preview!.summary[item.data]}</dd></div>)}</dl>
      {store.targets.error && <Feedback message={store.targets.error} />}
      <footer className="form-footer"><button type="button" className="secondary-button" disabled={store.applying} onClick={() => store.setPreview(undefined)}>{t('gui.common.cancel')}</button><button type="button" className="primary-button" disabled={store.applying || disabled} onClick={() => void store.confirmMerge()}><Check size={16} />{t('gui.extraction.confirmMerge')}</button></footer>
    </GlossaryDialog>}
  </div>;
}
