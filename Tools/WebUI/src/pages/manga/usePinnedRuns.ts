import { useEffect, useState } from 'react';
import type { ApiClient } from '../../api/client';
import type { TraditionalRun } from './api';
import type { Submission } from './DeskDialogs';
import type { RunPreferences } from './MangaSettings';
import { runtimePath, type Runtime } from './MangaSetup';
import { translationPath, type Options } from './TranslationSetup';
import type { Desk } from './useManga';

export type Launch = { budget: number; local?: TraditionalRun };
export type Submitted = (id: string, pin?: Launch) => void;

function scopeKey({ page, reviewed, action, volume }: Submission) {
  if (page) return reviewed ? 'reviewed' : action;
  return 'volume:' + volume.pages.filter(p => !p.active_page_final && p.text_presence !== 'none_confirmed')
    .map(p => p.id + (p.language_stale || !p.script ? ':translate' : ':render')).join(',');
}

function routeKey(runtime?: Runtime) {
  const { vision, edit } = runtime?.routing ?? {};
  return JSON.stringify([runtime?.running, runtime?.external, vision?.url, vision?.model, edit?.url, edit?.model]);
}

// Only keep the approved run parameters in memory. The current draft and snapshot always come from the click.
export function usePinnedRuns(api: ApiClient, desk: Desk, runtime: Runtime | undefined, options: RunPreferences,
  traditional: boolean, enabled: boolean) {
  const [pins, setPins] = useState(new Map<string, Launch>());
  const project = desk.volume?.project;
  const routes = routeKey(runtime);
  const { ocr, direction, maxCalls } = options.preferences;
  const context = JSON.stringify([project?.id, project?.source_language, project?.target_language,
    enabled, traditional, routes, options.volumeIndex, ocr, direction, maxCalls, options.preferences.preset, options.preferences.device,
    options.preferences.hayaiPrecision, desk.caps?.stages['hayai-fp32']?.status, runtime?.build,
    options.preferences.charspotMode, runtime?.charspot_mode, desk.caps?.stages.charspot?.status,
    runtime?.preset, desk.caps?.ocr_recheck,
    options.preferences.workflow, options.preferences.autoRepair, desk.caps?.unattended,
    options.preferences.lettering, desk.caps?.lettering_options, desk.caps?.font_presets, desk.volume?.language?.language]);
  useEffect(() => { setPins(new Map()); }, [context]);
  function clear() { setPins(new Map()); }
  function remember(request: Submission, launch: Launch) {
    if (!enabled || launch.local?.recheck || launch.local?.queue?.length || launch.local?.vision?.vision_api_key || launch.local?.vision?.vision === '@input') return;
    const { budget, local } = launch;
    const entry = { budget, local: local && { ...local, reviewed: undefined } };
    setPins(previous => new Map(previous).set(scopeKey(request), entry));
  }
  function start(request: Submission, reopen: () => void, done: (id: string) => void) {
    const entry = enabled && pins.get(scopeKey(request));
    if (!entry || traditional !== !!entry.local) return false;
    void desk.perform(async () => {
      const { local, budget } = entry;
      try {
        if (local?.translate) {
          const current = await api.request<Options>(translationPath);
          if (!current.text_model || current.revision !== local.revision) {
            clear(); reopen(); return;
          }
        } else if (!local) {
          const current = await api.request<Runtime>(runtimePath);
          if (routeKey(current) !== routes || current.stopping) {
            clear(); reopen(); return;
          }
        }
        const job = await desk.worker.run(request.volume, request.action, budget, options.volumeIndex,
          request.page?.id, local && { ...local, reviewed: request.reviewed });
        done(job.id);
      } catch (error) {
        clear(); reopen(); throw error;
      }
    });
    return true;
  }
  return { remember, start, clear, pinned: pins.size > 0 };
}
