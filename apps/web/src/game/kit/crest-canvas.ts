import { PEN, type Crest, type Point } from '@agentverse/shared';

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
