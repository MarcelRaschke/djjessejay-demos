// SPDX-License-Identifier: MIT
const publicKeys = Object.freeze([
  'remixPresets', 'phase34Setlist', 'collaborationWorkspaces',
  'collaborationVersions', 'collaborationActivityLog'
]);
const privateKeys = Object.freeze([
  'anthropicApiKey', 'claudeApiKey', 'firebaseApiKey', 'firebaseAuthDomain',
  'firebaseProjectId', 'cloudSyncEnabled', 'ivdj.v6.consent'
]);
const sessionKeys = Object.freeze(['spotify_auth_token', 'appleMusic_auth_token', 'youtube_auth_token']);
const stores = Object.freeze(['patterns', 'automation']);
const types = Object.freeze(['sync', 'proxy', 'relay']);
const consentKey = 'ivdj.v6.consent';

// Never enumerate or clear unrelated data on a shared origin.
export function getConsent(storage, service) {
  if (!types.includes(service)) return false;
  try { return JSON.parse(storage.getItem(consentKey) ?? '{}')[service] === true; }
  catch { return false; }
}

export async function setConsent(storage, service, granted, stop = () => {}) {
  if (!types.includes(service) || typeof granted !== 'boolean') throw new TypeError('Unknown consent choice');
  const flags = Object.fromEntries(types.map(type => [type, getConsent(storage, type)]));
  flags[service] = granted;
  if (!granted) {
    try { storage.setItem(consentKey, JSON.stringify(flags)); }
    finally { await stop(); }
  } else {
    storage.setItem(consentKey, JSON.stringify(flags));
  }
}

function transaction(db, mode, operation) {
  if (!db || stores.some(name => !db.objectStoreNames.contains(name))) {
    return Promise.reject(new Error('Local iVDJ database unavailable'));
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const values = {};
    tx.oncomplete = () => resolve(values);
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Local iVDJ data operation failed'));
    for (const name of stores) {
      const request = tx.objectStore(name)[operation]();
      request.onsuccess = () => { values[name] = request.result; };
    }
  });
}

export async function exportLocal({ db, local }) {
  const records = await transaction(db, 'readonly', 'getAll');
  const settings = {};
  for (const name of publicKeys) {
    const value = local.getItem(name);
    if (value !== null) {
      try { settings[name] = JSON.parse(value); }
      catch { settings[name] = value; }
    }
  }
  return { schemaVersion: 1, scope: 'ivdj-v6-local', records, settings };
}

export async function eraseLocal({ db, local, session, stop = () => {} }) {
  await stop(); // Do not delete if a source can still repopulate the stores.
  await transaction(db, 'readwrite', 'clear'); // Both stores clear atomically.
  for (const name of [...publicKeys, ...privateKeys]) local.removeItem(name);
  for (const name of sessionKeys) session.removeItem(name);
}
