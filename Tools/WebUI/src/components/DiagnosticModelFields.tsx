import { useState } from 'react';
import { ApiClient } from '../api/client';
import { t } from '../i18n';
import { GroupedSelect } from './GroupedSelect';
import { ProviderModelPicker } from './ProviderModelPicker';
import { useDiagnosticModels } from '../diagnostics/models';

export function DiagnosticModelFields({ api, active, disabled, platform, model, onChange, id }: {
  api: ApiClient; active: boolean; disabled: boolean; platform: string; model: string;
  onChange: (value: { platform: string; model: string }) => void; id: string;
}) {
  const { platforms, error } = useDiagnosticModels(api, active);
  const [custom, setCustom] = useState<string[]>([]);
  const selected = platforms.find((item) => item.id === platform);
  return <div className="diagnostic-model-fields">
    <div className="field"><label>{t('gui.diagnostics.provider')}</label>
      <GroupedSelect id={id + '-platform'} label={t('gui.diagnostics.provider')} active={active} disabled={disabled} value={platform}
        onSelect={(value) => onChange({ platform: value, model: '' })} groups={[
          { label: t('gui.diagnostics.provider'), options: [
            { value: '', label: t('gui.diagnostics.followProvider') }, ...platforms.map((item) => ({ value: item.id, label: item.name })),
          ] },
        ]} />
    </div>
    <div className="field"><label>{t('gui.diagnostics.model')}</label>
      <ProviderModelPicker value={model} available={selected?.models || []} custom={custom} active={active} disabled={disabled}
        onChange={(value) => onChange({ platform, model: value })} onAdd={(value) => { setCustom((current) => [...current, value]); onChange({ platform, model: value }); }} />
      {model && <button className="text-button" type="button" disabled={disabled} onClick={() => onChange({ platform, model: '' })}>{t('gui.diagnostics.followModel')}</button>}
      {!model && <span className="field-hint">{t('gui.diagnostics.followModel')}</span>}
    </div>
    {error && <p className="field-error" role="status">{error}</p>}
  </div>;
}

