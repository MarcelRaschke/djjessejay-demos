// SPDX-License-Identifier: MIT
// Offline diagnostic. This does not raise the application duration limit.
import { sampleRate, segmentSamples, stemNames } from '../media/stem-core.mjs';

const overlap = Math.floor(segmentSamples / 4);
const step = segmentSamples - overlap;
const tracks = stemNames.length * 2;

// A source supplies padded stereo planar windows; the awaited sink consumes
// a block before returning. No decoder or full-track output lives here.
export async function overlapProbe({ frames, readWindow, infer, consume }) {
  if (!Number.isSafeInteger(frames) || frames < 1 || frames > 240 * sampleRate) {
    throw new RangeError('Diagnostic expects 1 frame to 240 seconds.');
  }
  const chunks = 1 + Math.ceil(Math.max(0, frames - segmentSamples) / step);
  const input = new Float32Array(2 * segmentSamples);
  const pending = Array.from({ length: tracks }, () => new Float32Array(overlap));
  const block = Array.from({ length: tracks }, () => new Float32Array(segmentSamples));
  let peak = 1;
  for (let chunk = 0; chunk < chunks; chunk++) {
    const start = chunk * step;
    const length = Math.min(segmentSamples, frames - start);
    const last = chunk + 1 === chunks;
    const ready = last ? length : step;
    input.fill(0);
    await readWindow(input, start, length);
    const output = await infer(input);
    if (!(output instanceof Float32Array) || output.length !== tracks * segmentSamples) {
      throw new Error('Invalid diagnostic model output.');
    }
    for (let channel = 0; channel < tracks; channel++) {
      const previous = pending[channel];
      const dst = block[channel];
      for (let i = 0; i < length; i++) {
        const sample = output[channel * segmentSamples + i];
        if (!Number.isFinite(sample)) throw new Error('Invalid diagnostic sample.');
        if (i >= ready) {
          previous[i - step] = sample * ((segmentSamples - i) / (overlap + 1));
        } else {
          const carry = chunk > 0 && i < overlap;
          dst[i] = carry ? previous[i] + sample * ((i + 1) / (overlap + 1)) : sample;
          peak = Math.max(peak, Math.abs(dst[i]));
        }
      }
    }
    await consume(block, ready, start);
  }
  return { chunks, frames, commonGain: 1 / peak,
    workspaceBytes: input.byteLength + tracks * (overlap + segmentSamples) * 4 };
}
