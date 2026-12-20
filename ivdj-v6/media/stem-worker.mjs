// SPDX-License-Identifier: MIT
import { encodeWav, peakScale, segmentSamples, separate } from './stem-core.mjs';
import { verifyModel, modelPin } from './model-integrity.mjs';
import { localModel } from './disclosure.mjs';

const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.26.0/dist/';
const model = 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx';
const modelSize = modelPin.bytes;
let ort;
let session;

const report = (text, progress = null) => self.postMessage({ status: text, progress });

async function modelBytes() {
  report('HT-Demucs wird geladen …', 0);
  const response = await fetch(model, { credentials: 'omit' });
  if (!response.ok || !response.body) throw new Error(`Modell-Download fehlgeschlagen (HTTP ${response.status}).`);

  const bytes = new Uint8Array(modelSize);
  const reader = response.body.getReader();
  let received = 0;
  let lastPercent = -1;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (received + value.length > modelSize) throw new Error('Unerwartete Modellgrösse.');
      bytes.set(value, received);
      received += value.length;
      const percent = Math.floor(100 * received / modelSize);
      if (percent !== lastPercent) {
        report(`HT-Demucs wird geladen … ${percent} %`, percent);
        lastPercent = percent;
      }
    }
  } finally {
    await reader.cancel();
  }
  if (received !== modelSize) throw new Error('Der Modell-Download ist unvollständig.');
  report('Modell-Prüfsumme wird geprüft …');
  return verifyModel(bytes);
}

async function prepare() {
  if (session) return;
  report('ONNX-Laufzeit wird geladen …');
  try {
    ort = await import(runtime + 'ort.wasm.min.mjs');
  } catch {
    throw new Error('ONNX-Laufzeit konnte nicht geladen werden.');
  }
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = runtime;
  const bytes = await modelBytes();

  report('ONNX-Modell wird initialisiert …');
  // Graph optimization exhausts the WASM heap with this HT-Demucs export.
  session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'disabled',
    enableCpuMemArena: false,
    enableMemPattern: false
  });
  if (session.inputNames.join() !== 'mix' || session.outputNames.join() !== 'stems') {
    throw new Error('Die HT-Demucs-Modellschnittstelle stimmt nicht.');
  }
}

async function infer(input) {
  const mix = new ort.Tensor('float32', input, [1, 2, segmentSamples]);
  const { stems } = await session.run({ mix });
  if (stems.type !== 'float32' || stems.dims.join() !== `1,4,2,${segmentSamples}`) {
    throw new Error('Unerwartete Dimensionen der HT-Demucs-Ausgabe.');
  }
  return stems.data;
}

self.onmessage = async ({ data }) => {
  try {
    if (data?.action !== 'prepare' && data?.action !== 'run') throw new Error('Unbekannter Audioauftrag.');
    await prepare();
    if (data.action === 'prepare') {
      self.postMessage({ ready: true });
      return;
    }
    const stems = await separate(data.channels, infer, (index, total) => {
      report(`Trennung läuft · Abschnitt ${index} von ${total} …`, 100 * (index - 1) / total);
    });
    report('WAV-Dateien werden kodiert …');
    const scale = peakScale(stems);
    const provenance = { ...localModel, created: new Date().toISOString() };
    const wavs = stems.map(channels => encodeWav(channels, scale, provenance));
    self.postMessage({ wavs, scale }, wavs);
  } catch (error) {
    self.postMessage({ error: error?.message || String(error) });
  }
};
