// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { getConsent, setConsent, exportLocal, eraseLocal } from './data.mjs';

function storage(values = {}) {
  const map = new Map(Object.entries(values));
  return {
    getItem: k => map.get(k) ?? null, removeItem: k => map.delete(k),
    setItem: (k, v) => map.set(k, v)
  };
}
function fixture({ abort = false } = {}) {
  const records = { patterns: [{ id: 'pattern1' }], automation: [{ id: 'current' }], unrelated: ['keep'] };
  const db = {
    objectStoreNames: { contains: k => Object.hasOwn(records, k) },
    transaction(names, mode) {
      assert.deepEqual([...names], ['patterns', 'automation']);
      const requests = [];
      const tx = {
        objectStore(name) {
          const call = operation => {
            const req = {};
            requests.push([name, operation, req]);
            return req;
          };
          return { getAll: () => call('read'), clear: () => call('clear') };
        }
      };
      queueMicrotask(() => {
        if (abort) { tx.onabort(); return; }
        for (const [name, operation, req] of requests) {
          assert.equal(mode, operation === 'read' ? 'readonly' : 'readwrite');
          if (operation === 'clear') records[name] = [];
          else req.result = structuredClone(records[name]);
          req.onsuccess();
        }
        tx.oncomplete();
      });
      return tx;
    }
  };
  const local = storage({ remixPresets: '[1]', otherApp: 'keep', anthropicApiKey: 'not-an-export-field' });
  const session = storage({ spotify_auth_token: 'not-an-export-field', otherApp: 'keep' });
  return { records, db, local, session };
}

test('consent is separate, explicit and revocable', async () => {
  const local = storage({ 'ivdj.v6.consent': 'invalid' });
  assert.equal(getConsent(local, 'sync'), false);
  await setConsent(local, 'relay', true);
  assert.equal(getConsent(local, 'relay'), true);
  assert.equal(getConsent(local, 'sync'), false);
  await setConsent(local, 'relay', false, () => assert.equal(getConsent(local, 'relay'), false));
  await assert.rejects(setConsent(local, '__proto__', true));
  await assert.rejects(setConsent(local, 'relay', 'true'));
});

test('exports own app data without stored service credentials or sibling data', async () => {
  const f = fixture();
  assert.deepEqual(await exportLocal(f), {
    schemaVersion: 1, scope: 'ivdj-v6-local',
    records: { patterns: [{ id: 'pattern1' }], automation: [{ id: 'current' }] },
    settings: { remixPresets: [1] }
  });
});

test('erase clears only iVDJ, after stopping active writers', async () => {
  const f = fixture();
  await eraseLocal({ ...f, stop() { assert.equal(f.records.patterns.length, 1); } });
  assert.deepEqual(f.records, { patterns: [], automation: [], unrelated: ['keep'] });
  assert.equal(f.session.getItem('spotify_auth_token'), null);
  assert.equal(f.local.getItem('anthropicApiKey'), null);
  assert.equal(f.session.getItem('otherApp'), 'keep');
  assert.equal(f.local.getItem('otherApp'), 'keep');
});

test('failed writer shutdown or DB transaction cannot report success or clear settings', async () => {
  const f = fixture();
  await assert.rejects(eraseLocal({ ...f, stop() { throw new Error('busy'); } }), /busy/);
  assert.equal(f.records.patterns.length, 1);
  const broken = fixture({ abort: true });
  await assert.rejects(exportLocal(broken));
  await assert.rejects(eraseLocal(broken));
  assert.equal(broken.local.getItem('remixPresets'), '[1]');
});
