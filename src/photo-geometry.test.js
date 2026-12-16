import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateGrid, detectCorners, fullFrame, perspective, validCorners } from './photo-geometry.js';
import { suggestFields } from './photo-ocr.js';
import { template } from '../server/seed.js';

function raster(width, height, colour) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = colour(x, y);
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

test('straight and angled leaves are found, uniform or ambiguous photos need manual corners', () => {
  const straight = raster(240, 150, (x, y) => x >= 24 && x <= 214 && y >= 27 && y <= 121 ? 239 : 38);
  const corners = detectCorners(straight);
  assert.ok(validCorners(corners));
  assert.ok(Math.abs(corners[0][0] - 24 / 239) < 0.01);
  const angled = raster(240, 150, (x, y) => y >= 22 + 0.12 * x && y <= 119 - 0.07 * x && x >= 17 + 0.18 * y && x <= 227 - 0.09 * y ? 239 : 38);
  const quad = detectCorners(angled);
  assert.ok(validCorners(quad));
  const project = perspective(quad);
  fullFrame.forEach(([x, y], index) => {
    const result = project(x, y);
    assert.ok(result.every((item, axis) => Math.abs(item - quad[index][axis]) < 1e-10));
  });
  assert.equal(detectCorners(raster(240, 150, () => 220)), null);
  assert.equal(validCorners([fullFrame[0], fullFrame[2], fullFrame[1], fullFrame[3]]), false);
});

test('layout suggestions map OCR labels and an eight-box date grid to millimetres', () => {
  const photo = raster(400, 180, (x, y) => {
    const column = x >= 250 && x <= 370 && (x - 250) % 15 === 0 && y >= 18 && y <= 34;
    const row = x >= 250 && x <= 370 && (y === 18 || y === 34);
    return column || row ? 10 : 255;
  });
  assert.deepEqual(dateGrid(photo), { x: 250, y: 18, width: 121, height: 16 });
  const base = template('layout', 'bank', 'Starter');
  const word = (text, x0, y0, x1, y1) => ({ text, bbox: { x0, y0, x1, y1 }, confidence: 95 });
  const result = suggestFields(photo, [
    { confidence: 95, text: 'Pay', words: [word('Pay', 23, 56, 41, 64)] },
    { confidence: 95, text: 'Rupees', words: [word('Rupees', 22, 82, 50, 89)] },
    { confidence: 95, text: 'Rs.', words: [word('Rs.', 306, 83, 317, 92)] },
  ], base);
  assert.deepEqual(Object.keys(result).sort(), ['amount', 'date', 'payee', 'words']);
  assert.ok(result.payee.x > base.fields.payee.x);
  assert.ok(result.date.width >= 8 * result.date.spacing);
  assert.ok(result.words.x + result.words.width < result.amount.x);
});
