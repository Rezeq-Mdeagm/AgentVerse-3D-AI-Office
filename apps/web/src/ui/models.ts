import { useEffect, useState } from 'react';
import { COMMON_EFFORTS, type ModelOption, type ProviderInfo } from '@agentverse/shared';
import { api } from '../net/api.ts';
import { useOffice } from '../state/office.ts';

const models = new Map<string, ModelOption[]>();
/** The models of a tool. Asked for once, and again when the tool has been set up. */
export function useModels(provider: string): ModelOption[] | null {
  const state = useOffice((s) => s.providers[provider]?.state);
  const [all, setAll] = useState<ModelOption[] | null>(models.get(provider) ?? null);
  useEffect(() => {
    setAll(models.get(provider) ?? null);
    if (state !== 'ready') return;
    let on = true;
    // Without the list everything still works, with the default model. So a failure here is no news.
    api.models(provider).then((m) => (models.set(provider, m), on && setAll(m)), () => undefined);
    return () => void (on = false);
  }, [provider, state]);
  return all;
}
/** The effort levels that fit a model. None at all when the model does not have them. */
export function effortsFor(p: ProviderInfo | undefined, all: ModelOption[] | null, model: string | null): string[] {
  if (!p?.capabilities.effort) return [];
  const m = all?.find((x) => x.id === (model ?? p.defaultModel ?? 'default')) ?? (model ? undefined : all?.[0]);
  return m ? (m.efforts ?? []) : COMMON_EFFORTS;
}
