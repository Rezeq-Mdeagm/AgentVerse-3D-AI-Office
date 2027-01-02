import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { seededRandom } from '@agentverse/shared';
import { game } from '../engine/state.ts';
import { updateWeather, weather } from '../engine/weather.ts';
import { ball, join } from '../kit/geo.ts';
import { surfaceMaterial } from '../kit/materials.ts';
import type { WorldPlan } from '../world/plan.ts';
import { lightAt, type Mood } from './Lights.tsx';

/* The sky: sun or moon, stars, drifting clouds, and what falls out of them. */

const dome = new THREE.SphereGeometry(420, 32, 20);
const skyMaterial = () => new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    uTop: { value: new THREE.Color() }, uLow: { value: new THREE.Color() }, uGrey: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
    uSun: { value: new THREE.Vector3() }, uBowAt: { value: new THREE.Vector3() },
    uDisc: { value: 0 }, uStars: { value: 0 }, uCloud: { value: 0 }, uBow: { value: 0 }, uTime: { value: 0 },
  },
  vertexShader: 'varying vec3 vDir;\nvoid main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
  fragmentShader: `
uniform vec3 uTop, uLow, uGrey, uGlow, uSun, uBowAt;
uniform float uDisc, uStars, uCloud, uBow, uTime;
varying vec3 vDir;
float hash( vec3 p ) { return fract( sin( dot( p, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ); }
void main() {
  vec3 d = normalize( vDir );
  float up = max( 0.0, d.y ), open = 1.0 - uCloud * 0.92;
  vec3 c = mix( mix( uLow, uTop, pow( up, 0.6 ) ), uGrey, uCloud * 0.75 );
  float s = max( 0.0, dot( d, uSun ) );
  c += uGlow * open * ( smoothstep( uDisc, uDisc + 0.0004, s ) * 1.6 + pow( s, 220.0 ) * 0.4 + pow( s, 14.0 ) * 0.16 );
  if ( uStars > 0.01 ) {
    vec3 cell = floor( d * 70.0 );
    float h = hash( cell ), far = length( fract( d * 70.0 ) - 0.5 );
    c += uStars * open * step( 0.978, h ) * smoothstep( 0.3, 0.02, far ) * ( 0.65 + 0.35 * sin( uTime * 1.7 + h * 900.0 ) ) * smoothstep( 0.03, 0.3, d.y );
  }
  if ( uBow > 0.01 ) {
    // From violet on the inside to red on the outside.
    float t = ( acos( clamp( dot( d, uBowAt ), -1.0, 1.0 ) ) - 0.62 ) / 0.085;
    vec3 hue = clamp( abs( fract( vec3( 0.78 * ( 1.0 - t ) ) + vec3( 0.0, 0.6667, 0.3333 ) ) * 6.0 - 3.0 ) - 1.0, 0.0, 1.0 );
    // Laid over the sky and not added to it: on bright blue, red and yellow would turn into white.
    c = mix( c, hue * 0.8 + 0.12, smoothstep( 0.0, 0.22, t ) * smoothstep( 1.0, 0.78, t ) * smoothstep( -0.02, 0.16, d.y ) * uBow * 0.5 );
  }
  gl_FragColor = vec4( c, 1.0 );
  #include <colorspace_fragment>
}`,
});

/** A cloud is made like the trees below it: out of a few balls. */
const puff = join(([[0, 0, 0, 1], [1.05, -0.1, 0.1, 0.78], [-1.05, -0.08, -0.1, 0.84], [0.42, 0.36, -0.12, 0.72], [-0.42, 0.32, 0.16, 0.66], [1.85, -0.2, 0, 0.46], [-1.9, -0.2, 0.05, 0.5]] as const).map(([x, y, z, r]) => ball(r, { color: '#ffffff', tint: 1, rough: 1, glow: 0.12, at: [x, y, z], scale: [1, 0.66, 1], detail: 12 })));
const CLOUDS = 30, WIDE = 230;
const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), size = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), col = new THREE.Color(), white = new THREE.Color('#ffffff'), dull = new THREE.Color();

export function Sky({ plan, mood, amount, level }: { plan: WorldPlan; mood: Mood; amount: number; level: number }) {
  const scene = useThree((s) => s.scene), f = plan.foot, cx = f.x + f.w / 2, cz = f.z + f.d / 2;
  const mat = useMemo(skyMaterial, []), ref = useRef<THREE.Mesh>(null), clouds = useRef<THREE.InstancedMesh>(null);
  useEffect(() => () => mat.dispose(), [mat]);
  const where = useMemo(() => {
    const r = seededRandom(7);
    // The first ones are there on a clear day too.
    return Array.from({ length: CLOUDS }, (_, i) => ({ x: r() * WIDE * 2, z: (i % 2 ? 1 : -1) * (34 + r() * 120), y: 44 + r() * 34, k: 7 + r() * 8, yaw: r() * 6, from: i / CLOUDS, speed: 0.5 + r() * 0.5 }));
  }, []);
  useEffect(() => {
    const u = mat.uniforms, night = mood.lamps > 0.9;
    u.uTop!.value.set(mood.skyTop);
    u.uLow!.value.set(mood.skyLow);
    u.uGrey!.value.set(mood.grey);
    u.uGlow!.value.set(night ? '#dfe7ff' : mood.sun);
    u.uSun!.value.set(...mood.sunAt).normalize();
    u.uBowAt!.value.set(-mood.sunAt[0], -4.5, -mood.sunAt[2]).normalize();
    u.uDisc!.value = night ? 0.9989 : 0.9984;
    u.uStars!.value = night ? 1 : 0;
  }, [mat, mood]);

  useFrame((_, raw) => {
    const dt = Math.min(raw, 0.1), cam = game.camera, c = clouds.current;
    updateWeather(dt, game.time);
    const u = mat.uniforms;
    u.uCloud!.value = weather.cloud;
    u.uBow!.value = weather.bow * (mood.lamps > 0.9 ? 0 : 1);
    u.uTime!.value = game.time;
    // The sky is equally far from everywhere.
    if (cam && ref.current) ref.current.position.set(cam.position.x, cam.position.y * 0.5 - 6, cam.position.z);
    if (scene.fog) scene.fog.color.set(mood.fog).lerp(dull.set(mood.grey), weather.cloud * 0.7);
    if (!c) return;
    col.copy(white).lerp(dull.set(mood.lamps > 0.9 ? '#4b5878' : '#8d99aa'), Math.max(mood.lamps > 0.9 ? 0.8 : 0, (weather.cloud - 0.2) * 0.85));
    where.forEach((w, i) => {
      const x = ((w.x + game.time * w.speed) % (WIDE * 2)) - WIDE, here = Math.min(1, Math.max(0, (weather.cloud - w.from + 0.22) * 6)), edge = Math.min(1, (WIDE - Math.abs(x)) / 40);
      c.setMatrixAt(i, m4.compose(v.set(cx + x, w.y, cz + w.z), q.setFromAxisAngle(UP, w.yaw), size.setScalar(Math.max(0.001, w.k * here * edge))));
      c.setColorAt(i, col);
    });
    c.instanceMatrix.needsUpdate = true;
    if (c.instanceColor) c.instanceColor.needsUpdate = true;
  });
  return (
    <>
      <mesh ref={ref} geometry={dome} material={mat} renderOrder={-10} frustumCulled={false} />
      <instancedMesh ref={clouds} args={[puff, surfaceMaterial, CLOUDS]} frustumCulled={false} />
      {/* Upstairs it falls past the windows, further down. */}
      <group position-y={level ? -4 : 0}>
        <Falling plan={plan} mood={mood} kind="rain" n={Math.round(2600 * amount)} />
        <Falling plan={plan} mood={mood} kind="snow" n={Math.round(2200 * amount)} />
      </group>
    </>
  );
}

const DROP = { rain: new THREE.BoxGeometry(0.012, 0.42, 0.012), snow: new THREE.IcosahedronGeometry(0.032, 0) };
const TALL = 13, OUT = 17;
/** Rain and snow around the building. It has no roof to look through, so nothing ever falls inside. */
function Falling({ plan, mood, kind, n }: { plan: WorldPlan; mood: Mood; kind: 'rain' | 'snow'; n: number }) {
  const f = plan.foot;
  const mesh = useMemo(() => {
    const r = seededRandom(kind === 'rain' ? 11 : 12), at = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      let x = 0, z = 0;
      // More of it close to the windows, where you see it.
      do {
        const far = 0.25 + r() ** 1.6 * OUT;
        [x, z] = [f.x - far + r() * (f.w + far * 2), f.z - far + r() * (f.d + far * 2)];
      } while (x > f.x - 0.25 && x < f.x + f.w + 0.25 && z > f.z - 0.25 && z < f.z + f.d + 0.25);
      at.set([x, r(), z], i * 3);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.index = DROP[kind].index;
    g.setAttribute('position', DROP[kind].attributes.position!);
    g.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 3));
    g.instanceCount = n;
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uAmount: { value: 0 }, uSpeed: { value: kind === 'rain' ? 11 : 1.1 }, uSway: { value: kind === 'rain' ? 0 : 0.35 }, uColor: { value: new THREE.Color() }, uAlpha: { value: kind === 'rain' ? 0.42 : 0.95 } },
      vertexShader: `
attribute vec3 aAt;
uniform float uTime, uAmount, uSpeed, uSway;
void main() {
  float own = fract( aAt.y * 57.0 ), y = ${TALL.toFixed(1)} * fract( aAt.y - uTime * uSpeed * ( 0.85 + 0.3 * own ) / ${TALL.toFixed(1)} );
  vec3 p = position * step( fract( aAt.y * 13.7 ), uAmount ) + vec3( aAt.x, y, aAt.z );
  p.xz += uSway * vec2( sin( uTime * 1.3 + aAt.y * 40.0 ), cos( uTime * 1.1 + aAt.y * 60.0 ) );
  gl_Position = projectionMatrix * modelViewMatrix * vec4( p, 1.0 );
}`,
      fragmentShader: 'uniform vec3 uColor;\nuniform float uAlpha;\nvoid main() {\n  gl_FragColor = vec4( uColor, uAlpha );\n  #include <colorspace_fragment>\n}',
    });
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    o.renderOrder = 1;
    return o;
  }, [f, n, kind]);
  useEffect(() => () => {
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }, [mesh]);
  useFrame(() => {
    const u = (mesh.material as THREE.ShaderMaterial).uniforms, k = weather[kind];
    mesh.visible = k > 0.02 && n > 0;
    if (!mesh.visible) return;
    u.uTime!.value = game.time;
    u.uAmount!.value = k;
    u.uColor!.value.set(kind === 'rain' ? '#dcebfa' : '#ffffff').multiplyScalar(lightAt(mood));
  });
  return <primitive object={mesh} />;
}
