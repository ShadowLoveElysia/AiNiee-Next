import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { FolderOpen, LoaderCircle, Upload } from 'lucide-react';
import { ApiClient, errorMessage } from '../api/client';
import type { UploadResult } from '../api/contracts';
import { Feedback } from './Feedback';
import { PathPicker } from './PathPicker';
import { captureDroppedFiles, droppedFiles } from '../api/droppedFiles';
import { ImportedFileCard } from './ImportedFileCard';

export interface DraftFile { path: string; name: string; size?: number }
export const fileName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

export function FileImport({ api, file, disabled, onFile, onBusy, issue, onInvalidate, onFiles, batchUpload = false, expandDirectories = false }: {
  api: ApiClient; file?: DraftFile; disabled: boolean; onFile: (file?: DraftFile) => void;
  onBusy: (busy: boolean) => void; issue?: string; onInvalidate: () => void;
  onFiles?: (files: DraftFile[]) => void;
  batchUpload?: boolean;
  expandDirectories?: boolean;
}) {
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [error, setError] = useState('');
  const [choosingPath, setChoosingPath] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current?.abort(); }; }, []);
  useEffect(() => setError(''), [file?.path]);
  const cancel = () => {
    request.current?.abort(); request.current = null; setUploadName(''); onBusy(false);
    setError(t('gui.fileImport.cancelled'));
  };
  const importSelection = async (name: string, work: (controller: AbortController) => Promise<void>) => {
    if (!mounted.current || disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller; setError(''); setUploadName(name); onBusy(true); onInvalidate();
    try { await work(controller); }
    catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error && failure.message === 'limit' ? t('gui.extraction.tooManyFiles') : errorMessage(failure));
    } finally {
      if (request.current === controller) { request.current = null; setUploadName(''); onBusy(false); }
    }
  };
  const deliver = (files: DraftFile[]) => {
    if (!files.length) throw new Error(t('gui.fileImport.noFiles'));
    if (onFiles) onFiles(files);
    else if (files.length === 1) onFile(files[0]);
    else throw new Error(t('gui.fileImport.singleFile'));
  };
  const uploadFiles = async (files: File[], controller: AbortController) => {
    controller.signal.throwIfAborted();
    if (!files.length) throw new Error(t('gui.fileImport.noFiles'));
    if (!onFiles && files.length !== 1) { setError(t('gui.fileImport.singleFile')); return; }
    if (!batchUpload && files.length > 100) { setError(t('gui.extraction.tooManyFiles')); return; }
    const selected = files[0];
    if (onFiles && (files.length > 1 || batchUpload)) {
      const batches: File[][] = [[]];
      let bytes = 0;
      for (const source of files) {
        let batch = batches[batches.length - 1];
        if (batchUpload && batch.length && (batch.length >= 100 || bytes + source.size > 512 * 1024 * 1024)) {
          batch = []; batches.push(batch); bytes = 0;
        }
        batch.push(source); bytes += source.size;
      }
      const result: DraftFile[] = [];
      for (const batch of batches) {
        const body = new FormData();
        batch.forEach((source) => body.append('files', source));
        const imported = await api.request<DraftFile[]>('/files/upload-batch', { method: 'POST', body, signal: controller.signal, timeout: 120000 });
        if (controller.signal.aborted) return;
        result.push(...imported);
      }
      deliver(result);
      return;
    }
    const body = new FormData(); body.append('file', selected);
    const result = await api.request<UploadResult>('/files/upload', { method: 'POST', body, signal: controller.signal, timeout: 120000 });
    if (controller.signal.aborted) return;
    if ('status' in result) setError(t('gui.fileImport.limitReached', { count: result.limit }));
    else deliver([{ path: result.path, name: selected.name, size: selected.size }]);
  };
  const upload = (files: FileList | File[]) => files.length && importSelection(files[0].name, (controller) => uploadFiles([...files], controller));
  const selectPaths = (paths: string[]) => {
    if (disabled || request.current || !paths.length) return;
    setChoosingPath(false);
    if (!expandDirectories) { deliver(paths.map((path) => ({ path, name: fileName(path) }))); setError(''); return; }
    void importSelection(fileName(paths[0]), async (controller) => {
      const found = new Map<string, DraftFile>();
      for (let offset = 0; offset < paths.length; offset += 100) {
        const files = await api.request<DraftFile[]>('/files/analysis-inputs', { method: 'POST',
          body: { files: paths.slice(offset, offset + 100).map((path) => ({ path })) }, signal: controller.signal, timeout: 60000 });
        if (controller.signal.aborted) return;
        for (const file of files) found.set(file.path, file);
      }
      deliver([...found.values()]);
    });
  };
  return <div className="import-section" onDragEnter={(event) => {
    event.preventDefault(); if (!disabled && !uploadName) { depth.current++; setDragging(true); }
  }} onDragOver={(event) => {
    event.preventDefault(); event.dataTransfer.dropEffect = disabled || request.current ? 'none' : 'copy';
  }} onDragLeave={(event) => {
    event.preventDefault(); if (--depth.current <= 0) { depth.current = 0; setDragging(false); }
  }} onDrop={(event) => {
    event.preventDefault(); depth.current = 0; setDragging(false);
    if (disabled || request.current) return;
    try {
      const transfer = event.dataTransfer;
      const name = transfer.files[0]?.name || t('gui.fileImport.importing');
      const sources = captureDroppedFiles(transfer);
      void importSelection(name, async (controller) => {
        const files = await droppedFiles(sources, batchUpload ? Number.MAX_SAFE_INTEGER : 100, controller.signal);
        await uploadFiles(files, controller);
      });
    } catch (failure) { setError(errorMessage(failure)); }
  }}>
    {uploadName ? <div className="file-row"><LoaderCircle className="spin" size={24} />
      <div className="file-info"><strong title={uploadName}>{uploadName}</strong><span>{t('gui.fileImport.importing')}</span></div>
      <button className="text-button" onClick={cancel}>{t('gui.common.cancel')}</button>
    </div> : file ? <ImportedFileCard file={file} disabled={disabled} dragging={dragging} onReplace={() => setChoosingPath(true)} onRemove={() => { onFile(undefined); setError(''); }} />
      : <button type="button" className={`dropzone ${dragging ? 'dragging' : ''}`} disabled={disabled} onClick={() => setChoosingPath(true)}>
      <span className="upload-icon"><Upload size={26} strokeWidth={1.5} /></span>
      <strong>{t('gui.fileImport.dropHere')}</strong><span className="choose-file"><FolderOpen size={16} />{t('gui.fileImport.selectPath')}</span>
    </button>}
    {batchUpload && <input className="batch-file-input" type="file" multiple aria-label={t('gui.batch.importFiles')} disabled={disabled || !!uploadName}
      onChange={(event) => { if (event.target.files) void upload([...event.target.files]); event.target.value = ''; }} />}
    {choosingPath && <PathPicker api={api} mode="any" initialPath={file?.path} title={t('gui.fileImport.selectInputPath')} onClose={() => setChoosingPath(false)}
      onSelectMany={onFiles ? selectPaths : undefined} onSelect={(path) => selectPaths([path])} />}
    {(error || issue) && <Feedback message={error || issue!} />}
  </div>;
}
