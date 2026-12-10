const get = id => document.getElementById('mx-' + id);
const decks = ['a', 'b'].map(id => ({
  audio: get(id),
  file: get('file-' + id),
  label: id.toUpperCase(),
  url: null
}));
const deckB = decks[1].audio;
const canvas = get('viz');
const graphics = canvas.getContext('2d');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let context;
let analyser;
let spectrum;
let animation;

function status(message) {
  get('status').textContent = message;
}

function crossfade() {
  if (!context) return;
  const angle = Number(get('cross').value) / 100 * Math.PI / 2;
  const gains = [Math.cos(angle), Math.sin(angle)];
  decks.forEach((deck, index) => {
    deck.gain.gain.setTargetAtTime(0.65 * gains[index], context.currentTime, 0.01);
  });
}

function drawSpectrum() {
  animation = null;
  graphics.clearRect(0, 0, canvas.width, canvas.height);
  if (motion.matches || decks.every(deck => deck.audio.paused)) return;
  analyser.getByteFrequencyData(spectrum);
  const width = canvas.width / 64;
  graphics.fillStyle = '#50e3ed';
  for (let index = 0; index < 64; index++) {
    const height = spectrum[index] / 255 * canvas.height;
    graphics.fillRect(index * width, canvas.height - height, width - 2, height);
  }
  animation = requestAnimationFrame(drawSpectrum);
}

async function startAudio() {
  if (!context) {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    context = new AudioEngine();
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    spectrum = new Uint8Array(analyser.frequencyBinCount);
    analyser.connect(context.destination);
    decks.forEach(deck => {
      deck.gain = context.createGain();
      context.createMediaElementSource(deck.audio).connect(deck.gain);
      deck.gain.connect(analyser);
    });
    crossfade();
  }
  await context.resume();
  if (!animation) drawSpectrum();
}

function setNudgeEnabled(enabled) {
  get('back').disabled = !enabled;
  get('forward').disabled = !enabled;
}

for (const deck of decks) {
  deck.file.addEventListener('change', () => {
    const file = deck.file.files[0];
    if (!file) return;
    deck.audio.pause();
    if (deck.url) URL.revokeObjectURL(deck.url);
    if (deck.audio === deckB) setNudgeEnabled(false);
    deck.url = URL.createObjectURL(file);
    deck.audio.src = deck.url;
    deck.audio.defaultPlaybackRate = 1;
    deck.audio.playbackRate = 1;
    deck.audio.load();
    status(`Deck ${deck.label} geladen · ${file.name}`);
  });
  deck.audio.addEventListener('play', () => {
    startAudio().catch(error => status('Wiedergabe fehlgeschlagen · ' + error.message));
  });
  deck.audio.addEventListener('error', () => {
    if (deck.audio === deckB) setNudgeEnabled(false);
    status(`Deck ${deck.label} kann diese Datei nicht wiedergeben.`);
  });
}
deckB.addEventListener('loadedmetadata', () => setNudgeEnabled(Number.isFinite(deckB.duration)));

get('cross').addEventListener('input', crossfade);
get('sync').addEventListener('click', () => {
  const a = get('bpm-a').valueAsNumber;
  const b = get('bpm-b').valueAsNumber;
  if (![a, b].every(value => value >= 40 && value <= 240)) {
    status('Gib für beide Decks Werte von 40 bis 240 BPM ein.');
    return;
  }
  const rate = a / b;
  if (rate < 0.5 || rate > 2) {
    status('Das unterstützte Tempoverhältnis liegt zwischen 50 und 200 %.');
    return;
  }
  deckB.defaultPlaybackRate = rate;
  deckB.playbackRate = rate;
  status(`Deck B · ${(rate * 100).toLocaleString('de-CH', { maximumFractionDigits: 1 })} % Tempo. Beatphase bei Bedarf mit ±20 ms ausrichten.`);
});

for (const [id, seconds] of [['back', -0.02], ['forward', 0.02]]) {
  get(id).addEventListener('click', () => {
    deckB.currentTime = Math.max(0, Math.min(deckB.duration, deckB.currentTime + seconds));
  });
}

motion.addEventListener('change', () => {
  if (analyser && !animation) drawSpectrum();
});
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  decks.forEach(deck => {
    if (deck.url) URL.revokeObjectURL(deck.url);
  });
});
