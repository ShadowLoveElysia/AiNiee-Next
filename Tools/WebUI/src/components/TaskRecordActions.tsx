import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, RotateCw } from 'lucide-react';
import { ApiClient } from '../api/client';
import { useResource } from '../api/useResource';
import { sameInput, type ExecutionRecord } from '../api/taskRecords';
import { getIntlLocale, t } from '../i18n';
import { Feedback, Loading } from './Feedback';
import { GlossaryDialog } from './GlossaryDialog';
import { ReexportDialog } from './ReexportDialog';

export interface TaskReference { inputPath: string; outputPath?: string | null; profile?: string | null; rulesProfile?: string | null; taskId?: string; record?: ExecutionRecord }

export function ExecutionDetails({ record, reference }: { record?: ExecutionRecord; reference: TaskReference }) {
  const unknown = t('gui.records.unknown');
  const number = (value: number | null | undefined) => value == null ? unknown : value.toLocaleString(getIntlLocale());
  const details = [
    ['input', reference.inputPath], ['output', record?.output_path || reference.outputPath || unknown],
    ['type', record?.task_type ? t(`gui.tasks.type.${record.task_type}`) : unknown],
    ['profile', record?.profile || unknown], ['rules', record?.rules_profile || unknown],
    ['apis', record?.apis?.map((api) => `${t(`gui.tasks.type.${api.role}`)} · ${api.provider || unknown} / ${api.model || unknown}${api.threads == null ? '' : ` · ${t('gui.records.threads')}: ${api.threads === 0 ? t('gui.records.auto') : api.threads}`}`).join('\n') || unknown],
    ['threads', record?.threads === 0 ? t('gui.records.auto') : number(record?.threads)],
    ['elapsed', record?.elapsed_seconds == null ? unknown : t('gui.records.seconds', { value: number(record.elapsed_seconds) })],
    ['tokens', number(record?.total_tokens)],
    ['batch', record ? record.tokens_limit_switch ? `${number(record.tokens_limit)} Token` : t('gui.records.lines', { value: number(record.lines_limit) }) : unknown],
    ['retry', number(record?.retry)], ['timeout', record?.timeout == null ? unknown : t('gui.records.seconds', { value: record.timeout })],
    ['rounds', number(record?.rounds)],
  ];
  return <><p className="muted task-record-hint">{t(record ? 'gui.records.snapshotHint' : 'gui.records.legacyHint')}</p><dl className="task-setting-details">{details.map(([key, value]) => <div key={key}><dt>{t(`gui.records.${key}`)}</dt><dd>{value}</dd></div>)}</dl></>;
}

export function TaskRecordActions({ api, reference, disabled = false, active = true }: { api: ApiClient; reference: TaskReference; disabled?: boolean; active?: boolean }) {
  const [action, setAction] = useState<'details' | 'export'>();
  const records = useResource<ExecutionRecord[]>(api, '/task-records', !!action && active);
  const record = records.data?.find((item) => reference.taskId ? item.task_id === reference.taskId : sameInput(item.input_path, reference.inputPath)) || reference.record;
  return <>
    <span className="task-record-actions"><button type="button" className="icon-button" aria-label={t('gui.records.details')} title={t('gui.records.details')} onClick={(event) => { event.preventDefault(); event.stopPropagation(); setAction('details'); }}><Info size={16} /></button>
      <button type="button" className="icon-button" disabled={disabled} aria-label={t('gui.records.reexport')} title={t('gui.records.reexport')} onClick={(event) => { event.preventDefault(); event.stopPropagation(); setAction('export'); }}><RotateCw size={16} /></button></span>
    {action === 'details' && createPortal(<GlossaryDialog active={active} title={t('gui.records.details')} onClose={() => setAction(undefined)} wide>
      {records.loading && !records.data && <Loading />}{records.error && <Feedback message={records.error} retry={records.retry} />}
      <ExecutionDetails record={record} reference={reference} />
    </GlossaryDialog>, document.body)}
    {action === 'export' && createPortal(records.loading && !records.data && !reference.record
      ? <GlossaryDialog active={active} title={t('gui.records.reexport')} onClose={() => setAction(undefined)}><Loading /></GlossaryDialog>
      : <ReexportDialog api={api} active={active} reference={reference} record={record} disabled={disabled} onClose={() => setAction(undefined)} />, document.body)}
  </>;
}
