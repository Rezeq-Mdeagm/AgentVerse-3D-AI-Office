import { usePrefs, type ActionKey } from '../../state/prefs.ts';
import { isBusyUi, useUi } from '../../state/ui.ts';
import { useGame } from './state.ts';

/** Keyboard, mouse and touch, turned into what the player wants to do. */
class Input {
  private readonly down = new Set<string>();
  /** Movement from the touch stick, -1..1. */
  stick = { x: 0, y: 0 };
  touchRun = false;
  look = { x: 0, y: 0 };
  zoom = 0;
  private canvas: HTMLElement | null = null;
  private dragging = false;
  private moved = 0;
  private readonly handlers = new Map<ActionKey, Set<() => void>>();
  private readonly releases = new Map<ActionKey, Set<() => void>>();
  onClick: ((x: number, y: number) => void) | null = null;
  onMove: ((x: number, y: number) => void) | null = null;
  /** The browser took the mouse back, which means the person pressed Escape. */
  onEscape: (() => void) | null = null;
  private letGo = false;

  held(a: ActionKey): boolean {
    const code = usePrefs.getState().keys[a];
    return this.down.has(code) || (code === 'ShiftLeft' && this.down.has('ShiftRight'));
  }
  axis(): { x: number; y: number; run: boolean } {
    if (this.blocked()) return { x: 0, y: 0, run: false };
    let x = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0) + (this.down.has('ArrowRight') ? 1 : 0) - (this.down.has('ArrowLeft') ? 1 : 0) + this.stick.x;
    let y = (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0) + (this.down.has('ArrowUp') ? 1 : 0) - (this.down.has('ArrowDown') ? 1 : 0) + this.stick.y;
    const l = Math.hypot(x, y);
    if (l > 1) {
      x /= l;
      y /= l;
    }
    return { x, y, run: this.held('run') || this.touchRun };
  }
  private blocked(): boolean {
    return isBusyUi() || typing();
  }

  on(a: ActionKey, fn: () => void, release?: () => void): () => void {
    const add = (m: Map<ActionKey, Set<() => void>>, f: () => void) => m.set(a, (m.get(a) ?? new Set()).add(f));
    add(this.handlers, fn);
    if (release) add(this.releases, release);
    return () => {
      this.handlers.get(a)?.delete(fn);
      if (release) this.releases.get(a)?.delete(release);
    };
  }
  press(a: ActionKey): void {
    for (const f of this.handlers.get(a) ?? []) f();
  }

  attach(canvas: HTMLElement): () => void {
    this.canvas = canvas;
    const keyDown = (e: KeyboardEvent) => {
      if (typing() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.repeat) {
        if (e.code === 'Space') e.preventDefault();
        return;
      }
      this.down.add(e.code);
      // A button reached with the Tab key gets its Space and Enter, not the game.
      if ((e.code === 'Space' || e.code === 'Enter') && document.activeElement?.matches(':focus-visible:is(button, a, summary, [role])')) return;
      const keys = usePrefs.getState().keys;
      for (const [a, code] of Object.entries(keys) as [ActionKey, string][]) {
        if (code !== e.code || a === 'menu' || isBusyUi()) continue;
        // Without this, a key that opens a text field would also be typed into it.
        e.preventDefault();
        this.press(a);
      }
    };
    const keyUp = (e: KeyboardEvent) => {
      // While Command is held, a Mac keeps the release of other keys to itself, and they would stay down.
      if (e.key === 'Meta') this.down.clear();
      this.down.delete(e.code);
      const keys = usePrefs.getState().keys;
      for (const [a, code] of Object.entries(keys) as [ActionKey, string][]) if (code === e.code) for (const f of this.releases.get(a) ?? []) f();
    };
    const blur = () => {
      this.down.clear();
      for (const s of this.releases.values()) for (const f of s) f();
    };
    let last: { x: number; y: number } | null = null;
    const pointerDown = (e: PointerEvent) => {
      if (e.target !== canvas) return;
      (document.activeElement as HTMLElement | null)?.blur?.();
      this.dragging = true;
      this.moved = 0;
      last = { x: e.clientX, y: e.clientY };
    };
    const pointerMove = (e: PointerEvent) => {
      if (document.pointerLockElement === canvas) {
        // Browsers sometimes report one huge jump when the lock begins.
        if (Math.abs(e.movementX) < 250 && Math.abs(e.movementY) < 250) this.turn(e.movementX, e.movementY);
        return;
      }
      if (e.target === canvas) this.onMove?.(e.clientX, e.clientY);
      if (!this.dragging || !last) return;
      const dx = e.clientX - last.x, dy = e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.turn(dx * 1.6, dy * 1.6);
    };
    const pointerUp = (e: PointerEvent) => {
      if (this.dragging && this.moved < 6 && e.target === canvas) this.onClick?.(e.clientX, e.clientY);
      this.dragging = false;
      last = null;
    };
    const wheel = (e: WheelEvent) => {
      if (e.target !== canvas) return;
      e.preventDefault();
      this.zoom += Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 60);
    };
    const lock = () => {
      const locked = document.pointerLockElement === canvas;
      useGame.setState({ locked });
      if (locked) return;
      // Switching to another window also ends the lock. Only Escape should open the menu.
      if (!this.letGo && document.hasFocus()) this.onEscape?.();
      this.letGo = false;
    };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', blur);
    window.addEventListener('pointerdown', pointerDown);
    window.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', pointerUp);
    canvas.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('pointerlockchange', lock);
    // Whatever opens on top of the office needs the mouse, whichever key opened it.
    const off = useUi.subscribe((s, old) => (isBusyUi() || (s.phone.open && !old.phone.open)) && this.release());
    return () => {
      off();
      this.canvas = null;
      this.down.clear();
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerdown', pointerDown);
      window.removeEventListener('pointermove', pointerMove);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', pointerUp);
      canvas.removeEventListener('wheel', wheel);
      document.removeEventListener('pointerlockchange', lock);
    };
  }

  turn(dx: number, dy: number): void {
    const { sensitivity, invertY } = usePrefs.getState();
    this.look.x += dx * 0.0023 * sensitivity;
    this.look.y += dy * 0.0023 * sensitivity * (invertY ? -1 : 1);
  }
  takeLook(): { x: number; y: number } {
    const l = this.look;
    this.look = { x: 0, y: 0 };
    return l;
  }
  takeZoom(): number {
    const z = this.zoom;
    this.zoom = 0;
    return z;
  }

  /** Hands the mouse to the game. Refusal is fine: dragging also turns the view. */
  capture(): void {
    if (!this.canvas || document.pointerLockElement || matchMedia('(pointer: coarse)').matches) return;
    try {
      const r = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      r?.catch(() => undefined);
    } catch {
      /* not available here */
    }
  }
  release(): void {
    if (!document.pointerLockElement) return;
    this.letGo = true;
    document.exitPointerLock();
  }
}

export function typing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

export const input = new Input();
