import { useEffect, useState } from 'react';
import { ApiClient, errorMessage } from '../api/client';
import { t } from '../i18n';
import { Feedback, QuietLoading } from './Feedback';

interface NamingPreview { single: string; merged: string }

export function EbookNamingPreview({ api, active, series, template }: {
  api: ApiClient; active: boolean; series: string; template: string;
}) {
  const [result, setResult] = useState<{ series: string; template: string; preview?: NamingPreview; error?: string }>();
  useEffect(() => {
    if (!active || !template.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api.request<NamingPreview>('/system/settings/ebook-preview', {
        method: 'POST', body: { series, template }, signal: controller.signal,
      }).then((preview) => {
        if (!controller.signal.aborted) setResult({ series, template, preview });
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setResult({ series, template, error: errorMessage(failure) });
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, api, series, template]);

  const current = result?.series === series && result.template === template ? result : undefined;
  return <section className="preview-result" aria-label={t('gui.management.ebook.title')}>
    <strong>{t('gui.management.ebook.title')}</strong>
    {!template.trim() ? <p className="field-error">{t('ebook_name_template_invalid')}</p>
      : current?.error ? <Feedback message={current.error} /> : current?.preview ? <>
        <p>{t('gui.management.ebook.single', { name: current.preview.single })}</p>
        <p>{t('gui.management.ebook.merged', { name: current.preview.merged })}</p>
      </> : <QuietLoading label={t('gui.settings.loading')} />}
  </section>;
}
