// SPDX-License-Identifier: MIT
// Nothing in this module runs a network operation until enable().
const VERSION = '13.5.1';
const sdkBase = 'https://www.gstatic.com/firebasejs/' + VERSION + '/';
async function loadPinnedFirebase() {
  const [app, auth, store] = await Promise.all([
    import(sdkBase + 'firebase-app.js'),
    import(sdkBase + 'firebase-auth.js'),
    import(sdkBase + 'firebase-firestore.js')
  ]);
  return {...app, ...auth, ...store};
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const projectPattern = /^[a-z][a-z0-9-]{4,29}$/;
const loopback = new Set(['localhost','127.0.0.1']);
let appSerial = 0;

function validate({config, email, password, emulators} = {}) {
  if (!config || !projectPattern.test(config.projectId) ||
    typeof config.apiKey !== 'string' || !/^[A-Za-z0-9_-]{4,150}$/.test(config.apiKey) ||
    typeof email !== 'string' || email.length > 254 || !email.includes('@') ||
    typeof password !== 'string' || password.length < 6 || password.length > 512) {
    throw new Error('sync_configuration_invalid');
  }
  const demo = config.projectId.startsWith('demo-');
  let targets;
  if (emulators) {
    let url;
    try { url = new URL(emulators.auth); } catch { throw new Error('sync_emulator_invalid'); }
    const {host,port} = emulators.firestore ?? {};
    if (!demo || !loopback.has(url.hostname) || url.protocol !== 'http:' || url.href !== url.origin+'/' ||
        !loopback.has(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('sync_emulator_invalid');
    }
    targets = {auth:url.origin, host, port};
  } else if (demo) {
    throw new Error('sync_emulator_required');
  }
  // Intentionally ignore supplied authDomain, databaseURL, SDK source or other host overrides.
  return {projectId:config.projectId,apiKey:config.apiKey,targets,email,password};
}

function readRecord(snap, includeDeleted = false) {
  if (!snap.exists()) return undefined;
  const record = snap.data();
  if (!Number.isSafeInteger(record.revision) || record.revision < 1 || typeof record.payload !== 'string' ||
    typeof record.deleted !== 'boolean') throw new Error('sync_record_invalid');
  if (record.deleted && !includeDeleted) return undefined;
  return {id:snap.id,revision:record.revision,payload:JSON.parse(record.payload),deleted:record.deleted};
}

function revisionError(current) {
  return Object.assign(new Error('sync_revision_conflict'),{current});
}

export function createSyncClient({ loadSDK = loadPinnedFirebase, isOnline = () => globalThis.navigator?.onLine !== false } = {}) {
  let current;
  let epoch = 0;

  async function dispose(state) {
    if (!state) return;
    const {sdk, app, auth, db} = state;
    if (auth) await sdk.signOut(auth).catch(()=>{});
    if (db) await sdk.terminate(db).catch(()=>{});
    await sdk.deleteApp(app).catch(()=>{});
  }
  async function disable() {
    epoch++;
    const previous = current;
    current = undefined;
    await dispose(previous);
  }
  async function enable(options) {
    const opts = validate(options);
    const mine = ++epoch;
    const previous = current;
    current = undefined;
    await dispose(previous);
    if (mine !== epoch) throw new Error('sync_cancelled');
    const sdk = await loadSDK();
    if (mine !== epoch) throw new Error('sync_cancelled');
    const app = sdk.initializeApp({ apiKey:opts.apiKey, projectId:opts.projectId },'ivdj-sync-'+ ++appSerial);
    const pending = {sdk,app};
    try {
      pending.auth = sdk.initializeAuth(app,{persistence:sdk.inMemoryPersistence});
      pending.db = sdk.initializeFirestore(app,{localCache:sdk.memoryLocalCache()});
      if (opts.targets) {
        sdk.connectAuthEmulator(pending.auth,opts.targets.auth,{disableWarnings:true});
        sdk.connectFirestoreEmulator(pending.db,opts.targets.host,opts.targets.port);
      }
      const credential = await sdk.signInWithEmailAndPassword(pending.auth,opts.email,opts.password);
      if (mine !== epoch) throw new Error('sync_cancelled');
      pending.uid = credential.user.uid;
      current = pending;
      return {uid:pending.uid};
    } catch (err) {
      await dispose(pending);
      throw err;
    }
  }

  const active = () => {
    if (!current || current.auth.currentUser?.uid !== current.uid) throw new Error('sync_disabled');
    if (!isOnline()) throw new Error('sync_offline');
    return current;
  };
  const collection = state => state.sdk.collection(state.db,'users',state.uid,'patterns');

  async function list({includeDeleted = false} = {}) {
    const state = active();
    const data = await state.sdk.getDocsFromServer(collection(state));
    if (state !== current) throw new Error('sync_cancelled');
    return data.docs.map(doc=>readRecord(doc,includeDeleted)).filter(Boolean).map(({id,revision,payload,deleted})=>
      deleted ? {id,revision,payload,deleted} : {id,revision,payload});
  }

  async function update({id, revision, payload}, deleted = false) {
    const state = active();
    if (typeof id !== 'string' || !idPattern.test(id) || !Number.isSafeInteger(revision) || revision<0 || revision>=Number.MAX_SAFE_INTEGER ||
        (!deleted && (payload === null || typeof payload !== 'object' || Array.isArray(payload)))) throw new Error('sync_input_invalid');
    const content = JSON.stringify(deleted ? null : payload);
    if (typeof content !== 'string' || new TextEncoder().encode(content).length>32768) throw new Error('sync_payload_too_large');
    const {sdk,db} = state;
    const doc = sdk.doc(collection(state),id);
    try {
      return await sdk.runTransaction(db,async transaction=>{
        if (state !== current) throw new Error('sync_cancelled');
        const snapshot = await transaction.get(doc);
        if (state !== current) throw new Error('sync_cancelled');
        const existing = readRecord(snapshot,true);
        if ((existing?.revision ?? 0)!==revision || (deleted && (!existing || existing.deleted))) throw revisionError(existing);
        transaction.set(doc,{revision:revision+1,payload:content,deleted});
        return deleted ? {id,revision:revision+1,deleted:true} : {id,revision:revision+1,payload:JSON.parse(content)};
      });
    } catch (error) {
      // Firestore may apply the rules to the latest document before returning
      // a transaction conflict. Only translate a denial into a conflict if a
      // fresh, authorized read actually proves another revision landed.
      if (state===current && ['permission-denied','aborted'].includes(error?.code)) {
        const latest=await sdk.getDocFromServer(doc).catch(()=>undefined);
        if (state !== current) throw new Error('sync_cancelled');
        if (latest) {
          const existing=readRecord(latest,true);
          if ((existing?.revision ?? 0)!==revision) throw revisionError(existing);
        }
      }
      throw error;
    }
  }

  async function erase() {
    const state = active();
    const {sdk,db} = state;
    // Check again after deleting because additional devices can write.
    // Other devices must disable before representing account-wide erasure as final.
    let removed=0;
    for (let i=0;i<40;i++) {
      if (state !== current) throw new Error('sync_cancelled');
      const frame = await sdk.getDocsFromServer(sdk.query(collection(state),sdk.limit(300)));
      if (state !== current) throw new Error('sync_cancelled');
      if (frame.empty) return {removed};
      const batch=sdk.writeBatch(db);
      for (const doc of frame.docs) batch.delete(doc.ref);
      await batch.commit();
      removed+=frame.size;
    }
    throw new Error('sync_erase_incomplete');
  }
  return Object.freeze({enable,disable,list,write:data=>update(data),remove:data=>update(data,true),erase});
}
