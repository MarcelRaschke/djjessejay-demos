// SPDX-License-Identifier: MIT
export const localModel = Object.freeze({
  provider: 'local',
  model: 'HT-Demucs ONNX (StemSplitio)'
});

export function disclosure({ provider, model, created = new Date().toISOString() }) {
  for (const v of [provider, model]) {
    if (typeof v !== 'string' || !/^[\x20-\x7E]{1,128}$/.test(v) || !v.trim()) {
      throw new TypeError('Model and provider must be nonempty printable strings.');
    }
  }
  if (typeof created !== 'string' || !Number.isFinite(Date.parse(created)) || new Date(created).toISOString() !== created) {
    throw new TypeError('created must be a canonical UTC ISO timestamp.');
  }
  return { AI_GENERATED: 'true', AI_MODEL: model.trim(), AI_PROVIDER: provider.trim(), CREATED: created };
}

// RIFF/WAVE does not support arbitrary INFO tag names; use the standard ICMT comment.
// ffprobe reads this as format.tags.comment and ordinary players can safely ignore it.
export function riffDisclosure(provenance) {
  const payload = new TextEncoder().encode(JSON.stringify(disclosure(provenance)) + '\0');
  const bytes = new Uint8Array(20 + payload.length + (payload.length & 1));
  const view = new DataView(bytes.buffer);
  const fourcc = (offset, tag) => bytes.set(new TextEncoder().encode(tag), offset);
  fourcc(0, 'LIST');
  view.setUint32(4, bytes.length - 8, true);
  fourcc(8, 'INFO');
  fourcc(12, 'ICMT');
  view.setUint32(16, payload.length, true);
  bytes.set(payload, 20);
  return bytes;
}
