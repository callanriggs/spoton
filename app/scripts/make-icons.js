/**
 * Draws SpotOn's app icon, Android adaptive icon layers, splash image and favicon
 * into assets/images/. The logo: a map pin with a "spot on" bullseye, landing on a
 * strip of curb colours like the app's curb strip, on SpotOn navy.
 *
 * Shapes are drawn as coverage functions and anti-aliased by supersampling, so this
 * needs nothing but pngjs (already in node_modules via Expo's tooling).
 *
 * Run from app/: node scripts/make-icons.js
 */
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const OUT = path.join(__dirname, '..', 'assets', 'images');
const NAVY = [0x0f, 0x2a, 0x4a];
const WHITE = [0xff, 0xff, 0xff];
const BLUE = [0x1b, 0x6f, 0xe0];
const CURB = {
  red: [0xd6, 0x45, 0x45],
  gray: [0x9a, 0xa5, 0xb1],
  green: [0x3b, 0xb2, 0x73],
  yellow: [0xe8, 0xc5, 0x47],
};

// --- Shapes, in a 1024 x 1024 design space ----------------------------------------

const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

/** A map pin: a circle of radius r centred at (cx, cy), and the two tangent lines
 * from it down to the tip at (cx, tipY). */
function pin(cx, cy, r, tipY) {
  const head = circle(cx, cy, r);
  const d = tipY - cy;
  const half = Math.asin(r / d); // half-angle of the cone at the tip
  const len = Math.sqrt(d * d - r * r); // tip to each tangent point
  // Tangent points: from the tip, straight up rotated by +-half.
  const t1 = [cx + len * Math.sin(half), tipY - len * Math.cos(half)];
  const t2 = [cx - len * Math.sin(half), tipY - len * Math.cos(half)];
  const tip = [cx, tipY];
  const sign = (p, a, b) => (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
  const inTriangle = (x, y) => {
    const p = [x, y];
    const s1 = sign(p, tip, t1);
    const s2 = sign(p, t1, t2);
    const s3 = sign(p, t2, tip);
    return !((s1 < 0 || s2 < 0 || s3 < 0) && (s1 > 0 || s2 > 0 || s3 > 0));
  };
  return (x, y) => head(x, y) || inTriangle(x, y);
}

/** A horizontal bar with round ends. */
function roundBar(x0, x1, y, h) {
  const r = h / 2;
  return (x, y_) =>
    (x >= x0 + r && x <= x1 - r && Math.abs(y_ - y) <= r) ||
    circle(x0 + r, y, r)(x, y_) ||
    circle(x1 - r, y, r)(x, y_);
}

function roundRect(x0, y0, x1, y1, r) {
  return (x, y) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r);
    const cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
}

/** The logo as paint layers, bottom to top: [shape, colour]. Fits the box
 * 150..874 x 130..830 of the design space; `scale`/`offset` shrink it into an icon's
 * safe zone. */
function logo() {
  const BAR_Y = 790;
  const BAR_H = 64;
  const X0 = 170;
  const X1 = 854;
  const bar = roundBar(X0, X1, BAR_Y, BAR_H);
  // Curb segments along the bar; the pin lands on the green (legal) one.
  const segments = [
    [X0, 300, CURB.red],
    [300, 380, CURB.gray],
    [380, 644, CURB.green],
    [644, 744, CURB.yellow],
    [744, X1, CURB.red],
  ];
  const layers = segments.map(([a, b, colour]) => [(x, y) => x >= a && x < b && bar(x, y), colour]);
  // A navy gap between the strip and the pin's tip, so they read as two things.
  layers.push([pin(512, 380, 230, BAR_Y - BAR_H / 2 - 10), NAVY, 'gap']);
  layers.push([pin(512, 380, 210, BAR_Y - BAR_H / 2 - 34), WHITE]);
  layers.push([circle(512, 380, 112), BLUE]);
  layers.push([circle(512, 380, 66), WHITE]);
  layers.push([circle(512, 380, 30), BLUE]);
  return layers;
}

// --- Rendering --------------------------------------------------------------------

const SS = 4; // 4x4 samples per pixel

/** Renders layers at `size` px. `bg`: background colour or null (transparent).
 * `scale`: how much of the canvas the 1024 design space fills (centred).
 * `gaps`: 'paint' draws gap layers in their colour; 'clear' cuts them out. */
function render(size, layers, { bg = null, scale = 1, gaps = 'paint', mono = null } = {}) {
  const png = new PNG({ width: size, height: size });
  const unit = (1024 / size) / scale;
  const offset = (1024 - 1024 * scale) / 2 / scale; // keep the design centred
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) * unit - offset;
          const y = (py + (sy + 0.5) / SS) * unit - offset;
          let colour = bg;
          let alpha = bg ? 1 : 0;
          for (const [shape, c, kind] of layers) {
            if (!shape(x, y)) continue;
            // Gaps, and in a one-colour (monochrome) icon the blue bullseye rings, are
            // cut out so the shape still reads.
            if ((kind === 'gap' && gaps === 'clear') || (mono && c === BLUE)) {
              colour = bg;
              alpha = bg ? 1 : 0;
            } else {
              colour = mono ?? c;
              alpha = 1;
            }
          }
          if (alpha) {
            r += colour[0];
            g += colour[1];
            b += colour[2];
            a += 1;
          }
        }
      }
      const i = (py * size + px) * 4;
      const n = SS * SS;
      // Average colour over the covered samples; coverage is the alpha.
      png.data[i] = a ? Math.round(r / a) : 0;
      png.data[i + 1] = a ? Math.round(g / a) : 0;
      png.data[i + 2] = a ? Math.round(b / a) : 0;
      png.data[i + 3] = Math.round((a / n) * 255);
    }
  }
  return PNG.sync.write(png);
}

function write(name, buffer) {
  fs.writeFileSync(path.join(OUT, name), buffer);
  console.log(`wrote assets/images/${name}`);
}

const layers = logo();
// Opaque square icon (iOS masks the corners itself).
write('icon.png', render(1024, layers, { bg: NAVY, scale: 0.86 }));
// Android adaptive icon: the launcher crops to a circle/squircle inside the middle
// ~66%, so the foreground logo sits small on its own layer.
write('android-icon-foreground.png', render(512, layers, { scale: 0.6, gaps: 'clear' }));
write('android-icon-background.png', render(512, [[() => true, NAVY]], { bg: NAVY }));
write('android-icon-monochrome.png', render(432, layers, { scale: 0.6, gaps: 'clear', mono: WHITE }));
if (process.env.ICON_PREVIEW) {
  // How the monochrome layer looks on a themed (dark) launcher background.
  fs.writeFileSync(process.env.ICON_PREVIEW, render(432, layers, { bg: NAVY, scale: 0.6, gaps: 'clear', mono: WHITE }));
}
// Splash: the logo alone, on the navy splash background set in app.json.
write('splash-icon.png', render(512, layers, { scale: 0.95, gaps: 'clear' }));
// Favicon: a rounded tile so it holds up at 48px on light and dark tabs.
const tile = [[roundRect(0, 0, 1024, 1024, 200), NAVY], ...layers];
write('favicon.png', render(48, tile, { scale: 1 }));
