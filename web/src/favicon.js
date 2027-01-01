// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The tab icon laughs: the bar-drawn skull (public/favicon.svg) throws its
// jaw wide open in a "ha-ha-ha", eyes squeezed shut, head rocking side to
// side, then rests a while.
//
// Browsers don't play animated favicon files (most show the first frame),
// so this draws a few frames once, as small PNGs, and swaps the icon between
// them. Cheap: four images made once, one swap every ~90ms during a laugh,
// nothing between laughs. It only runs while this tab is visible and the
// window has focus; otherwise the icon sits still, mouth closed.
// White bars on dark in a dark theme, black bars on white in a light one,
// like the SVG.

const link = document.querySelector('link[rel="icon"]');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const darkTheme = window.matchMedia('(prefers-color-scheme: dark)');
// the bars, and the shape behind them with its outline
const colours = () => (darkTheme.matches ? { bars: '#fff', back: '#242424' } : { bars: '#000', back: '#fff' });
const OUTLINE_PX = 2; // how far the outline reaches past the head

const SIZE = 64; // px, the frames' size (crisp at 16 and 32)
const STEP = 110; // ms per frame during a laugh
const REST = 1600; // ms between laughs
// one laugh, frame by frame: how open the jaw is (0 shut, 1 wide) and which
// way the head rocks (-1 left, 1 right)
const LAUGH = [
  { open: 0.6, tilt: -1 }, { open: 1, tilt: -1 }, { open: 0.3, tilt: 0 },
  { open: 1, tilt: 1 }, { open: 0.3, tilt: 0 },
  { open: 1, tilt: -1 }, { open: 0.3, tilt: 0 },
  { open: 1, tilt: 1 }, { open: 0.5, tilt: 0 },
  { open: 0, tilt: 0 },
];
const REST_FRAME = { open: 0, tilt: 0 };
const TILT = 0.16; // radians the head rocks
const SQUINT = 0.55; // how far the eyes squeeze shut when the jaw is wide

// ---- The skull, as in public/favicon.svg ----

const COLS = 24;
const ROWS = 33;
// half-width of the head down its height (row, half-width), in head units:
// the head is 16 units wide, 22 tall
const OUTLINE = [[0, 2.6], [1.5, 5], [4, 6.8], [8, 7.9], [9.5, 7.8], [12.5, 6.2], [16, 5.4], [19, 4.6], [22, 4.3]];
const EYE = [[-6.1, 4.3], [-1.0, 4.5], [-0.9, 7.0], [-3.0, 7.7], [-4.9, 8.7], [-5.8, 10.6], [-6.9, 9.6]];
const EYES = [EYE, EYE.map(([x, y]) => [-x, y])];
const NOSE = [[0, 8.4], [0.8, 10.0], [-0.8, 10.0]];
const MOUTH_TOP = 11.3; // where the mouth starts and ends, in head units
const MOUTH_BOTTOM = 17.9;
const MOUTH = { y: 14.6, rx: 4.4, ry: 3.3 };
const JAW_DROP = 5; // head units the jaw drops when wide open
const EYE_FLOOR = 9.2; // the eyes squint towards this line

function half(y) {
  for (let i = 1; i < OUTLINE.length; i++) {
    const [y0, h0] = OUTLINE[i - 1];
    const [y1, h1] = OUTLINE[i];
    if (y <= y1) return h0 + ((h1 - h0) * (y - y0)) / (y1 - y0);
  }
  return 0;
}

function inPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// is there light at this point of the head, with the jaw this far open?
// The mouth stretches to make the room and the chin moves down with it.
function lit(x, y, open) {
  const drop = open * JAW_DROP;
  let src = y;
  if (y > MOUTH_TOP) {
    const tall = MOUTH_BOTTOM - MOUTH_TOP;
    src = y < MOUTH_TOP + tall + drop ? MOUTH_TOP + ((y - MOUTH_TOP) * tall) / (tall + drop) : y - drop;
  }
  if (src > 22) return false;
  if (Math.abs(x) >= half(src) - 0.05) return false;
  // squinting: the sockets squash down towards their bottom edge
  const eyeY = EYE_FLOOR - (EYE_FLOOR - src) / (1 - SQUINT * open);
  if (EYES.some((eye) => inPoly(x, eyeY, eye))) return false;
  if (inPoly(x, src, NOSE)) return false;
  return (x / MOUTH.rx) ** 2 + ((src - MOUTH.y) / MOUTH.ry) ** 2 >= 1;
}

// one frame, as a PNG data URL
function drawFrame({ open, tilt }) {
  const colour = colours();
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  // as big as the tab allows: the head fills the icon at rest, and the
  // jaw wide open reaches just past the edges for a moment
  const unit = (SIZE * 0.98) / (22 + JAW_DROP * 0.5); // px per head unit
  const cell = (16 / COLS) * unit; // px per column
  const unitY = 22 / ROWS; // head units per row
  const rowH = unitY * unit; // px per row
  const tall = 22 + open * JAW_DROP; // the head grows as the jaw drops,
  const rows = Math.ceil(tall / unitY);
  const left = (SIZE - COLS * cell) / 2;
  const top = (SIZE - tall * unit) / 2; // so it tips up to make room
  // rock the head about its middle
  ctx.translate(SIZE / 2, SIZE / 2);
  ctx.rotate(tilt * TILT * open);
  ctx.translate(-SIZE / 2, -SIZE / 2);
  const bars = [];
  for (let c = 0; c < COLS; c++) {
    const x = (c - (COLS - 1) / 2) * (16 / COLS);
    let start = -1;
    for (let r = 0; r <= rows; r++) {
      // a break in the bar now and then, like a scanline (as in the SVG)
      const on = r < rows && (c * 7 + r * 5) % 19 !== 0 && lit(x, (r + 0.5) * unitY, open);
      if (on && start < 0) start = r;
      if (!on && start >= 0) {
        bars.push({ c, x: left + c * cell + cell * 0.1, y: top + start * rowH + 0.15, w: cell * 0.8, h: (r - start) * rowH - 0.3 });
        start = -1;
      }
    }
  }
  // behind: each column filled from its first bar to its last, so the eyes and
  // mouth stand out on any background
  ctx.fillStyle = colour.back;
  ctx.strokeStyle = colour.back;
  ctx.lineWidth = OUTLINE_PX * 2;
  ctx.lineJoin = 'round';
  for (let c = 0; c < COLS; c++) {
    const column = bars.filter((bar) => bar.c === c);
    if (!column.length) continue;
    const first = column[0];
    const last = column[column.length - 1];
    const shape = [first.x, first.y, first.w, last.y + last.h - first.y];
    ctx.fillRect(...shape);
    ctx.strokeRect(...shape);
  }
  ctx.fillStyle = colour.bars;
  for (const { x, y, w, h } of bars) ctx.fillRect(x, y, w, h);
  return canvas.toDataURL('image/png');
}

if (link && !reducedMotion) {
  const original = link.getAttribute('href');
  let frames = new Map(); // jaw opening -> image
  let timer = 0;
  let running = false;

  const makeFrames = () => {
    frames = new Map([REST_FRAME, ...LAUGH].map((frame) => [key(frame), drawFrame(frame)]));
  };

  const key = ({ open, tilt }) => `${open}|${tilt}`;
  const show = (frame) => {
    link.setAttribute('type', 'image/png');
    link.setAttribute('href', frames.get(key(frame)));
  };

  const laugh = (i = 0) => {
    if (!running) return;
    if (i < LAUGH.length) {
      show(LAUGH[i]);
      timer = setTimeout(() => laugh(i + 1), STEP);
    } else {
      timer = setTimeout(() => laugh(0), REST);
    }
  };

  const active = () => document.visibilityState === 'visible' && document.hasFocus();

  const update = () => {
    if (active() && !running) {
      running = true;
      if (!frames.size) makeFrames();
      timer = setTimeout(() => laugh(0), 600);
    } else if (!active() && running) {
      running = false;
      clearTimeout(timer);
      // back to the still icon, mouth shut
      link.setAttribute('type', 'image/svg+xml');
      link.setAttribute('href', original);
    }
  };

  darkTheme.addEventListener?.('change', () => {
    if (frames.size) makeFrames();
  });
  window.addEventListener('focus', update);
  window.addEventListener('blur', update);
  document.addEventListener('visibilitychange', update);
  update();
}
