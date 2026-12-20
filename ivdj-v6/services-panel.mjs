// SPDX-License-Identifier: MIT
import { getConsent, setConsent, exportLocal, eraseLocal } from './privacy/data.mjs';

let relay = null;
let syncReady = false;
let syncEpoch = 0;
let app = null;
let sentVersion = -1;
const localRevocations = new Set();
const by = id => document.getElementById(id);
const api = () => {
  if (!window.IVDJServices) throw new Error('Dienst nicht verfügbar');
  return window.IVDJServices;
};
const optIn = name => !localRevocations.has(name) && getConsent(window.localStorage, name);
const opt = (name, value, stop) => setConsent(window.localStorage, name, value, stop);
const status = message => { by('ivdj-service-status').textContent = message; };
let pending = false;
const busy = fn => async event => {
  event?.preventDefault();
  if (pending) return;
  pending = true;
  status('Bitte warten …');
  try { await fn(); } catch { status('Aktion nicht bestätigt. Prüfe Anmeldung, Dienst oder Verbindung.'); }
  finally { pending = false; }
};
const listen = (id, fn, event = 'click') => by(id).addEventListener(event, busy(fn));
const closeRelay = () => {
  relay?.close();
  relay = null;
  sentVersion = -1;
  by('ivdj-room-send').disabled = true;
        by('ivdj-room-publish').disabled = true;
};
const stopSync = async () => {
  syncEpoch++;
  syncReady = false;
  syncStatus('Nicht angemeldet.');
  await api().disableSync();
};
function syncStatus(message) { if (by('ivdj-sync-state')) by('ivdj-sync-state').textContent = message; }
function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const revisionOf = item => Number.isInteger(item?.revision) ? item.revision : 0;

async function sharePattern(pattern) {
  if (!syncReady || !optIn('sync')) return false;
  // Do not include recordings, hardware mappings or arbitrary imported metadata.
  const { id, name, genre, bpm, steps, swing, grid } = pattern;
  const payload = { id, name, genre, bpm, steps, swing, grid };
  const attempt = syncEpoch;
  await api().syncWrite({ id, revision: 0, payload });
  if (attempt !== syncEpoch || !optIn('sync')) return false;
  syncStatus('Neues Pattern bestätigt.');
  return true;
}
async function removePattern(id) {
  if (!syncReady || !optIn('sync')) return false;
  const attempt = syncEpoch;
  const records = await api().syncList();
  if (attempt !== syncEpoch || !optIn('sync')) return false;
  const item = records.find(record => record.id === id);
  if (!item) return false;
  await api().syncDelete({ id, revision: revisionOf(item) });
  if (attempt !== syncEpoch || !optIn('sync')) return false;
  syncStatus('Cloud-Pattern gelöscht.');
  return true;
}

window.IVDJIntegrations = {
  async generate(text) {
    if (!optIn('proxy')) throw new Error('KI-Dienst zuerst ausdrücklich einschalten.');
    return api().generate({ prompt: text });
  },
  setApp(adapter) { app = adapter; },
  sharePattern, removePattern,
  syncFailure() { syncStatus('Nur lokal geändert. Cloud-Aktion nicht bestätigt.'); },
  open() {
    by('ivdj-consent-proxy').checked = optIn('proxy');
    by('ivdj-consent-relay').checked = optIn('relay');
    by('ivdj-consent-sync').checked = optIn('sync');
    const panel = by('ivdj-services');
    if (!panel.open) panel.showModal();
  },
  close() { by('ivdj-services').close(); }
};

function bind() {
  if (!by('ivdj-services')) return;
  listen('ivdj-service-close', () => window.IVDJIntegrations.close());
  listen('ivdj-service-login', async () => {
    const username = by('ivdj-service-user').value.trim();
    const pass = by('ivdj-service-password');
    try {
      const session = await api().login({username,password:pass.value});
      if (!session?.username) throw new Error('Anmeldung nicht bestätigt');
      status('Anmeldung am lokalen iVDJ-Dienst bestätigt.');
    } finally { pass.value = ''; }
  }, 'submit');
  listen('ivdj-service-logout', async () => {
    closeRelay();
    await api().logout();
    status('Vom lokalen iVDJ-Dienst abgemeldet.');
  });
  for (const [type, stop] of [['proxy', () => api().cancelAI?.()], ['relay', closeRelay], ['sync', stopSync]]) {
    const box = by('ivdj-consent-' + type);
    // Consent changes must never wait behind a pending service operation.
    box.addEventListener('change', async () => {
      const granted = box.checked;
      if (!granted) localRevocations.add(type);
      try {
        await opt(type, granted, stop);
        if (granted && box.checked) localRevocations.delete(type);
        if (box.checked === granted) status(granted ? 'Erlaubt. Noch keine Aktion gestartet.' : 'Zustimmung widerrufen.');
      } catch {
        box.checked = optIn(type);
        status('Zustimmungsänderung nicht bestätigt. Prüfe die Browsereinstellungen.');
      }
    });
  }

  listen('ivdj-room-join', async () => {
    if (!optIn('relay')) { status('Relay zuerst erlauben.'); return; }
    const room = by('ivdj-room-name').value.trim();
    if (!room) { status('Raum-ID fehlt.'); return; }
    closeRelay();
    relay = api().collaborate({
      room,
      onStatus(state) {
        by('ivdj-room-send').disabled = true;
        by('ivdj-room-publish').disabled = true;
        sentVersion = -1;
        by('ivdj-room-state').textContent = state === 'open' ? 'Verbunden. Warte auf Zustand …' : 'Keine bestätigte Verbindung.';
      },
      onSnapshot(snapshot) {
        if (!Number.isSafeInteger(snapshot.version) || snapshot.version < sentVersion) return;
        sentVersion = snapshot.version;
        const bpm = snapshot.values?.bpm;
        if (Number.isInteger(bpm) && bpm >= 60 && bpm <= 180) {
          by('ivdj-room-bpm').value = bpm;
          app?.setTempo(bpm);
        }
        const pattern = snapshot.values?.pattern;
        const rejectedPattern = typeof pattern === 'string' && !app?.applyRoomPattern(pattern);
        const viewer = snapshot.role === 'viewer';
        by('ivdj-room-send').disabled = viewer;
        by('ivdj-room-publish').disabled = viewer;
        by('ivdj-room-state').textContent = 'Raumzustand ' + snapshot.version + (viewer ? ' · Viewer' : '') + (rejectedPattern ? ' · Pattern nicht übernommen' : '');
      },
      onError() { by('ivdj-room-state').textContent = 'Aktion nicht bestätigt.'; }
    });
    status('Verbindung angefragt. Massgebend ist der bestätigte Raumzustand.');
  }, 'submit');
  listen('ivdj-room-stop', () => { closeRelay(); by('ivdj-room-state').textContent = 'Getrennt.'; status('Raum verlassen.'); });
  listen('ivdj-room-tempo', () => {
    const tempo = by('ivdj-room-bpm').valueAsNumber;
    if (!optIn('relay') || !relay || sentVersion < 0 || !Number.isInteger(tempo) || tempo < 60 || tempo > 180) {
      status('Keine bestätigte Verbindung oder ungültiges Tempo.'); return;
    }
    relay.set('bpm', tempo);
    status('Tempo gesendet. Bestätigung erscheint im Raumzustand.');
  }, 'submit');

  listen('ivdj-room-publish', () => {
    const pattern = app?.roomPattern();
    if (!pattern || pattern.length > 4096 || !optIn('relay') || !relay || sentVersion < 0) {
      status('Kein übertragbares Pattern oder keine bestätigte Verbindung.'); return;
    }
    relay.set('pattern', pattern);
    status('Pattern gesendet. Bestätigung erscheint im Raumzustand.');
  });

  listen('ivdj-sync-connect', async () => {
    if (!optIn('sync')) { status('Cloud Sync zuerst erlauben.'); return; }
    const pass = by('ivdj-sync-password');
    const attempt = ++syncEpoch;
    try {
      await api().enableSync({
        config: {apiKey:by('ivdj-sync-key').value.trim(), projectId:by('ivdj-sync-project').value.trim()},
        email: by('ivdj-sync-email').value.trim(), password: pass.value
      });
      if (attempt !== syncEpoch || !optIn('sync')) return;
      syncReady = true;
      syncStatus('Angemeldet. Neue lokale Patterns können synchronisiert werden.');
      status('Cloud Sync angemeldet.');
    } catch (error) {
      if (attempt === syncEpoch && optIn('sync')) throw error;
    } finally { pass.value = ''; }
  }, 'submit');
  listen('ivdj-sync-list', async () => {
    if (!syncReady || !optIn('sync')) { status('Cloud Sync ist nicht angemeldet.'); return; }
    const attempt = syncEpoch;
    const records = await api().syncList();
    if (attempt !== syncEpoch || !optIn('sync')) return;
    app && await app.importSynced(records);
    status('Cloud-Patterns geprüft und neu eingelesen. Bestehende lokale IDs wurden nicht überschrieben.');
  });
  listen('ivdj-privacy-download', async () => {
    const local = await exportLocal({db:app?.db(),local:localStorage});
    download('ivdj-v6-lokale-daten.json',local); status('Lokaler Export erzeugt.');
  });
  listen('ivdj-privacy-clear', async () => {
    if (!window.confirm('Nur die lokalen iVDJ-Daten auf diesem Gerät löschen?')) { status('Nichts gelöscht.'); return; }
    await eraseLocal({db:app?.db(),local:localStorage,session:sessionStorage,stop:async () => {
      closeRelay();
      await stopSync();
      app?.quiesce();
    }});
    status('Lokale iVDJ-Daten gelöscht. Der Client startet neu.');
    setTimeout(() => window.location.reload(), 450);
  });
  listen('ivdj-privacy-download-room', async () => { download('ivdj-v6-raumdaten.json',await api().exportServiceData()); status('Dienstdaten exportiert.'); });
  listen('ivdj-privacy-clear-room', async () => {
    if (!window.confirm('Deine Daten beim lokalen Relay-Dienst löschen?')) { status('Nichts gelöscht.'); return; }
    closeRelay();
    await api().eraseServiceData();
    status('Der Relay-Dienst hat die Löschung bestätigt.');
  });
  listen('ivdj-privacy-download-sync', async () => {
    if (!syncReady || !optIn('sync')) { status('Cloud Sync ist nicht angemeldet.'); return; }
    download('ivdj-v6-sync-daten.json',await api().exportSync()); status('Cloud-Patterns exportiert.');
  });
  listen('ivdj-privacy-clear-sync', async () => {
    if (!syncReady || !optIn('sync')) { status('Cloud Sync ist nicht angemeldet.'); return; }
    if (!window.confirm('Alle Patterns deines Firebase-Kontos für iVDJ löschen?')) { status('Nichts gelöscht.'); return; }
    await api().eraseSync();
    status('Löschung der iVDJ-Patterns bestätigt. Das Firebase-Konto bleibt bestehen.');
  });
  window.addEventListener('storage', event => {
    if (event.key !== 'ivdj.v6.consent') return;
    if (!optIn('relay')) closeRelay();
    if (!optIn('proxy')) window.IVDJServices?.cancelAI?.();
    if (!optIn('sync')) void stopSync().catch(() => {});
    for (const type of ['relay', 'proxy', 'sync']) by('ivdj-consent-' + type).checked = optIn(type);
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, {once:true});
else bind();
