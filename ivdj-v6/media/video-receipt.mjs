// SPDX-License-Identifier: MIT
import { disclosure } from './disclosure.mjs';

export async function makeVideoReceipt(blob, source, filename) {
  if (!source || !blob?.size) return null;
  const tags = disclosure(source);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return {
    schemaVersion: 1, sourceFilename: filename,
    sourceSha256: Array.from(digest, n => n.toString(16).padStart(2, '0')).join(''),
    provenance: { provider: tags.AI_PROVIDER, model: tags.AI_MODEL, created: tags.CREATED }
  };
}
