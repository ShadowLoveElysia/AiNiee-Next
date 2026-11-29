import { useEffect, useRef, useState } from 'react';
import { ApiClient, errorMessage } from './client';
import type { Rules } from './glossaryContracts';
import type { GlossaryTimeline } from './glossaryTimeline';

export function useGlossaryTimeline(api: ApiClient, rulesProfile: string, rules: Rules, active: boolean) {
  const [timeline, setTimeline] = useState<GlossaryTimeline>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  // Switches affect presentation, not dated content; toggling them must not reset the view.
  const contentRules = Object.fromEntries(Object.entries(rules).filter(([key]) => !key.endsWith('_switch')));
  const requestKey = JSON.stringify({ rules_profile: rulesProfile, rules: contentRules });
  const currentKey = useRef(requestKey);
  currentKey.current = requestKey;
  const [loadedKey, setLoadedKey] = useState('');

  useEffect(() => {
    const sequence = ++generation.current;
    if (!active || !rulesProfile || rulesProfile === 'None') {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true); setError('');
    void api.request<{ data: GlossaryTimeline }>('/review/rules/timeline', {
      method: 'POST', body: JSON.parse(requestKey) as { rules_profile: string; rules: Rules }, signal: controller.signal,
    }).then(({ data }) => {
      if (controller.signal.aborted || sequence !== generation.current || currentKey.current !== requestKey) return;
      setTimeline(data); setLoadedKey(requestKey);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted && sequence === generation.current && currentKey.current === requestKey) setError(errorMessage(failure));
    }).finally(() => {
      if (!controller.signal.aborted && sequence === generation.current) setLoading(false);
    });
    return () => controller.abort();
  }, [active, api, requestKey, retry, rulesProfile]);

  return {
    timeline: loadedKey === requestKey ? timeline : undefined,
    retainedTimeline: timeline?.rules_profile === rulesProfile ? timeline : undefined,
    stale: loadedKey !== requestKey, loading, error, retry: () => setRetry((value) => value + 1),
  };
}
