// SPDX-License-Identifier: MIT
import { riffDisclosure, localModel } from './disclosure.mjs';

export const sampleRate = 44100;
export const segmentSamples = 343980;
export const maxSeconds = 30;
export const stemNames = ['Drums', 'Bass', 'Other', 'Vocals'];

const overlap = Math.floor(segmentSamples / 4);
const step = segmentSamples - overlap;

export async function separate(channels, infer, onProgress) {
  const total = channels[0]?.length;
  if (!total || channels.length !== 2 || channels[1]?.length !== total ||
      total > maxSeconds * sampleRate) {
    throw new Error('Ungültige Audiodauer oder Kanalzahl.');
  }

  const stems = stemNames.map(() => [new Float32Array(total), new Float32Array(total)]);
  const chunks = 1 + Math.ceil(Math.max(0, total - segmentSamples) / step);
  for (let chunk = 0; chunk < chunks; chunk++) {
    const start = chunk * step;
    const length = Math.min(segmentSamples, total - start);
    const input = new Float32Array(2 * segmentSamples);
    input.set(channels[0].subarray(start, start + length));
    input.set(channels[1].subarray(start, start + length), segmentSamples);
    onProgress(chunk + 1, chunks);
    const output = await infer(input);
    if (output.length !== 8 * segmentSamples) throw new Error('Ungültige HT-Demucs-Ausgabe.');

    for (let stem = 0; stem < stems.length; stem++) {
      for (let channel = 0; channel < 2; channel++) {
        const offset = (stem * 2 + channel) * segmentSamples;
        const target = stems[stem][channel];
        for (let i = 0; i < length; i++) {
          const value = output[offset + i];
          if (!Number.isFinite(value)) throw new Error('Nicht endlicher Wert in der HT-Demucs-Ausgabe.');
          let weight = 1;
          if (chunk && i < overlap) weight = (i + 1) / (overlap + 1);
          if (chunk + 1 < chunks && i >= step) weight = (segmentSamples - i) / (overlap + 1);
          target[start + i] += value * weight;
        }
      }
    }
  }
  return stems;
}

export function peakScale(stems) {
  let peak = 1;
  for (const stem of stems) {
    for (const channel of stem) {
      for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
    }
  }
  return 1 / peak;
}

export function encodeWav(channels, scale = 1, provenance = localModel) {
  const frames = channels[0].length;
  const info = provenance ? riffDisclosure(provenance) : new Uint8Array();
  const view = new DataView(new ArrayBuffer(44 + frames * 6 + info.length));
  const tag = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, view.byteLength - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 6, true);
  view.setUint16(32, 6, true);
  view.setUint16(34, 24, true);
  tag(36, 'data');
  view.setUint32(40, frames * 6, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) {
      const value = Math.max(-1, Math.min(1, channel[i] * scale));
      const sample = Math.round(value * (value < 0 ? 8388608 : 8388607));
      view.setUint8(offset++, sample);
      view.setUint8(offset++, sample >> 8);
      view.setUint8(offset++, sample >> 16);
    }
  }
  new Uint8Array(view.buffer, offset).set(info);
  return view.buffer;
}
