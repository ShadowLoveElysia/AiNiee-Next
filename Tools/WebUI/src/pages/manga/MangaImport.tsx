import { useRef, useState, type DragEvent } from 'react';
import { ImagePlus, Images, LoaderCircle } from 'lucide-react';
import type { ApiClient } from '../../api/client';
import { droppedFiles } from '../../api/droppedFiles';
import { fileName } from '../../components/FileImport';
import { PathPicker } from '../../components/PathPicker';
import { m } from './api';
import type { Desk } from './useManga';

const maxPages = 2000;
const supported = /\.(png|jpe?g|webp)$/i;
const nameOf = (file: File | string) => typeof file === 'string' ? fileName(file) : file.name;

export function useMangaImport(api: ApiClient, desk: Desk, disabled: boolean, onImported: () => void) {
  const [picking, setPicking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState('');
  const depth = useRef(0);
  const { volume, caps } = desk;
  const blocked = disabled || !volume || !caps;

  function receive(source: string[] | DataTransfer) {
    setPicking(false);
    if (blocked) return;
    void desk.perform(async () => {
      const remaining = maxPages - volume.pages.length;
      let files: (File | string)[];
      try {
        // Read the transfer before the browser releases the drop event.
        files = Array.isArray(source) ? source : await droppedFiles(source, remaining);
      } catch (error) {
        throw new Error(m(error instanceof Error && error.message === 'limit' ? 'pageLimit' : 'dropError'));
      }
      if (!files.length || files.some(file => !supported.test(nameOf(file)))) throw new Error(m('fileType'));
      if (files.length > remaining) throw new Error(m('pageLimit'));
      if (files.some(f => typeof f !== 'string' && (!f.size || f.size > caps.max_upload_bytes))) throw new Error(m('fileLimit'));
      files.sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true }));
      const report = (n: number) => setProgress(m('importing', { n, total: files.length }));
      report(0);
      try { await desk.worker.append(volume.project, files, report); onImported(); }
      finally { setProgress(''); }
    });
  }
  const pick = () => { if (!blocked) setPicking(true); };
  const drop = {
    onDragEnter(e: DragEvent) {
      e.preventDefault();
      if (e.dataTransfer.types.includes('Files') && ++depth.current === 1 && !blocked) setDragging(true);
    },
    onDragOver(e: DragEvent) {
      e.preventDefault();
      e.dataTransfer.dropEffect = blocked || picking ? 'none' : 'copy';
    },
    onDragLeave() {
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setDragging(false);
    },
    onDrop(e: DragEvent) {
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      if (!picking && e.dataTransfer.types.includes('Files')) receive(e.dataTransfer);
    },
  };
  const picker = picking && !blocked && <PathPicker api={api} mode="file" title={m('import')}
    onSelect={path => receive([path])} onSelectMany={receive} onClose={() => setPicking(false)} />;
  return { pick, picker, progress, drop, dragging: dragging && !blocked };
}

export function ImportArea({ name, disabled, pick, progress }: {
  name: string; disabled: boolean; pick(): void; progress: string;
}) {
  return <section className="mg-empty mg-import panel">
    <span className="mg-album" aria-hidden="true">
      {progress ? <LoaderCircle size={32} className="spin" /> : <Images size={32} strokeWidth={1.55} />}
    </span>
    <h2>{name}</h2>
    {progress ? <p role="status">{progress}</p> : <>
      <p>{m('importHint')}</p>
      <button type="button" className="primary-button mg-pick" disabled={disabled} onClick={pick}>
        <ImagePlus size={18} />{m('import')}
      </button>
    </>}
  </section>;
}
