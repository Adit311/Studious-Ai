#!/usr/bin/env node
/**
 * Generates the PNG app icons for the Studious-Ai PWA.
 *
 *   node scripts/gen-icons.mjs
 *
 * Icons are drawn at 4x and downscaled so edges stay smooth, then written as
 * valid RGBA PNGs with no external dependencies.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const SUPERSAMPLE = 4;

/* ------------------------------- PNG encoding ------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(
    crc32(Buffer.concat([out.subarray(4, 8 + data.length)])),
    8 + data.length
  );
  return out;
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* --------------------------------- canvas ---------------------------------- */

class Canvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = Buffer.alloc(width * height * 4);
  }

  index(x, y) {
    return (y * this.width + x) * 4;
  }

  paint(x, y, r, g, b) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = this.index(x, y);
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = 255;
  }

  blend(x, y, r, g, b, a) {
    if (a <= 0 || x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = this.index(x, y);
    const sa = a / 255;
    const ia = 1 - sa;
    this.data[i] = r * sa + this.data[i] * ia;
    this.data[i + 1] = g * sa + this.data[i + 1] * ia;
    this.data[i + 2] = b * sa + this.data[i + 2] * ia;
    this.data[i + 3] = 255;
  }
}

/* -------------------------------- shapes ---------------------------------- */

const hexToRgb = (hex) => {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
};

// Points within distance r of the inner rectangle (inset by r).
const roundedRect = (x, y, w, h, r) => {
  const x1 = x + w;
  const y1 = y + h;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const innerX1 = x1 - rr;
  const innerY1 = y1 - rr;
  return {
    test(px, py) {
      const cx = Math.min(Math.max(px, x + rr), innerX1);
      const cy = Math.min(Math.max(py, y + rr), innerY1);
      const dx = px - cx;
      const dy = py - cy;
      return dx * dx + dy * dy <= rr * rr;
    },
  };
};

const circle = (cx, cy, r) => ({
  test(px, py) {
    const dx = px - cx;
    const dy = py - cy;
    return dx * dx + dy * dy <= r * r;
  },
});

const triangle = (ax, ay, bx, by, cx, cy) => ({
  test(px, py) {
    const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
    const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
    const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
    const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
    const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(hasNeg && hasPos);
  },
});

/* -------------------------------- render --------------------------------- */

function renderIcon(size, contentScale, background = ['#4f46e5', '#7c3aed']) {
  const ss = SUPERSAMPLE;
  const width = size * ss;
  const canvas = new Canvas(width, width);

  const from = hexToRgb(background[0]);
  const to = hexToRgb(background[1]);
  const white = [255, 255, 255];
  const accent = hexToRgb('#4338ca');

  // Map output coordinates (0..1) into shape coordinates so the content is
  // scaled by `contentScale` about the center. Maskable icons use a smaller
  // factor to stay inside the platform safe zone.
  const map = (u) => 0.5 + (u - 0.5) / contentScale;

  // Card, text lines and play button, defined in icon-relative units.
  const card = roundedRect(0.24, 0.2, 0.52, 0.58, 0.13);
  const lines = [
    roundedRect(0.32, 0.31, 0.3, 0.045, 0.0225),
    roundedRect(0.32, 0.4, 0.3, 0.045, 0.0225),
    roundedRect(0.32, 0.49, 0.2, 0.045, 0.0225),
  ];
  const play = circle(0.63, 0.625, 0.105);
  const playGlyph = triangle(0.585, 0.572, 0.585, 0.678, 0.678, 0.625);

  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5) / width;
      const ny = (y + 0.5) / width;

      // Diagonal background gradient with a soft glow behind the card.
      const t = Math.min(1, (nx + ny) / 2);
      let r = from[0] + (to[0] - from[0]) * t;
      let g = from[1] + (to[1] - from[1]) * t;
      let b = from[2] + (to[2] - from[2]) * t;

      const gx = (nx - 0.5) / 0.42;
      const gy = (ny - 0.5) / 0.42;
      const glow = Math.max(0, 1 - Math.sqrt(gx * gx + gy * gy));
      if (glow > 0) {
        const glowAlpha = (20 * glow) / 255;
        r = 255 * glowAlpha + r * (1 - glowAlpha);
        g = 255 * glowAlpha + g * (1 - glowAlpha);
        b = 255 * glowAlpha + b * (1 - glowAlpha);
      }

      canvas.paint(x, y, Math.round(r), Math.round(g), Math.round(b));

      const px = map(nx);
      const py = map(ny);
      const draw = (shape, color) => {
        if (shape.test(px, py)) canvas.blend(x, y, color[0], color[1], color[2], 255);
      };

      draw(card, white);
      for (const line of lines) draw(line, accent);
      draw(play, accent);
      draw(playGlyph, white);
    }
  }

  // Downsample the supersampled buffer into a plain RGBA image.
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const i = ((y * ss + sy) * width + (x * ss + sx)) * 4;
          r += canvas.data[i];
          g += canvas.data[i + 1];
          b += canvas.data[i + 2];
          a += canvas.data[i + 3];
        }
      }
      const count = ss * ss;
      const o = (y * size + x) * 4;
      out[o] = Math.round(r / count);
      out[o + 1] = Math.round(g / count);
      out[o + 2] = Math.round(b / count);
      out[o + 3] = Math.round(a / count);
    }
  }

  return { png: encodePNG(size, size, out), data: out };
}

/* --------------------------------- output -------------------------------- */

const icons = [
  { name: 'icon-192.png', size: 192, contentScale: 0.9 },
  { name: 'icon-512.png', size: 512, contentScale: 0.9 },
  { name: 'maskable-512.png', size: 512, contentScale: 0.78 },
  { name: 'apple-touch-icon.png', size: 180, contentScale: 0.84 },
  { name: 'favicon-32.png', size: 32, contentScale: 0.9 },
];

for (const icon of icons) {
  const { png, data } = renderIcon(icon.size, icon.contentScale);

  // Sanity check: the center must be the white card, the corner the background.
  // Sanity check: a spot inside the card must be white and the corner background.
  const cx = icon.size >> 1;
  const sample = (u, v) => {
    const x = Math.round((0.5 + (u - 0.5) * icon.contentScale) * icon.size);
    const y = Math.round((0.5 + (v - 0.5) * icon.contentScale) * icon.size);
    const i = (y * icon.size + x) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };
  const cardPixel = sample(0.3, 0.7);
  const cornerPixel = sample(0.02, 0.02);
  const isWhite = (c) => c[0] > 240 && c[1] > 240 && c[2] > 240;

  if (!isWhite(cardPixel) || cornerPixel[3] !== 255 || isWhite(cornerPixel)) {
    throw new Error(
      `Icon ${icon.name} failed sanity check: card=${cardPixel} corner=${cornerPixel}`
    );
  }

  writeFileSync(join(outDir, icon.name), png);
  console.log(`✓ ${icon.name} (${icon.size}x${icon.size}, ${png.length} bytes)`);
}