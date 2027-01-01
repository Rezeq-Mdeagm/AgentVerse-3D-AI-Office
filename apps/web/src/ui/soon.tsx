import { useEffect, useState, type ComponentType, type ReactNode } from 'react';

/**
 * A part of the page that is loaded when it is first needed. React's own `lazy` shows it in the
 * next quiet moment. On a slow computer a busy 3D office has none, and the first dialog of a
 * visit could stay away for good. This one comes with the next picture.
 */
export function soon<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P & { meanwhile?: ReactNode }> & { ready: () => Promise<void> } {
  let found: ComponentType<P> | null = null;
  const ready = () => load().then((m) => void (found = m.default));
  function Soon({ meanwhile = null, ...p }: P & { meanwhile?: ReactNode }) {
    const [Part, set] = useState<ComponentType<P> | null>(() => found);
    useEffect(() => {
      if (Part) return;
      let on = true;
      void ready().then(() => on && set(() => found));
      return () => void (on = false);
    }, [Part]);
    return Part ? <Part {...(p as unknown as P)} /> : meanwhile;
  }
  return Object.assign(Soon, { ready });
}
