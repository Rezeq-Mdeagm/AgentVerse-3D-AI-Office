import * as THREE from 'three';

type Patch = (shader: THREE.WebGLProgramParametersWithUniforms) => void;

/** Reads roughness, metalness, glow and tint from the vertices instead of from the material. */
function surface(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 aSurface;\nvarying vec3 vSurface;')
    .replace('#include <color_vertex>', `vSurface = aSurface.xyz;
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR )
  vColor = vec4( 1.0 );
#endif
#ifdef USE_COLOR
  vColor.rgb *= color;
#endif
#ifdef USE_INSTANCING_COLOR
  vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, aSurface.w );
#endif`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSurface;')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * vSurface.z * 1.6;');
}

function patched(m: THREE.MeshStandardMaterial, key: string, ...patches: Patch[]): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (s) => {
    for (const p of patches) p(s);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** For everything built with the modelling kit. */
export const surfaceMaterial = patched(new THREE.MeshStandardMaterial({ vertexColors: true }), 'surface', surface);
/** The same for things on walls: from behind, through a lowered wall, they are left out. */
export const wallPropMaterial = patched(new THREE.MeshStandardMaterial({ vertexColors: true }), 'surface-wall', surface, (shader) => {
  shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec2 propFront = normalize( ( instanceMatrix * vec4( 0.0, 0.0, 1.0, 0.0 ) ).xz );
  if ( cameraPosition.y < 6.0 && dot( cameraPosition.xz - instanceMatrix[ 3 ].xz, propFront ) < 0.0 ) transformed *= 0.0;
#endif`);
});
/** How much snow lies on things outside, from 0 to 1. */
export const snowfall = { value: 0 };
/** The same for the park and the city. When it snows, whatever looks up turns white. */
export const outsideMaterial = patched(new THREE.MeshStandardMaterial({ vertexColors: true }), 'surface-outside', surface, (shader) => {
  shader.uniforms.uSnow = snowfall;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vUp = normalize( mat3( instanceMatrix ) * normal ).y;
#else
  vUp = normal.y;
#endif`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vUp;\nuniform float uSnow;')
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.9, 0.93, 0.98 ), uSnow * smoothstep( 0.15, 0.75, vUp ) );')
    // Seen from a flat angle, the side of a tower would mirror the lights as a bright white line.
    .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 0.25 ) );\nreflectedLight.indirectSpecular = min( reflectedLight.indirectSpecular, vec3( 0.25 ) );');
});
/** The same for people, a little softer. */
export const personMaterial = patched(new THREE.MeshStandardMaterial({ vertexColors: true }), 'surface', surface);

/* ---------- walls that get out of the way ---------- */

/** Walls between the camera and the player sink, so you always see yourself. */
export const CUT_LOW = 0.32;
const cutaway = (low: number) => (shader: THREE.WebGLProgramParametersWithUniforms): void => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aCut;\nvarying float vTop;')
    .replace(
      '#include <project_vertex>',
      `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
  float limitY = ${low.toFixed(3)};
  float fullY = mvPosition.y;
  mvPosition.y = min( fullY, mix( fullY, limitY, aCut ) );
  // The edge that is left when a wall sinks is dark. Skirting boards keep their colour.
  vTop = step( 0.5, normal.y ) * step( 0.25, fullY );
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
#ifdef USE_INSTANCING
  // Pieces that begin above the cut are gone. Flattened, they would flicker on top of the wall below.
  if ( aCut > 0.97 && instanceMatrix[ 3 ].y - 0.5 * instanceMatrix[ 1 ].y > limitY ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
#endif`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vTop;')
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.105, 0.135, 0.21 ), vTop * 0.92 );');
};
export const wallMaterial = patched(new THREE.MeshStandardMaterial({ roughness: 0.92 }), 'wall', cutaway(CUT_LOW));
export const glassMaterial = patched(new THREE.MeshStandardMaterial({ color: '#cfe6f2', roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false }), 'glass', cutaway(CUT_LOW));
export const frameMaterial = patched(new THREE.MeshStandardMaterial({ color: '#2a3346', roughness: 0.45, metalness: 0.4 }), 'frame', cutaway(CUT_LOW + 0.008));
