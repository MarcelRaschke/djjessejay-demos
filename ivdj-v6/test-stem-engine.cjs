// SPDX-License-Identifier: MIT
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

globalThis.crypto ??= webcrypto;

test('model pin rejects one changed byte of unchanged size before parsing', async () => {
  const { modelPin, verifyModel } = await import('./media/model-integrity.mjs');
  assert.equal(modelPin.bytes, 165612636);
  assert.match(modelPin.revision, /^[a-f0-9]{40}$/);
  assert.match(modelPin.sha256, /^[a-f0-9]{64}$/);
  const bytes = new Uint8Array([11, 42, 92, 26]);
  const pin = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  await assert.doesNotReject(verifyModel(bytes, pin));
  const altered = bytes.slice();
  altered[1] += 1;
  await assert.rejects(verifyModel(altered, pin), /Prüfsumme/);
  await assert.rejects(verifyModel(bytes.subarray(0, 3), pin), /Modellgrösse/);
  const worker = fs.readFileSync(path.join(__dirname, 'media/stem-worker.mjs'), 'utf8');
  assert.ok(worker.indexOf('return verifyModel(bytes)') < worker.indexOf('InferenceSession.create(bytes'));
});

test('two-segment mock inference verifies overlap, channels, WAV metadata and invalid outputs', async () => {
  const { sampleRate, segmentSamples, separate, encodeWav, peakScale } = await import('./media/stem-core.mjs');
  const n = segmentSamples;
  const total = n + 700;
  const stereo = [new Float32Array(total).fill(.2), new Float32Array(total).fill(-.15)];
  let calls = 0;
  const output = await separate(stereo, async input => {
    calls++;
    const data = new Float32Array(8*n);
    for (let s = 0; s < 4; s++) for (let c = 0; c < 2; c++)
      for (let i = 0; i < n; i++) data[(s*2+c)*n+i] = input[c*n+i]*(s+1);
    return data;
  }, () => {});
  assert.equal(calls, 2);
  const seam = n - Math.floor(n/4);
  for (const i of [0, 1, seam-1, seam, n-1, n, total-1]) for (let s=0; s<4; s++) for (let c=0;c<2;c++)
    assert.ok(Math.abs(output[s][c][i] - stereo[c][i]*(s+1)) < 1e-6);
  assert.equal(peakScale(output), 1);
  const frame = [[0], [1]];
  const tags = { provider:'local', model:'fixture-onnx', created:'2026-12-20T00:00:00.000Z' };
  const wav = Buffer.from(encodeWav(frame, 1, tags));
  const plain = Buffer.from(encodeWav(frame, 1, null));
  assert.equal(wav.readUInt16LE(34), 24);
  assert.equal(wav.readUInt32LE(24), sampleRate);
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt32LE(40), 6);
  assert.equal(plain.length, 50);
  assert.deepEqual(wav.subarray(44, 50), plain.subarray(44, 50));
  assert.equal(wav.toString('ascii', 50, 54), 'LIST');
  assert.equal(wav.toString('ascii', 62, 66), 'ICMT');
  const metadata = JSON.parse(wav.toString('ascii', 70, 69 + wav.readUInt32LE(66)));
  assert.deepEqual(metadata, { AI_GENERATED:'true', AI_MODEL:'fixture-onnx', AI_PROVIDER:'local', CREATED:tags.created });
  assert.equal(plain.includes('AI_GENERATED'), false);
  const short = stereo.map(channel => channel.subarray(0, 1));
  await assert.rejects(separate(short, async () => new Float32Array(1), ()=>{}), /Ungültige HT-Demucs-Ausgabe/);
  const notFinite = new Float32Array(8*n);
  notFinite[0] = NaN;
  await assert.rejects(separate(short, async () => notFinite, ()=>{}), /Nicht endlicher Wert/);
});
