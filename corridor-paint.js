import {RADIUS} from './corridor.js';

// Keep the mask separate from the map so erasing its interior never erases
// the imagery. Reuse its backing store across pointer moves and resizes.
const masks = new WeakMap();

export function drawCorridor(g, points, radiusPx) {
  if (points.length < 2 || !Number.isFinite(radiusPx) || radiusPx <= 0) return;
  if (!points.some(([x, y]) => x !== points[0][0] || y !== points[0][1])) return;
  let mask = masks.get(g);
  if (!mask) {
    mask = document.createElement('canvas').getContext('2d');
    masks.set(g, mask);
  }
  const {width, height} = g.canvas;
  if (mask.canvas.width !== width) mask.canvas.width = width;
  if (mask.canvas.height !== height) mask.canvas.height = height;
  const scale = g.getTransform().a;
  mask.setTransform(scale, 0, 0, scale, 0, 0);
  mask.clearRect(0, 0, width / scale, height / scale);
  mask.lineJoin = 'round';
  mask.lineCap = 'round';
  mask.beginPath();
  mask.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) mask.lineTo(points[i][0], points[i][1]);
  const paint = (radius, color) => {
    mask.strokeStyle = color;
    mask.lineWidth = 2 * radius;
    mask.stroke();
  };

  // Use the same round ends for the outer rim and the translucent fill.
  const rim = Math.min(1, radiusPx / 3);
  paint(radiusPx + 1.8 * rim, '#571827a6');
  paint(radiusPx + rim, '#ff5c5c');
  mask.globalCompositeOperation = 'destination-out';
  paint(radiusPx - rim, 'rgba(0, 0, 0, .82)');
  mask.globalCompositeOperation = 'source-over';

  g.save();
  g.resetTransform();
  g.drawImage(mask.canvas, 0, 0);
  g.restore();
}

// Label the distance to the earlier leg at the projected position.
export function drawContact(g, from, tip) {
  const dx=tip[0]-from[0],dy=tip[1]-from[1],r=Math.hypot(dx,dy);
  if(r<=25)return;
  const nx=dx/r,ny=dy/r;
  g.save();
  const x=(tip[0]+from[0])*.5,y=(tip[1]+from[1])*.5;
  const sign=(x<g.canvas.width/g.getTransform().a/2?1:-1)*(ny<0?-1:1);
  const cx=x+ny*sign*30,cy=y-nx*sign*21;
  g.font='600 11px "Segoe UI",sans-serif';
  g.textAlign='center';g.textBaseline='middle';
  g.beginPath();g.roundRect(cx-19,cy-9,38,18,5);
  g.fillStyle='#101c31ed';g.fill();
  g.fillStyle='#ffdcda';g.fillText(`${RADIUS} m`,cx,cy);
  g.restore();
}

export function drawProjection(g, raw, snapped) {
  const dx = snapped[0] - raw[0], dy = snapped[1] - raw[1];
  const distance = Math.hypot(dx, dy);
  if (distance < 2) return;
  g.save();
  g.lineCap = 'round';
  const outline = path => {
    g.strokeStyle = '#142138d9';
    g.lineWidth = 3.6;
    g.stroke(path);
    g.strokeStyle = '#fff6f0';
    g.lineWidth = 1.6;
    g.stroke(path);
  };
  if (distance > 12) {
    const line = new Path2D();
    line.moveTo(raw[0] + dx * 7 / distance, raw[1] + dy * 7 / distance);
    line.lineTo(...snapped);
    g.setLineDash([4, 4]);
    outline(line);
  }
  g.setLineDash([]);
  const ring = new Path2D();
  ring.arc(...raw, 6, 0, Math.PI * 2);
  outline(ring);
  const dot = new Path2D();
  dot.arc(...snapped, 4.3, 0, Math.PI * 2);
  g.fillStyle = '#64e5ff';
  g.fill(dot);
  outline(dot);
  g.restore();
}
