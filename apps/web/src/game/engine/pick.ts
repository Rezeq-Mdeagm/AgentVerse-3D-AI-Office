import * as THREE from 'three';
import type { Actor } from './actors.ts';
import { game } from './state.ts';

const ray = new THREE.Raycaster(), at = new THREE.Vector2(), feet = new THREE.Vector3(), top = new THREE.Vector3();

/** Looks from your eyes through a point of the page. The office fills the whole window. */
export function lookThrough(x: number, y: number): THREE.Raycaster | null {
  if (!game.camera) return null;
  ray.setFromCamera(at.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), game.camera);
  return ray;
}

/** Who is at a point of the page. From far away it is enough to come close. */
export function personAt(x: number, y: number): Actor | null {
  const r = lookThrough(x, y)?.ray;
  if (!r) return null;
  let best: Actor | null = null, near = Infinity;
  for (const a of game.actors.values()) {
    if (!a.body.mesh.visible) continue;
    feet.set(a.pos.x, a.pos.y + 0.15, a.pos.z);
    top.set(a.pos.x, a.headY + 0.12, a.pos.z);
    const d = r.origin.distanceTo(top);
    if (d >= near || r.distanceSqToSegment(feet, top) > Math.max(0.34, d * 0.02) ** 2) continue;
    near = d;
    best = a;
  }
  return best;
}
