// SPDX-License-Identifier: MIT
export const modelPin = Object.freeze({
  bytes: 165612636,
  revision: 'd54ed9eb60e258ea82131c6ee14578628816456a',
  sha256: 'd05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a'
});

// Verify before any model parsing or inference. Tests inject a tiny independent fixture pin.
export async function verifyModel(bytes, pin = modelPin) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== pin.bytes) {
    throw new Error('Unerwartete Modellgrösse.');
  }
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== pin.sha256) throw new Error('Die Modell-Prüfsumme stimmt nicht.');
  return bytes;
}
