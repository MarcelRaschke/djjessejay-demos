import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav, peakScale, segmentSamples, separate } from '../../ivdj-v7/stem-core.mjs';

const channels = length => [new Float32Array(length).fill(0.2), new Float32Array(length).fill(-0.1)];
function identity(input) {
  const output = new Float32Array(4 * input.length);
  for (let stem = 0; stem < 4; stem++) output.set(input, stem * input.length);
  return output;
}

test('Only one model call for a clip up to the segment size', async () => {
  const progress = [];
  const output = await separate(channels(segmentSamples), identity, (...entry) => progress.push(entry));
  assert.deepEqual(progress, [[1, 1]]);
  assert.equal(output.length, 4);
  assert.equal(output[3][1].length, segmentSamples);
});

test('Crossfade retains stereo gain and length over the entire overlap', async () => {
  const total = segmentSamples + 8183;
  const progress = [];
  const output = await separate(channels(total), identity, (...entry) => progress.push(entry));
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  for (const position of [0, 257984, 257985, 300000, segmentSamples - 1, total - 1]) {
    assert.ok(Math.abs(output[0][0][position] - 0.2) < 1e-6);
    assert.ok(Math.abs(output[3][1][position] + 0.1) < 1e-6);
  }
});

test('Invalid length and non-finite output are rejected', async () => {
  await assert.rejects(() => separate(channels(2), () => new Float32Array(1), () => {}), /Ungültige HT-Demucs-Ausgabe/);
  const corrupted = new Float32Array(8 * segmentSamples);
  corrupted[0] = NaN;
  await assert.rejects(() => separate(channels(2), () => corrupted, () => {}), /Nicht endlicher Wert/);
  await assert.rejects(() => separate(channels(0), identity, () => {}), /Ungültige Audiodauer/);
});

test('24-bit PCM header and common peak scaling preserve relative stem levels', () => {
  const stemA = [Float32Array.of(2), Float32Array.of(-2)];
  const stemB = [Float32Array.of(1), Float32Array.of(-1)];
  const scale = peakScale([stemA, stemB]);
  assert.equal(scale, 0.5);
  const bytes = new Uint8Array(encodeWav(stemA, scale));
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint16(34, true), 24);
  assert.deepEqual(Array.from(bytes.slice(44)), [255, 255, 127, 0, 0, 128]);
  assert.equal(view.getUint32(40, true), 6);
});
