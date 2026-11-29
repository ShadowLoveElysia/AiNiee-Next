import { useEffect, useState } from 'react';
import { FolderOpen, Search, Upload } from 'lucide-react';
import { ApiClient } from '../api/client';
import { t } from '../i18n';
import { GlossaryDialog } from './GlossaryDialog';
import { PathPicker } from './PathPicker';
import { ProviderLogo } from './ProviderLogo';
import { Feedback } from './Feedback';

interface Logo { id: string; name: string; url: string }
export function ProviderLogoPicker({ api, icons, busy, error, active, upload, fromPath, onSelect, onClose }: {
  api: ApiClient; icons: Logo[]; busy: boolean; error: string; active: boolean;
  upload: (file: File) => Promise<Logo | undefined>; fromPath: (path: string) => Promise<Logo | undefined>;
  onSelect: (icon: Logo) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [picker, setPicker] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState('');
  useEffect(() => { if (!active) { setPicker(false); setDragging(false); } }, [active]);
  const accept = async (files: FileList) => {
    setDragging(false); setLocalError('');
    if (busy || files.length === 0) return;
    if (files.length !== 1) { setLocalError(t('gui.providers.singleImage')); return; }
    if (files[0].size > 2_000_000) { setLocalError(t('gui.providers.logoTooLarge')); return; }
    const icon = await upload(files[0]);
    if (icon) onSelect(icon);
  };
  return <GlossaryDialog title={t('gui.providers.chooseLogo')} onClose={onClose} busy={busy} active={active} wide>
    <button type="button" className={`provider-logo-drop${dragging ? ' is-dragging' : ''}`} disabled={busy} onClick={() => setPicker(true)}
      onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={(event) => { event.preventDefault(); void accept(event.dataTransfer.files); }}>
      <Upload size={23} /><strong>{t('gui.providers.dropLogo')}</strong><span>{t('gui.providers.logoFormats')}</span>
      <span className="provider-logo-browse"><FolderOpen size={15} />{t('gui.providers.chooseFile')}</span>
    </button>
    {picker && active && <PathPicker api={api} mode="file" title={t('gui.providers.chooseLogoFile')} onClose={() => setPicker(false)}
      onSelect={async (path) => { setPicker(false); setLocalError(''); const icon = await fromPath(path); if (icon) onSelect(icon); }} />}
    {(localError || error) && <Feedback message={localError || error} />}
    <div className="provider-logo-library-heading"><h3>{t('gui.providers.logoLibrary')}</h3>
      <label className="settings-search"><Search size={15} /><input aria-label={t('gui.providers.searchLogo')} placeholder={t('gui.providers.searchLogo')} value={query} onChange={(event) => setQuery(event.target.value)} /></label></div>
    <div className="provider-logo-library">{icons.filter((icon) => `${icon.name} ${icon.id}`.toLowerCase().includes(query.toLowerCase())).map((icon) => <button type="button" key={icon.id} disabled={busy} onClick={() => onSelect(icon)} title={icon.name}>
      <ProviderLogo id={icon.id} url={icon.url} name={icon.name} /><span>{icon.name}</span></button>)}</div>
  </GlossaryDialog>;
}
