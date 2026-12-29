import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateResizedDimensions,
  estimateDataUrlBytes,
  formatByteSize,
  MAX_PHOTO_BYTES,
} from './image';

test('calculateResizedDimensions caps longest edge at 1280px preserving aspect ratio', () => {
  assert.deepEqual(calculateResizedDimensions(4000, 3000, 1280), { width: 1280, height: 960 });
  assert.deepEqual(calculateResizedDimensions(3000, 4000, 1280), { width: 960, height: 1280 });
  assert.deepEqual(calculateResizedDimensions(800, 600, 1280), { width: 800, height: 600 });
  assert.deepEqual(calculateResizedDimensions(0, 600, 1280), { width: 0, height: 0 });
});

test('formatByteSize formats KB and MB cleanly', () => {
  assert.equal(formatByteSize(512), '1 KB');
  assert.equal(formatByteSize(112 * 1024), '112 KB');
  assert.equal(formatByteSize(3.2 * 1024 * 1024), '3.2 MB');
});

test('estimateDataUrlBytes calculates decoded byte size and enforces 200 KB cap constant', () => {
  assert.equal(MAX_PHOTO_BYTES, 200_000);
  // "hello" in base64 is "aGVsbG8=" (5 bytes)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,aGVsbG8='), 5);
  assert.equal(estimateDataUrlBytes('not-a-data-url'), 0);
});
