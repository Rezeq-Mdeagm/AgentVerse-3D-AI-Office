import { Suspense, lazy } from 'react';
import { Gate } from './ui/gate.tsx';

const Office3D = lazy(() => import('./game/Office3D.tsx'));

export function App() {
  return (
    <Gate>
      <Suspense fallback={<div className="grid h-full place-items-center text-ink2">Turning on the lights…</div>}>
        <Office3D />
      </Suspense>
    </Gate>
  );
}
