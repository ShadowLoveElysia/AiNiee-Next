import { useState } from 'react';
import { ArrowRightLeft, CloudUpload, PenTool, Type, WandSparkles } from 'lucide-react';
import { GlossaryDialog } from '../../components/GlossaryDialog';
import { Feedback } from '../../components/Feedback';
import { CUSTOM_LANGUAGE, isKnownLanguage, LanguageField, languageLabel } from '../../components/LanguageField';
import { t } from '../../i18n';
import { m, type Item, type MangaMode, type Page, type Project, type Volume } from './api';
import type { Desk } from './useManga';
import type { Routing } from './MangaSetup';
import { PinField, RunLimits, type RunPreferences } from './MangaSettings';
import type { Submitted } from './usePinnedRuns';

interface DialogProps { desk: Desk; close(): void; active: boolean }
export type Submission = { volume: Volume; page?: Page; action: 'run' | 'redraw' | 'replan'; reviewed?: Item[] };

export function DirectModeInfo({ redraw = false }: { redraw?: boolean }) {
  return <dl className="mg-direct-info">
    <dt>{m('direct.benefits')}</dt>
    <dd>{m(redraw ? 'direct.redraw' : 'direct.speed')}</dd>
    {!redraw && <><dt>{m('direct.quality')}</dt><dd>{m('direct.draft')}</dd></>}
    <dt>{m('direct.image')}</dt><dd>{m('direct.imageRisk')}</dd>
    <dt>{m('direct.cost')}</dt><dd>{m('direct.charges')}</dd>
    <dt>{m('direct.privacy')}</dt>
    <dd>{m('cloudInfo')} {!redraw && m('direct.textProvider')} {m('direct.training')}</dd>
    <dt className="mg-confidential">{m('direct.confidential')}</dt>
    <dd><strong>{m('direct.sensitive')}</strong></dd>
  </dl>;
}

export function ModePicker({ active, name, enter, cancel, disabled, traditional }: {
  active: boolean; name: string; disabled: boolean; enter(mode: MangaMode): void; cancel?: () => void; traditional: boolean;
}) {
  const [choice, setChoice] = useState<'direct' | 'manual'>();
  const back = () => setChoice(undefined);
  return <section className="mg-empty mg-modes panel">
    <h2>{m('chooseMode')}</h2>
    <p>{name || m('first')}</p>
    <div className="mg-mode-list">
      <button className="mg-mode" onClick={() => setChoice('direct')} aria-haspopup="dialog">
        <WandSparkles size={24} /><strong>{m('direct.title')}</strong><span>{m('autoHint')}</span>
      </button>
      {traditional ? <button className="mg-mode" disabled={disabled} onClick={() => enter('traditional')}>
        <Type size={24} /><strong>{m('traditional.title')}</strong><span>{m('traditional.hint')}</span>
      </button> : <button className="mg-mode" onClick={() => setChoice('manual')} aria-haspopup="dialog">
        <PenTool size={24} /><strong>{m('manual')}</strong><span>{m('manualHint')}</span>
      </button>}
    </div>
    {cancel && <button className="mg-tool" onClick={cancel}>{m('back')}</button>}
    {choice === 'manual' && <GlossaryDialog title={m('manual')} active={active} onClose={back}>
      <div className="mg-form"><p>{m('developing')}</p>
        <div className="mg-row"><button className="secondary-button" onClick={back}>{m('back')}</button>
          <button className="primary-button" onClick={() => setChoice('direct')}>{m('useDirect')}</button></div>
      </div>
    </GlossaryDialog>}
    {choice === 'direct' && <GlossaryDialog title={m('notice')} active={active} onClose={back} wide icon={<CloudUpload size={21} />}>
      <div className="mg-form mg-run">
        <strong>{m('noticeHint')}</strong>
        <DirectModeInfo />
        <div className="mg-row"><button className="secondary-button" onClick={back}>{m('back')}</button>
          <span className="mg-spacer" /><button className="primary-button" disabled={disabled} onClick={() => { back(); enter('direct'); }}>{m('understand')}</button></div>
      </div>
    </GlossaryDialog>}
  </section>;
}

export function direction(project: Project) {
  return `${languageLabel(project.source_language)} → ${languageLabel(project.target_language)}`;
}

function languageChoice(value: string, source = false) {
  return isKnownLanguage(value) || (source && value === 'auto')
    ? { value, custom: '' } : { value: CUSTOM_LANGUAGE, custom: value };
}

export function ProjectDialog({ desk, close, active, created, project, disabled }: DialogProps & {
  created(id: string): void; project?: Project; disabled: boolean;
}) {
  const [name, setName] = useState('');
  const [from, setFrom] = useState(() => languageChoice(project?.source_language ?? 'Japanese', true));
  const [to, setTo] = useState(() => languageChoice(project?.target_language ?? 'Chinese'));
  const source = from.value === CUSTOM_LANGUAGE ? from.custom.trim() : from.value;
  const target = to.value === CUSTOM_LANGUAGE ? to.custom.trim() : to.value;
  const stale = project && (desk.id !== project.id || desk.volume?.project.revision !== project.revision);
  const unsupported = project && !desk.caps?.can_edit_languages;
  const blocked = disabled || !!unsupported || !!stale;
  const invalid = blocked || !source || !target || (project
    ? source === project.source_language && target === project.target_language : !name.trim());
  const scripted = project && desk.volume?.pages.filter(p => p.script && !p.language_stale).length;

  function languageField(kind: 'source' | 'target') {
    const [choice, change] = kind === 'source' ? [from, setFrom] : [to, setTo];
    return <LanguageField idPrefix="manga-" kind={kind} {...choice} disabled={blocked} allowInherit={false} maxLength={200}
      onChange={value => change({ ...choice, value })} onCustom={custom => change({ ...choice, custom })} />;
  }
  return <GlossaryDialog title={m(project ? 'editLanguages' : 'new')} onClose={close} busy={desk.busy} active={active}>
    <form className="mg-form" onSubmit={event => {
      event.preventDefault();
      if (invalid) return;
      void desk.perform(async () => {
        if (project) {
          await desk.worker.changeLanguages(project, source, target);
        } else {
          const result = await desk.worker.create(name.trim(), source, target);
          desk.select(result.id); created(result.id);
        }
        desk.refreshCatalog(); close();
      });
    }}>
      {!project && <label>{m('name')}<input required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>}
      {project && !unsupported && <p className="mg-note">{m('languageScope', { name: project.name })}</p>}
      <div className="mg-language-fields">
        {languageField('source')}
        <button type="button" className="icon-button" aria-label={m('swapLanguages')} title={m('swapLanguages')}
          disabled={blocked || !source || !target || source === 'auto'} onClick={() => { setFrom(to); setTo(from); }}>
          <ArrowRightLeft size={16} />
        </button>
        {languageField('target')}
      </div>
      {unsupported ? <p className="mg-warning">{m('languageUpdate')}</p>
        : stale ? <p className="mg-warning" role="alert">{m('error.EDIT_CONFLICT')}</p>
        : !!scripted && <p className="mg-warning">{m('languageWarning', { n: scripted })}</p>}
      {desk.error && <Feedback message={desk.error} />}
      <div className="mg-row">
        <span className="mg-spacer" />
        <button type="button" className="secondary-button" disabled={desk.busy} onClick={close}>{t('gui.common.cancel')}</button>
        <button className="primary-button" disabled={invalid}>{project ? t('gui.common.save') : m('create')}</button>
      </div>
    </form>
  </GlossaryDialog>;
}

export function DirectPanel({ desk, close, active, request, routing, options, submitted }: DialogProps & {
  request: Submission; routing?: Routing; options: RunPreferences; submitted: Submitted;
}) {
  const { volume, page, action } = request;
  const scope = page ? [page] : volume.pages.filter(p => p.text_presence !== 'none_confirmed' && !p.active_page_final);
  const suggested = Math.min(100000, scope.length * 4);
  const budget = options.preferences.maxCalls || suggested;
  const [consent, setConsent] = useState(false);
  const [pin, setPin] = useState(false);
  const stale = desk.volume?.snapshot_cursor !== volume.snapshot_cursor;
  const outdated = new Set(volume.stale_pages);
  const repeat = !page && scope.filter(p => !outdated.has(p.id) && p.candidates.some(c => c.status === 'needs_review')).length;
  return <form className="mg-form mg-run" onSubmit={event => {
      event.preventDefault();
      if (!active || !consent || stale || !scope.length || desk.busy) return;
      void desk.perform(async () => {
        const job = await desk.worker.run(volume, action, budget, options.volumeIndex, page?.id);
        submitted(job.id, pin && routing?.edit ? { budget } : undefined);
        close();
      });
    }}>
      <div className="mg-row"><strong>{volume.project.name} · {page ? m('page', { n: volume.pages.indexOf(page) + 1 }) : m('scope', { n: scope.length })}</strong>
        <span className="mg-direct-tag">{m('direct.title')}</span></div>
      <p>{direction(volume.project)} · {m(action === 'redraw' ? 'direct.redraw' : 'autoHint')}</p>
      <p className="mg-warning">{m('submitNotice')}</p>
      {routing?.edit && <div>
        <dl className="mg-direct-info">
          {routing.vision && <><dt>{m('visionTitle')}</dt><dd>{routing.vision.model} · {routing.vision.url}</dd></>}
          <dt>{m('editTitle')}</dt><dd>{routing.edit.model} · {routing.edit.url}</dd>
        </dl>
        <p className="mg-note">{m('changeService')}</p>
      </div>}
      {!!repeat && <p className="mg-warning">{m('repeat', { n: repeat })}</p>}
      {!page && scope.some(p => p.language_stale) && <p className="mg-warning">{m('languageRerun')}</p>}
      <details><summary>{m('direct.guide')}</summary><DirectModeInfo redraw={action === 'redraw'} /></details>
      {action === 'replan' && <p className="mg-warning">{m('replanHint')}</p>}
      <RunLimits options={options} suggested={suggested} />
      <label className="mg-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />{m('consent')}</label>
      {routing?.edit && <PinField value={pin} change={setPin} />}
      {stale && <p className="mg-warning">{m('error.EDIT_CONFLICT')}</p>}
      {desk.error && <Feedback message={desk.error} />}
      <button className="primary-button" disabled={!consent || !scope.length || stale || desk.busy}>{m('submit')}</button>
    </form>;
}
