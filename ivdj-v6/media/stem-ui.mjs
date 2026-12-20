// SPDX-License-Identifier: MIT
import { maxSeconds, sampleRate, stemNames } from './stem-core.mjs';

const byId = id => document.getElementById('real-stem-' + id);
const filePicker = byId('file');
const loadButton = byId('load');
const runButton = byId('run');
const cancelButton = document.createElement('button');
cancelButton.type = 'button';
cancelButton.id = 'real-stem-cancel';
cancelButton.textContent = 'Abbrechen';
runButton.after(cancelButton);
const status = byId('status');
const progress = document.createElement('progress');
progress.id = 'real-stem-progress';
progress.max = 100;
progress.hidden = true;
progress.setAttribute('aria-label', 'Fortschritt der STEM-Trennung');
status.after(progress);
const results = byId('results');
let worker;
let currentJob;
let loaded = false;
let downloads = [];

function showStatus(message, percent = null) {
  status.textContent = message;
  progress.hidden = percent === null;
  if (percent !== null) progress.value = percent;
}

function clearResults() {
  results.replaceChildren();
  downloads.forEach(url => URL.revokeObjectURL(url));
  downloads = [];
}

function updateControls() {
  filePicker.disabled = Boolean(currentJob);
  loadButton.disabled = Boolean(currentJob) || loaded;
  runButton.disabled = Boolean(currentJob) || !filePicker.files.length;
  cancelButton.hidden = !currentJob;
}

function finish(message, reset = false) {
  if (currentJob) clearTimeout(currentJob.timeout);
  currentJob = null;
  if (reset) {
    worker?.terminate();
    worker = null;
    loaded = false;
  }
  showStatus(message);
  updateControls();
}

function showResults(wavs, scale, name) {
  const title = name.replace(/\.[^.]+$/, '');
  wavs.forEach((wav, index) => {
    const label = stemNames[index];
    const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    downloads.push(url);

    const row = document.createElement('div');
    const heading = document.createElement('strong');
    const preview = document.createElement('audio');
    const download = document.createElement('a');
    heading.textContent = label + ' · KI-getrennt (HT-Demucs, lokal)';
    preview.controls = true;
    preview.preload = 'metadata';
    preview.src = url;
    preview.setAttribute('aria-label', label + ' anhören');
    download.href = url;
    download.download = title + '-' + label.toLowerCase() + '.wav';
    download.textContent = 'WAV laden';
    row.append(heading, preview, download);
    results.append(row);
  });
  const suffix = scale < 1 ? ' Gemeinsame Pegelabsenkung gegen Clipping.' : '';
  finish('Vier Stems bereit · 44,1 kHz · 24 Bit · Stereo.' + suffix);
}

function getWorker() {
  if (worker) return worker;
  const source = new Worker(new URL('./stem-worker.mjs', import.meta.url), { type: 'module' });
  worker = source;
  source.onmessage = ({ data }) => {
    if (worker !== source || !currentJob) return;
    if (data.error) {
      finish('STEM-Trennung fehlgeschlagen · ' + data.error, true);
    } else if (data.status) {
      showStatus(data.status, data.progress);
    } else if (data.ready) {
      loaded = true;
      finish('Modell bereit. Wähle einen Audioausschnitt.');
    } else if (data.wavs) {
      loaded = true;
      showResults(data.wavs, data.scale, currentJob.name);
    }
  };
  source.onerror = event => {
    event.preventDefault();
    if (worker !== source) return;
    finish('Der Audio-Worker wurde beendet. Die Trennung kann erneut gestartet werden.', true);
  };
  return worker;
}

async function decode(file) {
  if (file.size > 32 * 1024 * 1024) throw new Error('Datei zu gross. Verwende einen Ausschnitt bis 32 MiB.');
  let decoded;
  try {
    const context = new OfflineAudioContext(2, 1, sampleRate);
    decoded = await context.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error('Die Datei konnte nicht als Audio gelesen werden.');
  }
  if (decoded.duration > maxSeconds) throw new Error(`Verwende einen Ausschnitt von höchstens ${maxSeconds} Sekunden.`);
  if (decoded.numberOfChannels > 2) throw new Error('Verwende eine Mono- oder Stereo-Datei.');
  return [decoded.getChannelData(0).slice(), decoded.getChannelData(decoded.numberOfChannels - 1).slice()];
}

async function start(action) {
  if (currentJob) return;
  const file = filePicker.files[0];
  const job = { name: file?.name, timeout: setTimeout(() => {
    finish('Zeitlimit erreicht. Starte die Verarbeitung bei Bedarf erneut.', true);
  }, 5 * 60 * 1000) };
  currentJob = job;
  updateControls();
  try {
    if (!isSecureContext || !window.Worker || !window.WebAssembly) {
      throw new Error('Die Trennung benötigt einen aktuellen Browser und HTTPS oder localhost.');
    }
    if (!globalThis.crypto?.subtle) throw new Error('Prüfung des Modells ist in diesem Kontext nicht möglich.');
    if (action === 'prepare') {
      showStatus('Audio-Worker wird gestartet …');
      getWorker().postMessage({ action });
      return;
    }
    clearResults();
    showStatus('Audiodatei wird gelesen …');
    const channels = await decode(file);
    if (currentJob !== job) return;
    showStatus('Audio-Worker wird gestartet …');
    getWorker().postMessage({ action, channels }, channels.map(channel => channel.buffer));
  } catch (error) {
    if (currentJob === job) finish(error.message);
  }
}

loadButton.addEventListener('click', () => start('prepare'));
runButton.addEventListener('click', () => start('run'));
cancelButton.addEventListener('click', () => finish('Abgebrochen. Du kannst die Trennung erneut starten.', true));
filePicker.addEventListener('change', () => {
  if (currentJob) return;
  clearResults();
  showStatus(loaded ? 'Modell bereit.' : 'Modell wird beim Start geladen.');
  updateControls();
});
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  worker?.terminate();
  clearResults();
});
updateControls();
