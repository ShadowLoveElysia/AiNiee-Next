import type { ReactNode } from 'react';
import { FileText, X } from 'lucide-react';
import type { DraftFile } from './FileImport';
import { getIntlLocale, t } from '../i18n';

export function ImportedFileCard({ file, disabled, onReplace, onRemove, children, dragging = false, hideActions = false }: {
  file: DraftFile; disabled: boolean; onReplace: () => void; onRemove: () => void; children?: ReactNode; dragging?: boolean; hideActions?: boolean;
}) {
  return <div className={`file-row ${dragging ? 'dragging' : ''}`}>
    <span className="file-icon"><FileText size={24} strokeWidth={1.5} /></span>
    <div className="file-info"><strong title={file.name}>{file.name}</strong><span title={file.path}>{file.size === undefined ? file.path
      : new Intl.NumberFormat(getIntlLocale(), { maximumFractionDigits: 1 }).format(file.size / 1024) + ' KB'}</span></div>
    {children}{!hideActions && <><button type="button" className="text-button" disabled={disabled} onClick={onReplace}>{t('gui.fileImport.replace')}</button>
    <button type="button" className="icon-button" disabled={disabled} title={t('gui.fileImport.remove')} aria-label={t('gui.fileImport.remove')} onClick={onRemove}><X size={17} /></button></>}
  </div>;
}
