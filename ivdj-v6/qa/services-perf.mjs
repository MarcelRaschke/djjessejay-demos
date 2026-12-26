// SPDX-License-Identifier: MIT
// Benchmarks benign requests against a fresh local test fixture only.
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {setTimeout as wait} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {arch, platform, release} from 'node:os';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createIVDJServer} from '../services/server.mjs';
import {passwordRecord} from '../services/accounts.mjs';

const require = createRequire(new URL('../services/package.json', import.meta.url));
const {WebSocket} = require('ws');
const mode = process.argv[2] ?? '--smoke';
// --while-file <pfad>: Dauerlast, solange die Datei existiert (gate/perf). Proxy- und
// Relay-Clients laufen unabhaengig voneinander und gleichmaessig getaktet weiter.
const sustainedFile = mode === '--while-file' ? process.argv[3] : null;
if (!(['--smoke', '--full'].includes(mode) && process.argv.length === 3 || process.argv.length === 2) &&
    !(mode === '--while-file' && sustainedFile && process.argv.length === 4)) {
  throw new Error('Aufruf: node ivdj-v6/qa/services-perf.mjs [--smoke|--full|--while-file <pfad>]');
}
const sustained = sustainedFile !== null;
const full = mode === '--full' || sustained;
const clientCount = full ? 16 : 4;
const roomCount = full ? 4 : 2;
const proxyCount = full ? 8 : 2;
const proxyEach = full ? 125 : 8;
const relayEach = full ? 63 : 5;
const origin = 'http://localhost:8080';
const password = 'Local bench fixture only / not a credential';
const model = 'example-model';
const record = await passwordRecord(password);
const accounts = Object.fromEntries(Array.from({length:clientCount}, (_, i) => [
  'bench' + i, {...record, rooms:{['demo' + (i % roomCount)]:'editor'}},
]));
let calls = 0;
const {server, close} = createIVDJServer({
  origin, accounts, provider: async () => { calls++; return 'fixture output'; },
  aiLimit: 1500, models: [model],
});
const sockets = [];
const timeout = 5000;

function percentiles(values) {
  assert(values.length > 0, 'Keine Stichprobe');
  const sorted = values.toSorted((a,b) => a - b);
  const pick = (p) => +sorted[Math.ceil(sorted.length * p) - 1].toFixed(2);
  return {samples: sorted.length, p95Ms: pick(.95), p99Ms: pick(.99)};
}

function snapshot(ws, predicate, action) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      clearTimeout(timer);
      ws.off('message', read);
      ws.off('close', failure);
      ws.off('error', failure);
    }
    function failure() {
      cleanup();
      reject(new Error('Kein erwarteter Snapshot vom lokalen Relay'));
    }
    function read(raw) {
      try {
        const data = JSON.parse(raw.toString());
        if (data.type === 'snapshot' && predicate(data)) {
          cleanup();
          resolve(data);
        }
      } catch (error) {
        cleanup();
        reject(error);
      }
    }
    const timer = setTimeout(failure, timeout);
    ws.on('message', read);
    ws.on('close', failure);
    ws.on('error', failure);
    if (action) {
      try { action(); } catch (error) { cleanup(); reject(error); }
    }
  });
}

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const clients = [];
  for (let i = 0; i < clientCount; i++) {
    const login = await fetch(base + '/api/ivdj/session', {
      method:'POST', headers:{origin, 'content-type':'application/json'},
      body:JSON.stringify({username:'bench'+i, password}),
      signal:AbortSignal.timeout(timeout),
    });
    await login.arrayBuffer();
    assert(login.ok, 'Lokale Fixture-Anmeldung: ' + login.status);
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    assert(cookie, 'Session-Cookie fehlt');
    clients.push(cookie);
  }
  const hardStop = performance.now() + 3 * 60 * 60 * 1000;
  const running = (n, limit) => sustained ? existsSync(sustainedFile) && performance.now() < hardStop : n < limit;
  const starts = {proxy: [], relay: []};
  async function proxy(cookie) {
    const values = [];
    for (let i = 0; running(i, proxyEach); i++) {
      // Dauerlast: 5 Anfragen/s je Client, unter dem Fixture-Limit von 1500/min.
      if (sustained) await wait(200);
      const started = performance.now();
      starts.proxy.push(started);
      const response = await fetch(base + '/api/ivdj/ai', {
        method:'POST', headers:{origin, cookie, 'content-type':'application/json'},
        body:JSON.stringify({prompt:'Local deterministic performance fixture', model}),
        signal:AbortSignal.timeout(timeout),
      });
      await response.json();
      assert(response.ok, 'Proxy-Status: ' + response.status);
      values.push(performance.now() - started);
    }
    return values;
  }
  async function relay(cookie, i) {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/ivdj/collab/demo' + (i % roomCount),
                             {headers:{Origin:origin, Cookie:cookie}, handshakeTimeout:timeout});
    sockets.push(ws);
    const initial = await snapshot(ws, (data) => data.role === 'editor');
    let last = initial.version;
    const values = [];
    const key = 'benchGain' + i;
    for (let n = 0; running(n, relayEach); n++) {
      // Two paced benign updates per second, below the fixture's normal per-client quota.
      await wait(500);
      const started = performance.now();
      starts.relay.push(started);
      const ack = await snapshot(ws, (data) => data.version > last && data.values?.[key] === n,
                                 () => ws.send(JSON.stringify({op:'set', key, value:n})));
      last = ack.version;
      values.push(performance.now() - started);
    }
    return values;
  }
  const [proxyMeasurements, relayMeasurements] = await Promise.all([
    Promise.all(clients.slice(0, proxyCount).map(proxy)),
    Promise.all(clients.map(relay)),
  ]);
  assert.equal(calls, sustained ? proxyMeasurements.flat().length : proxyCount * proxyEach,
               'Fixture-Provider-Anzahl passt nicht');
  const px = percentiles(proxyMeasurements.flat());
  const rx = percentiles(relayMeasurements.flat());
  // Groesste Luecke zwischen zwei Anfragestarts: belegt, dass die Last ununterbrochen lief.
  const maxGap = list => +list.toSorted((a, b) => a - b).reduce((gap, t, i, all) =>
    i ? Math.max(gap, t - all[i - 1]) : 0, 0).toFixed(2);
  const continuity = {proxyMaxGapMs: maxGap(starts.proxy), relayMaxGapMs: maxGap(starts.relay),
                      proxyRequests: starts.proxy.length, relayUpdates: starts.relay.length};
  const pass = px.p95Ms <= 150 && px.p99Ms <= 300 && rx.p95Ms <= 100 && rx.p99Ms <= 200 &&
    (!sustained || continuity.proxyMaxGapMs <= 1000 && continuity.relayMaxGapMs <= 1000);
  console.log(JSON.stringify({
    mode, fixture: 'in-process; no external provider', node:process.version, arch:arch(),
    platform:platform(), kernel:release(), proxyClients:proxyCount,
    relayClients:clientCount, relayRooms:roomCount, proxy:px, relay:rx, continuity, pass,
    phase55Accepted:false,
  }, null, 2));
  process.exitCode = pass ? 0 : 1;
} finally {
  for (const socket of sockets) socket.terminate();
  await close();
}
