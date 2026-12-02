import { useState } from 'react';
import { BookOpen, X } from 'lucide-react';
import { ApiClient } from '../api/client';
import type { TaskType } from '../api/contracts';
import type { QueueRecord } from '../api/queueContracts';
import type { BatchRequest } from '../api/batchContracts';
import { useResource } from '../api/useResource';
import { t } from '../i18n';
import { BatchPreflightDialog, type BatchCheckDraft } from './BatchPreflightDialog';
import { GlossaryDialog } from './GlossaryDialog';
import { FileImport, fileName, type DraftFile } from './FileImport';
import { ImportedFileCard } from './ImportedFileCard';
import { Feedback } from './Feedback';

export function BatchQueueTaskEditor({ api, item, disabled = false, onClose, onSaved, onSingle, active = true }: {
  api: ApiClient; item?: QueueRecord; disabled?: boolean; onClose: () => void; onSaved: () => void; onSingle?: () => void; active?: boolean;
}) {
  const stored = item?.batch && typeof item.batch === 'object' ? item.batch as { request?: BatchRequest; books?: { input_path: string; volume?: number }[] } : undefined;
  const original = stored?.request;
  const [files, setFiles] = useState<DraftFile[]>(() => (original?.inputs || stored?.books || []).map(book => ({ path: book.input_path, name: fileName(book.input_path) })));
  const [kind, setKind] = useState<TaskType>(original?.task_type || 'translate');
  const [profile, setProfile] = useState(original?.profile || item?.profile || '');
  const [limit, setLimit] = useState(original?.max_parallel_books ? String(original.max_parallel_books) : '');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [request, setRequest] = useState<BatchRequest>();
  const [check, setCheck] = useState<BatchCheckDraft>(() => ({ volumes: Object.fromEntries((stored?.books || []).filter(book => book.volume != null).map(book => [book.input_path, String(book.volume)])), decisions: {} }));
  const config = useResource<{ max_parallel_books: number }>(api, '/config', active);
  const profiles = useResource<string[]>(api, '/profiles', active);
  const effectiveLimit = limit || String(config.data?.max_parallel_books || '');
  const addFiles = (added: DraftFile[]) => { setFiles(current => [...current, ...added.filter(file => !current.some(old => old.path === file.path))]); setCheck(current => ({ ...current, decisions: {} })); };
  if (request) return <BatchPreflightDialog api={api} active={active} request={request} destination="queue" draft={check} onDraft={setCheck}
    queueTarget={item ? { taskId: item.task_id, revision: item.revision } : undefined} onClose={() => setRequest(undefined)} onSubmitted={onSaved} />;
  return <GlossaryDialog title={item ? t('gui.queue.edit') : t('gui.tasks.add')} icon={<BookOpen size={20} />} wide active={active} onClose={onClose} busy={uploading}>
    <div className="batch-queue-editor-body">
      <div className="field"><label htmlFor="batch-queue-type">{t('gui.tasks.method')}</label><select id="batch-queue-type" value="batch" disabled={disabled || uploading} onChange={() => onSingle?.()}>
        <option value="batch">{t('gui.tasks.type.batch')}</option>{onSingle && <option value="single">{t('gui.batch.queue.single')}</option>}
      </select></div>
      <div className="task-configuration-row">
        <div className="field"><label htmlFor="batch-queue-phase">{t('gui.batch.queue.operation')}</label><select id="batch-queue-phase" value={kind} disabled={disabled || uploading}
          onChange={event => { setKind(event.target.value as TaskType); setCheck(current => ({ ...current, decisions: {}, budgets: undefined })); }}>
          {(['translate', 'polish', 'all_in_one'] as const).map(type => <option key={type} value={type}>{t(`gui.tasks.type.${type}`)}</option>)}
        </select></div>
        <div className="field"><label htmlFor="batch-queue-profile">{t('gui.workspace.profile')}</label><select id="batch-queue-profile" value={profile} disabled={disabled || uploading} onChange={event => { setProfile(event.target.value); setCheck(current => ({ ...current, decisions: {} })); }}>
          <option value="">{t('gui.workspace.currentProfile')}</option>{profiles.data?.map(name => <option key={name} value={name}>{name.replace(/\.json$/, '')}</option>)}
        </select></div>
      </div>
      <label className="workspace-book-limit workspace-book-limit-row" htmlFor="batch-queue-limit">{t('gui.batch.bookLimit')}<input id="batch-queue-limit" value={effectiveLimit} inputMode="numeric" disabled={disabled || uploading}
        onChange={event => {
          setLimit(event.target.value);
          setCheck(current => ({ ...current, decisions: { ...current.decisions, book_policy: undefined,
            risk_policy: current.decisions.risk_policy === 'auto' ? 'auto' : undefined, risk_confirmed: false, confirmed: false },
          }));
        }} /></label>
      <FileImport api={api} disabled={disabled || uploading} onFile={file => file && addFiles([file])} onFiles={addFiles} batchUpload expandDirectories onBusy={setUploading} onInvalidate={() => setError('')} />
      <div className="workspace-batch-files">{files.map(file => <ImportedFileCard key={file.path} file={file} disabled={disabled || uploading} hideActions onRemove={() => {}} onReplace={() => {}}>
        <button type="button" className="icon-button" aria-label={`${t('gui.fileImport.remove')}: ${file.name}`} disabled={disabled || uploading} onClick={() => { setFiles(files.filter(old => old.path !== file.path)); setCheck(current => ({ ...current, decisions: {} })); }}><X size={16} /></button>
      </ImportedFileCard>)}</div>
      {config.error && <Feedback message={config.error} retry={config.retry} />}{profiles.error && <Feedback message={profiles.error} retry={profiles.retry} />}{error && <Feedback message={error} />}
    </div>
    <footer className="dialog-footer"><button type="button" className="secondary-button" disabled={uploading} onClick={onClose}>{t('gui.common.cancel')}</button>
      <button type="button" className="primary-button" disabled={disabled || uploading || !config.data} onClick={() => {
        if (!files.length) { setError(t('gui.workspace.selectInput')); return; }
        if (!/^[1-9]\d*$/.test(effectiveLimit) || !Number.isSafeInteger(Number(effectiveLimit))) { setError(t('gui.batch.invalidLimit')); return; }
        setRequest({ ...original, task_type: kind, profile: profile || undefined, inputs: files.map(file => ({ input_path: file.path })), max_parallel_books: Number(effectiveLimit) });
      }}>{t('gui.batch.check.title')}</button>
    </footer>
  </GlossaryDialog>;
}
