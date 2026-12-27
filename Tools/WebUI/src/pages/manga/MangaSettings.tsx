import type { ReactNode } from 'react';
import type { ApiClient } from '../../api/client';
import { defaultManga, type MangaPreferences } from '../../appearance/preferences';
import { t } from '../../i18n';
import { availableFonts, hayaiLabel, letteringFor, m, punctuationModes, type Capabilities, type TextDirection } from './api';
import { ModelPicker } from './ModelPicker';

export interface RunPreferences {
  preferences: MangaPreferences;
  savePreferences(value: MangaPreferences): void;
  volumeIndex: number;
  setVolumeIndex(value: number): void;
}

interface Fields {
  value: MangaPreferences;
  change(value: MangaPreferences): void;
  disabled?: boolean;
}

export function PinField({ value, change }: { value: boolean; change(value: boolean): void }) {
  return <div className="mg-pin">
    <label className="mg-consent"><input type="checkbox" checked={value}
      onChange={e => change(e.target.checked)} />{m('pin')}</label>
    {value && <p className="mg-note">{m('pinHint')}</p>}
  </div>;
}

export function OCRField({ value, change, disabled, hayai, caps, remote = true }: Fields & { hayai?: boolean; caps?: Capabilities; remote?: boolean }) {
  return <label>{m('traditional.ocr')}
    <select disabled={disabled} value={value.ocr} onChange={e => change({ ...value, ocr: e.target.value as MangaPreferences['ocr'] })}>
      <option value="auto">{t('gui.common.automatic')} · {hayai === undefined ? 'Hayai / RapidOCR' : hayai ? hayaiLabel(caps) : 'RapidOCR'}</option>
      <option value="rapidocr">{m('traditional.rapidocr')}</option>
      <option value="hayai" disabled={hayai === false}>{hayai ? hayaiLabel(caps) : m('traditional.hayai')}{hayai === false && ' · ' + m('runtime.missing')}</option>
      {(['cloud_ocr', 'vision'] as const).map(id => (remote || value.ocr === id) &&
        <option key={id} disabled={!remote} value={id}>{m('traditional.' + id)}</option>)}
    </select>
  </label>;
}

export function DirectionField({ value, change, disabled }: Fields) {
  return <label>{m('traditional.direction')}
    <select disabled={disabled} value={value.direction} onChange={e => change({ ...value, direction: e.target.value as TextDirection })}>
      {['auto', 'horizontal', 'vertical'].map(id => <option key={id} value={id}>{m('traditional.' + id)}</option>)}
    </select>
  </label>;
}

export function LetteringFields({ value, change, disabled, caps }: Fields & { caps?: Capabilities }) {
  const lettering = value.lettering ?? defaultManga.lettering;
  const fonts = availableFonts(caps);
  const selected = letteringFor(caps, lettering)?.font ?? lettering.font;
  return <>
    <label>{m('lettering.font')}
      <select value={selected} disabled={disabled} onChange={e => {
        const font = fonts.find(id => id === e.target.value);
        if (font) change({ ...value, lettering: { ...lettering, font } });
      }}>
        {fonts.map(id => <option key={id} value={id}>{m('lettering.' + id)}</option>)}
      </select>
      {selected !== lettering.font && <small>{m('lettering.' + lettering.font)} → {m('lettering.' + selected)}</small>}
    </label>
    <label>{m('lettering.punctuation')}
      <select value={lettering.punctuation} disabled={disabled} onChange={e => {
        const punctuation = punctuationModes.find(id => id === e.target.value);
        if (punctuation) change({ ...value, lettering: { ...lettering, punctuation } });
      }}>
        {punctuationModes.map(id => <option key={id} value={id}>{m('lettering.' + id)}</option>)}
      </select>
    </label>
  </>;
}

function LimitField({ value, change, disabled, suggested }: Fields & { suggested?: number }) {
  return <label>{m('maxCalls')}
    <input type="number" min="1" max="100000" step="1" disabled={disabled} value={value.maxCalls || ''}
      placeholder={[t('gui.common.automatic'), suggested].filter(Boolean).join(' · ')}
      onChange={e => {
        const n = Number(e.target.value);
        if (Number.isInteger(n) && n >= 0 && n <= 100000) change({ ...value, maxCalls: n });
      }} />
  </label>;
}

export function RunLimits({ options, suggested }: { options: RunPreferences; suggested: number }) {
  return <details><summary>{m('advanced')} · {m('volume')} {options.volumeIndex} · {options.preferences.maxCalls || suggested}</summary>
    <div className="mg-pair">
      <label>{m('volume')}<input required type="number" min="1" max="1000000" value={options.volumeIndex || ''}
        onChange={e => options.setVolumeIndex(Number(e.target.value))} /></label>
      <LimitField value={options.preferences} change={options.savePreferences} suggested={suggested} />
    </div>
    <p className="mg-note">{m('budgetHint')}</p>
  </details>;
}

export function MangaSettings({ api, active, value = defaultManga, change, disabled, searching, quoteSetting }: Omit<Fields, 'value'> & {
  api: ApiClient; active: boolean; value?: MangaPreferences; searching?: boolean; quoteSetting?: ReactNode;
}) {
  const fields = { value, change, disabled };
  return <section className="panel settings-panel mg-preferences" aria-label={m('title')}>
    <h2>{m('title')}</h2>
    <p className="muted">{m('defaultsHint')}</p>
    <div className="setting-row"><OCRField {...fields} hayai={value.preset === 'light' ? false : undefined} /></div>
    <div className="setting-row"><DirectionField {...fields} /></div>
    <div className="setting-row"><LetteringFields {...fields} /></div>
    <p className="muted">{m('lettering.hint')}</p>
    {quoteSetting}
    <div className="setting-row"><LimitField {...fields} /></div>
    <details className="advanced-settings mg-advanced" open={searching || undefined}>
      <summary>{m('advanced')}</summary>
      <div className="schema-field schema-field-toggle">
        <div className="schema-field-label"><label htmlFor="manga-auto-repair">{m('automation.repair')}</label>
          <p id="manga-repair-hint">{m('automation.repairHint')}</p>
        </div>
        <div className="schema-field-control">
          <input id="manga-auto-repair" aria-describedby="manga-repair-hint" type="checkbox" role="switch"
            checked={value.autoRepair !== false} disabled={disabled}
            onChange={event => change({ ...value, autoRepair: event.target.checked })} />
        </div>
      </div>
    </details>
    {!disabled && <div className="setting-row"><ModelPicker api={api} active={active} value={value} change={change} expanded /></div>}
  </section>;
}
