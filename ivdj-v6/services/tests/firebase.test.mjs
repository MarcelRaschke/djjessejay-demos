// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import * as app from 'firebase/app';
import * as auth from 'firebase/auth';
import * as store from 'firebase/firestore';
import {createSyncClient} from '../../service-sync.mjs';

const projectId='demo-ivdj';
const config={apiKey:'firebase-emulator-fixture',projectId};
const emulators={auth:'http://127.0.0.1:9099',firestore:{host:'127.0.0.1',port:8081}};
const testEmail='sync-fixture@example.invalid';
const testPassword='fixture-passphrase-only';

test('anonymous or another UID cannot read, list, write or remove a pattern; stale revision rejected',async t=>{
  const env=await initializeTestEnvironment({projectId,firestore:{
    host:'127.0.0.1',port:8081,rules:await readFile(new URL('../firestore.rules',import.meta.url),'utf8')
  }});
  t.after(()=>env.cleanup());
  await env.clearFirestore();
  const owner=env.authenticatedContext('uid1').firestore();
  const other=env.authenticatedContext('uid2').firestore();
  const anonymous=env.unauthenticatedContext().firestore();
  const row={revision:1,payload:'{"name":"Normal pattern"}',deleted:false};
  const own=store.doc(owner,'users','uid1','patterns','p1');
  await assertSucceeds(store.setDoc(own,row));
  await assertFails(store.setDoc(own,row));
  await assertSucceeds(store.setDoc(own,{...row,revision:2}));
  for (const db of [other,anonymous]) {
    const cross=store.doc(db,'users','uid1','patterns','p1');
    await assertFails(store.getDoc(cross));
    await assertFails(store.getDocs(store.collection(db,'users','uid1','patterns')));
    await assertFails(store.setDoc(cross,{...row,revision:3}));
    await assertFails(store.deleteDoc(cross));
  }
  assert.equal((await assertSucceeds(store.getDoc(own))).data().revision,2);
});

test('two opted-in devices sync with CAS, explicitly fail offline, reconnect and erase',async t=>{
  const main=app.initializeApp(config,'emulator-fixture-auth');
  const fixture=auth.initializeAuth(main,{persistence:auth.inMemoryPersistence});
  auth.connectAuthEmulator(fixture,emulators.auth,{disableWarnings:true});
  await auth.createUserWithEmailAndPassword(fixture,testEmail,testPassword);
  t.after(()=>app.deleteApp(main));
  const binding={...app,...auth,...store};
  let offline=false;
  const make=(isOnline=()=>true)=> {
    let database;
    const client=createSyncClient({isOnline,loadSDK:async()=>({...binding,initializeFirestore:(...args)=>
      database=binding.initializeFirestore(...args)})});
    t.after(()=>client.disable());
    return [client,()=>database];
  };
  const [a]=make();
  const [b,bdb]=make(()=>!offline);
  const options={config,email:testEmail,password:testPassword,emulators};
  assert.equal(await a.enable(options).then(x=>x.uid),await b.enable(options).then(x=>x.uid));
  const record={id:'flight',revision:0,payload:{title:'First'}};
  assert.equal((await a.write(record)).revision,1);
  assert.deepEqual(await b.list(),[{...record,revision:1}]);
  const [first,second]=await Promise.allSettled([
    a.write({...record,revision:1,payload:{title:'Device A'}}),
    b.write({...record,revision:1,payload:{title:'Device B'}})
  ]);
  const [success,conflict]=[first,second].sort((x,y)=>x.status.localeCompare(y.status));
  assert.equal(success.status,'fulfilled');
  assert.equal(conflict.reason.message,'sync_revision_conflict');
  assert.equal(success.value.revision,2);
  await store.disableNetwork(bdb());
  offline=true;
  await assert.rejects(b.write({...record,revision:2}),/sync_offline/);
  await store.enableNetwork(bdb());
  offline=false;
  assert.equal((await b.write({...record,revision:2})).revision,3);
  assert.equal((await a.remove({id:'flight',revision:3})).revision,4);
  assert.deepEqual(await b.list(),[]);
  assert.equal((await b.list({includeDeleted:true}))[0].revision,4);
  assert.equal((await a.erase()).removed,1);
  assert.deepEqual(await b.list({includeDeleted:true}),[]);
  await a.disable();
  await assert.rejects(a.list(),/sync_disabled/);
});
