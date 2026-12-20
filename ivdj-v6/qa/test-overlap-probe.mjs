// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overlapProbe } from './overlap-probe.mjs';
import { peakScale, sampleRate, segmentSamples, separate } from '../media/stem-core.mjs';

const makeInfer = () => {
  const out = new Float32Array(8 * segmentSamples);
  let call = 0;
  return async input => {
    for (let c = 0; c < 8; c++) {
      for (let i = 0; i < segmentSamples; i++) {
        out[c * segmentSamples + i] = input[(c % 2) * segmentSamples + i] + (call + c) / 16;
      }
    }
    call++;
    return out;
  };
};

test('bounded window output exactly equals the existing overlap-add', async () => {
  const frames = segmentSamples + 1;
  const input = [new Float32Array(frames).fill(0.75), new Float32Array(frames).fill(-0.5)];
  const ref = await separate(input, makeInfer(), () => {});
  const result = await overlapProbe({ frames, infer: makeInfer(),
    readWindow(dst, start, len) {
      dst.set(input[0].subarray(start, start + len));
      dst.set(input[1].subarray(start, start + len), segmentSamples);
    },
    consume(block, ready, start) {
      for (let c = 0; c < 8; c++) {
        assert.deepEqual(block[c].subarray(0, ready),
          ref[Math.floor(c / 2)][c % 2].subarray(start, start + ready));
      }
    }
  });
  assert.equal(result.commonGain, peakScale(ref));
});

test('240-second deterministic feed: no skipped samples, fixed working buffers', async () => {
  const result = [];
  for (const duration of [30, 60, 120, 240]) {
    let delivered = 0;
    let blockBuffer;
    const r = await overlapProbe({ frames: duration * sampleRate, infer: makeInfer(),
      readWindow(dst, _start, len) { dst.fill(0.125, 0, len); },
      consume(block, ready, start) {
        assert.equal(start, delivered);
        if (blockBuffer) assert.equal(block[0].buffer, blockBuffer);
        blockBuffer = block[0].buffer;
        delivered += ready;
        assert.ok(Number.isFinite(block[7][ready - 1]));
      }
    });
    assert.equal(delivered, r.frames);
    result.push({duration, ...r});
  }
  assert.equal(result.at(-1).chunks, 41);
  assert.equal(new Set(result.map(r => r.workspaceBytes)).size, 1);
  console.log(JSON.stringify(result));
});
