import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRotation, viewSize, viewToPdf } from '../lib/geometry.js';

const box = { x: 0, y: 0, width: 600, height: 800 };

test('rotation is normalised to 0/90/180/270', () => {
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(450), 90);
  assert.equal(normalizeRotation(undefined), 0);
});

test('view size swaps for sideways pages', () => {
  assert.deepEqual(viewSize(box, 0), { width: 600, height: 800 });
  assert.deepEqual(viewSize(box, 90), { width: 800, height: 600 });
});

test('top-left of the displayed page maps to the right PDF corner', () => {
  assert.deepEqual(viewToPdf(box, 0, 0, 0), { x: 0, y: 800 });
  assert.deepEqual(viewToPdf(box, 90, 0, 0), { x: 0, y: 0 });
  assert.deepEqual(viewToPdf(box, 180, 0, 0), { x: 600, y: 0 });
  assert.deepEqual(viewToPdf(box, 270, 0, 0), { x: 600, y: 800 });
});

test('bottom-right of the displayed page maps to the opposite corner', () => {
  assert.deepEqual(viewToPdf(box, 0, 600, 800), { x: 600, y: 0 });
  assert.deepEqual(viewToPdf(box, 90, 800, 600), { x: 600, y: 800 });
  assert.deepEqual(viewToPdf(box, 180, 600, 800), { x: 0, y: 800 });
  assert.deepEqual(viewToPdf(box, 270, 800, 600), { x: 0, y: 0 });
});

test('crop box offset is honoured', () => {
  const crop = { x: 50, y: 100, width: 500, height: 600 };
  assert.deepEqual(viewToPdf(crop, 0, 10, 20), { x: 60, y: 680 });
});
