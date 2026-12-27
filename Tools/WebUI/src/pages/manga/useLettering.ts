import { useEffect, useRef, useState } from 'react';
import { problem, type Item, type Layers, type LetteringOptions, type Page, type Project } from './api';
import type { Desk } from './useManga';

interface Rendered {
  stamp: string; geometry: string; style: string; lines: Map<string, string>; layers: Layers;
}

// A cached patch only belongs to the same source, regions and keep-original choices.
export function useLettering(enabled: boolean, worker: Desk['worker'], project: Project | undefined,
  page: Page | undefined, items: Item[], autoRepair?: boolean, lettering?: LetteringOptions, savedQuoteStyle?: boolean) {
  const [render, setRender] = useState<Rendered>();
  const [failure, setFailure] = useState<{ stamp: string; text: string }>();
  const cache = useRef<Rendered | undefined>(undefined);
  const active = enabled && page && project && items.length > 0;
  const geometry = active ? JSON.stringify([page.id, page.revision, autoRepair, items.map(it =>
    [it.item_id, it.approx_bbox, it.keep_original, it.is_mark, it.mark_translated, !!it.target_text.trim(),
      autoRepair && it.locked, autoRepair && !!it.layout])]) : '';
  // The host applies the profile's quote style to ink only. The cleaned background remains reusable.
  const style = JSON.stringify([lettering, savedQuoteStyle, project?.source_language, project?.target_language]);
  const stamp = active ? JSON.stringify([geometry, items, style]) : '';
  const valid = items.every(({ source_text, approx_bbox: [x,y,r,b] }) => source_text.trim() && x < r && y < b);
  useEffect(() => {
    if (!stamp || !valid || !page || !project) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      const prior = cache.current?.geometry === geometry ? cache.current.layers : undefined;
      try {
        const layers = await worker.preview(project, page, items, prior?.paper_key, ctrl.signal, autoRepair, lettering);
        if (ctrl.signal.aborted) return;
        if (prior?.paper_key === layers.paper_key) layers.patches = prior.patches;
        const lines = new Map(items.map(it => [it.item_id, JSON.stringify(it)]));
        cache.current = { stamp, geometry, style, layers, lines };
        setRender(cache.current);
        setFailure(undefined);
      } catch (e) {
        if (!ctrl.signal.aborted) setFailure({ stamp, text: problem(e) });
      }
    }, 75);
    return () => { window.clearTimeout(timer); ctrl.abort(); };
    // Snapshot polling replaces page objects. Their content and revision are part of the stamp.
  }, [stamp, worker, valid]);

  if (!active) return undefined;
  const fresh = render?.stamp === stamp;
  const paper = render?.geometry === geometry ? render.layers : undefined;
  const error = failure?.stamp === stamp ? failure.text : '';
  const unchanged = new Set(items.filter(it => render?.lines.get(it.item_id) === JSON.stringify(it)).map(it => it.item_id));
  return {
    pending: valid && !fresh && !error, error,
    patches: paper?.patches ?? [],
    letters: paper?.letters.filter(it => fresh || (render?.style === style && unchanged.has(it.id))) ?? [],
  };
}

export type LiveLayers = ReturnType<typeof useLettering>;
