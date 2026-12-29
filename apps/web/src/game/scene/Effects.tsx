import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import type { QualitySettings } from './quality.ts';

interface AoPass {
  autoDetectTransparency: boolean;
  configuration: { transparencyAware: boolean };
}
function plainGlass(p: AoPass | null): void {
  if (!p) return;
  p.autoDetectTransparency = false;
  p.configuration.transparencyAware = false;
}

export function Effects({ quality }: { quality: QualitySettings }) {
  if (!quality.ao && !quality.bloom) return null;
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      {/* It would draw every pane of glass twice more, for a difference nobody sees. */}
      <N8AO ref={plainGlass} aoRadius={0.55} distanceFalloff={0.7} intensity={2.1} quality={quality.detail > 1 ? 'high' : 'performance'} halfRes={quality.detail <= 1} color="#1b2440" />
      <Bloom mipmapBlur intensity={0.35} luminanceThreshold={0.92} luminanceSmoothing={0.2} />
      <Vignette eskil={false} offset={0.22} darkness={0.32} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <SMAA />
    </EffectComposer>
  );
}
