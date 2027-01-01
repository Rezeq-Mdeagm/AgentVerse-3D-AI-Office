import * as THREE from 'three';
import { PEN, type Crest, type Point } from '@agentverse/shared';
import { box, slab } from './geo.ts';

/* The crests of the tools, as solid things and on canvases. On the page they are drawn by ui/crest.tsx. */

/** A crest as a plate: a white rim, the outline in its colour and the sign on it. As a pin `unit` is 3.6 mm, which makes it 8 cm high. */
export function crestPlate(c: Crest, unit = 0.0036): THREE.BufferGeometry[] {
  const k = unit / 0.0036;
  const at = ([x, y]: Point, grow = 1): Point => [(x - 12) * unit * grow, (12 - y) * unit * grow];
  const plate = (area: Point[], from: number, depth: number, color: string, glow: number, grow = 1) => slab(area.map((p) => at(p, grow)), depth * k, { color, rough: 0.38, glow, at: [0, 0, from * k] });
  const parts = [plate(c.shape, 0, 0.004, '#ffffff', 0.12, 1.12), plate(c.shape, 0, 0.007, c.color, 0.16)];
  for (const area of c.fill) parts.push(plate(area, 0.007, 0.0016, '#ffffff', 0.3));
  for (const area of c.cut) parts.push(plate(area, 0.0086, 0.0008, c.color, 0.16));
  const pen = PEN * unit;
  for (const line of c.mark) for (let i = 1; i < line.length; i++) {
    const [ax, ay] = at(line[i - 1]!), [bx, by] = at(line[i]!);
    parts.push(box(Math.hypot(bx - ax, by - ay) + pen * 0.7, pen, 0.0024 * k, { color: '#ffffff', rough: 0.35, glow: 0.3, at: [(ax + bx) / 2, (ay + by) / 2, 0.0082 * k], rot: [0, 0, Math.atan2(by - ay, bx - ax)] }));
  }
  return parts;
}

/** Draws a crest on a canvas, in a square of `size` with its upper left corner at x and y. */
export function drawCrest(g: CanvasRenderingContext2D, c: Crest, x: number, y: number, size: number): void {
  const path = (line: Point[]) => line.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
  const area = (a: Point[], color: string) => {
    g.fillStyle = color;
    g.beginPath();
    path(a);
    g.closePath();
    g.fill();
  };
  g.save();
  g.translate(x, y);
  g.scale(size / 24, size / 24);
  g.lineJoin = g.lineCap = 'round';
  g.strokeStyle = '#ffffff';
  g.lineWidth = 1.8;
  g.beginPath();
  path(c.shape);
  g.closePath();
  g.stroke();
  area(c.shape, c.color);
  for (const a of c.fill) area(a, '#ffffff');
  for (const a of c.cut) area(a, c.color);
  g.lineWidth = PEN;
  for (const line of c.mark) {
    g.beginPath();
    path(line);
    g.stroke();
  }
  g.restore();
}
