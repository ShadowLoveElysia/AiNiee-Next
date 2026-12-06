import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Monitor, ShieldCheck } from 'lucide-react';
import { GlossaryDialog } from './GlossaryDialog';
import { GroupedSelect } from './GroupedSelect';
import { Feedback } from './Feedback';
import { LivePreference, type LiveControlProps } from './LiveControls';
import type { LiveOverlayStyle } from '../api/liveContracts';
import { t } from '../i18n';

export const appearanceKeys = ['opacity', 'font_size', 'font_family', 'font_bold', 'translation_color', 'source_color', 'background_color', 'stroke_width', 'stroke_color', 'show_source', 'width', 'height'] as const;

export function liveAppearance(draft: Record<string, unknown>): LiveOverlayStyle {
  return Object.fromEntries(appearanceKeys.filter((key) => draft[key] !== undefined).map((key) => [key, draft[key]])) as LiveOverlayStyle;
}

export function LiveAppearance({ store, draft, setDraft, onValidityChange, active, invalid = false }: Omit<LiveControlProps, 'prepare'> & { active: boolean; invalid?: boolean }) {
  const [grant, setGrant] = useState(false);
  const fontId = useId();
  useEffect(() => { if (!active) setGrant(false); }, [active]);
  const capabilities = store.desktop.data;
  const overlay = store.overlay.data;
  const fonts = store.fonts.data?.fonts || [];
  const fontFamily = String(draft.font_family || '');
  const disabled = store.readOnly || !!store.pending;
  const nativeDisabled = disabled || !capabilities?.supported || !capabilities.local_request || (store.session?.mode === 'video' && store.session.running);
  const field = (name: string, key: string) => <LivePreference key={name} {...{ store, draft, setDraft, name, onValidityChange }} label={t(key)} disabled={disabled} />;
  const open = async () => {
    await store.updateOverlay({ visible: true, style: liveAppearance(draft), locked: false, topmost: draft.topmost === true });
    setGrant(false);
  };
  return <section className="panel live-appearance" aria-label={t('gui.live.appearance')}>
    <h2>{t('gui.live.appearance')}</h2>
    <div className="live-overlay-permission"><Monitor size={20} /><div><strong>{t('media_window')}</strong><p className="muted live-hint">{t('gui.live.overlayPermissionHint')}</p></div></div>
    {store.desktop.error && <Feedback message={store.desktop.error} retry={store.desktop.retry} />}
    {store.overlay.error && <Feedback message={store.overlay.error} retry={store.overlay.retry} />}
    {capabilities && (!capabilities.supported || !capabilities.local_request) && <p className="muted live-hint">{t('gui.live.overlayUnavailable')}</p>}
    {overlay?.error && <Feedback message={overlay.error} />}
    {store.pending === 'overlay' && <p role="status" className="muted live-hint">{t('gui.live.overlayOpening')}</p>}
    <div className="live-actions">
      <button type="button" className="secondary-button" disabled={nativeDisabled || invalid} onClick={() => overlay?.running ? void store.updateOverlay({ visible: true }) : setGrant(true)}><ShieldCheck size={15} />{t('media_show_window')}</button>
      <button type="button" className="secondary-button" disabled={nativeDisabled || !overlay?.running} onClick={() => void store.updateOverlay({ visible: false, locked: false })}>{t('media_hide_window')}</button>
      <button type="button" className="text-button" disabled={disabled || !overlay?.running} onClick={() => void store.closeOverlay()}>{t('gui.live.overlayRevoke')}</button>
    </div>
    <div className="live-control-grid">
      {field('show_source', 'media_bilingual')}{field('font_bold', 'media_bold')}
      {field('opacity', 'media_opacity')}{field('font_size', 'media_font_size')}
      {field('width', 'media_width')}{field('height', 'media_height')}
      <div className="schema-field" data-setting-key="font_family">
        <div className="schema-field-label"><label htmlFor={fontId}>{t('media_font_family')}</label></div>
        <div className="schema-field-control" aria-busy={store.fonts.loading}>
          <GroupedSelect id={fontId} label={t('media_font_family')} value={fontFamily} active={active}
            className="live-font-picker" disabled={disabled || !fonts.length}
            onSelect={(font) => setDraft((current) => ({ ...current, font_family: font }))}
            groups={[{ label: t('media_font_family'), options: [
              ...(!fonts.includes(fontFamily) ? [{ value: fontFamily, label: fontFamily || t('gui.controls.notSet') }] : []),
              ...fonts.map((font) => ({ value: font, label: font })),
            ] }]}
            triggerContent={<><span style={{ fontFamily: fontFamily ? JSON.stringify(fontFamily) : undefined }}>{fontFamily || t('gui.controls.notSet')}</span><ChevronDown size={16} aria-hidden="true" /></>}
            renderOption={(font, label) => <span className="live-font-option"><span className="live-font-name">{label}</span>
              <span className="live-font-sample" style={{ fontFamily: font ? JSON.stringify(font) : undefined }} aria-hidden="true">{t('media_font_family')} Aa 123</span></span>} />
          {store.fonts.loading && <p className="muted live-hint" role="status">{t('gui.common.loading')}</p>}
          {store.fonts.error && <Feedback message={store.fonts.error} retry={store.fonts.retry} />}
        </div>
      </div>{field('stroke_width', 'media_stroke_width')}
      {(['translation_color', 'source_color', 'background_color', 'stroke_color'] as const).map((name) => <label key={name} className="live-color">{t(`media_${name}`)}<input type="color" value={String(draft[name] || '#ffffff')} disabled={disabled}
        onChange={(event) => setDraft((current) => ({ ...current, [name]: event.target.value }))} /></label>)}
    </div>
    <div className="live-overlay-toggles">
      <label><input type="checkbox" checked={overlay?.running ? overlay.topmost : draft.topmost === true} disabled={disabled}
        onChange={(event) => { const value = event.target.checked; setDraft((current) => ({ ...current, topmost: value })); if (overlay?.running) void store.updateOverlay({ topmost: value }); }} />{t('media_topmost')}</label>
      <label><input type="checkbox" checked={overlay?.locked || false} disabled={nativeDisabled || !overlay?.running || !capabilities?.mouse_passthrough_supported}
        onChange={(event) => void store.updateOverlay({ locked: event.target.checked })} />{t('media_lock_position')}</label>
    </div><p className="muted live-hint">{t('media_lock_hint')}</p>
    <div className="live-actions"><button type="button" className="primary-button" disabled={nativeDisabled || !overlay?.running || invalid} onClick={() => void store.updateOverlay({ style: liveAppearance(draft) })}>{t('gui.live.overlayApply')}</button>
      <button type="button" className="text-button" disabled={nativeDisabled || !overlay?.running} onClick={() => void store.updateOverlay({ reset_position: true })}>{t('media_reset_position')}</button></div>
    {grant && <GlossaryDialog title={t('gui.live.overlayPermission')} active={active} busy={!!store.pending} onClose={() => setGrant(false)}>
      <p className="live-dialog-copy">{t('gui.live.overlayPermissionHint')}</p><footer className="form-footer"><button className="secondary-button" disabled={!!store.pending} onClick={() => setGrant(false)}>{t('gui.common.cancel')}</button><button className="primary-button" disabled={nativeDisabled} onClick={() => void open()}>{t('gui.live.authorize')}</button></footer>
    </GlossaryDialog>}
  </section>;
}

export function LiveOverlayFeedback({ store, draft, active, invalid = false }: Pick<LiveControlProps, 'store' | 'draft'> & { active: boolean; invalid?: boolean }) {
  const [failure, setFailure] = useState('');
  const lastFailure = useRef<unknown>(undefined);
  const overlay = store.overlay.data;
  useEffect(() => {
    if (!active) { setFailure(''); return; }
    if (store.pending === 'overlay' || store.pending === 'start') { lastFailure.current = undefined; return; }
    const error = store.overlayActionError || (overlay?.status === 'failed' ? overlay.error : '');
    const identity = store.overlayActionError || overlay;
    if (error && lastFailure.current !== identity) { lastFailure.current = identity; setFailure(error); }
    if (!error) lastFailure.current = undefined;
  }, [active, overlay, store.overlayActionError, store.pending]);
  if (!failure) return null;
  const disabled = store.readOnly || !!store.pending || invalid || !store.desktop.data?.supported || !store.desktop.data.local_request || (store.session?.mode === 'video' && store.session.running);
  return <GlossaryDialog title={t('gui.live.overlayFailedTitle')} active={active} onClose={() => setFailure('')}>
    <p className="live-dialog-copy">{t('gui.live.overlayFailedHint')}</p><Feedback message={failure} />
    <footer className="form-footer"><button type="button" className="secondary-button" onClick={() => setFailure('')}>{t('gui.common.cancel')}</button>
      <button type="button" className="primary-button" disabled={disabled} onClick={() => { setFailure(''); void store.updateOverlay({ visible: true, locked: false, topmost: draft.topmost === true, style: liveAppearance(draft) }); }}>{t('gui.common.retry')}</button></footer>
  </GlossaryDialog>;
}
