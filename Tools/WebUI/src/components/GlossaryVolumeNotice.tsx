import { t } from '../i18n';

export function GlossaryVolumeNotice({ volume }: { volume: number }) {
  return <p className="glossary-volume-notice">
    <span>{t('gui.glossary.timeline.atVolume', { volume })}</span>{' '}
    <strong>{t('gui.glossary.timeline.unmarkedReason')}</strong>
  </p>;
}
