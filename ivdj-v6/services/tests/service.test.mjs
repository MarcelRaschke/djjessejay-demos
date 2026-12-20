// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import WebSocket from 'ws';
import { createIVDJServer, makeAnthropicProvider } from '../server.mjs';
import { passwordRecord } from '../accounts.mjs';

const known = 'test-only passphrase long enough';
const allowed = 'example-fixed-model';
const origin = 'http://localhost:8080';

async function harness(t, opts={}) {
  const credential = await passwordRecord(known);
  const service = createIVDJServer({ origin, accounts:{
    owner:{...credential,rooms:{room1:'owner'}},
    editor:{...credential,rooms:{room1:'editor'}},
    viewer:{...credential,rooms:{room1:'viewer'}}
  }, models:[allowed], ...opts });
  t.after(()=>service.close());
  service.server.listen(0,'127.0.0.1');
  await once(service.server,'listening');
  const base='http://127.0.0.1:'+service.server.address().port;
  async function req(path,{method='GET',body,cookie,source=origin,signal}={}) {
    const headers={Origin:source};
    if(cookie) headers.Cookie=cookie;
    if(body!==undefined) headers['Content-Type']='application/json';
    return fetch(base+path,{method,headers,body:body!==undefined?JSON.stringify(body):undefined,signal});
  }
  async function login(username) {
    const response=await req('/api/ivdj/session',{method:'POST',body:{username,password:known}});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{username});
    const set=response.headers.get('set-cookie');
    assert.match(set,/\bHttpOnly\b/);
    assert.match(set,/\bSameSite=Strict\b/);
    return set.split(';')[0];
  }
  return {base,req,login};
}

function peer(base,cookie,room='room1') {
  const ws=new WebSocket(base.replace('http:','ws:')+'/api/ivdj/collab/'+room,{origin,headers:cookie?{Cookie:cookie}:{}});
  const pending=[], queued=[];
  ws.on('message',data=>{
    const record=JSON.parse(data.toString());
    const next=pending.shift();
    if(next) next(record);
    else queued.push(record);
  });
  // Assertions observe unexpected-response or next(), not unhandled error events.
  ws.on('error',()=>{});
  return {
    ws,
    next(){return queued.length ? Promise.resolve(queued.shift()) :
      new Promise((resolve,reject)=>{
        let timer;
        const listener=data=>{clearTimeout(timer);resolve(data);};
        timer=setTimeout(()=>{
          const pos=pending.indexOf(listener);
          if(pos>=0) pending.splice(pos,1);
          reject(Error('Missing relay message'));
        },3000);
        pending.push(listener);
      });
    },
    write(record){ws.send(JSON.stringify(record));}
  };
}

test('cold browser service script does not make requests or connect', async()=>{
  const source=await readFile(new URL('../../service-client.js',import.meta.url),'utf8');
  let requests=0;
  const env={window:{},fetch:()=>{requests++;},WebSocket:class{constructor(){requests++;}}};
  runInNewContext(source,env);
  assert.equal(requests,0);
  assert.equal(typeof env.window.IVDJServices.enableSync,'function');
});

test('static entrypoint accessible but private service source and account files are not routes',async t=>{
  const h=await harness(t);
  const entry=await h.req('/ivdj-v6/');
  assert.equal(entry.status,200);
  assert.match(await entry.text(),/<html/i);
  assert.equal((await h.req('/ivdj-v6/service-client.js')).status,200);
  assert.equal((await h.req('/services/server.mjs')).status,404);
  assert.equal((await h.req('/services/firebase.json')).status,404);
});

test('proxy rejects missing auth, cross-origin requests, overly long input and non-allowlisted models',async t=>{
  const calls=[];
  const h=await harness(t,{aiLimit:2,provider:async request=>{calls.push(request);return 'unused';}});
  // Use the separate test below for credentials/provider wiring; this one would
  // be meaningless if fetch were intercepted before route authorization.
  assert.equal((await h.req('/api/ivdj/ai',{method:'POST',body:{prompt:'Test only'}})).status,401);
  assert.equal((await h.req('/api/ivdj/session',{method:'POST',source:'https://other.example',body:{username:'owner',password:known}})).status,403);
  const cookie=await h.login('owner');
  assert.equal((await h.req('/api/ivdj/ai',{method:'POST',body:{prompt:'Test only',model:'outside-allowlist'},cookie})).status,403);
  assert.equal((await h.req('/api/ivdj/ai',{method:'POST',body:{prompt:'a'.repeat(16385)},cookie})).status,400);
  assert.equal(calls.length,0);
});

test('our upstream adapter holds the provider key and forwards only allowlisted input; rate limit works',async t=>{
  const calls=[];
  const mock=makeAnthropicProvider('fixture-not-a-real-key',async (url,init)=>{
    calls.push({url,headers:init.headers,data:JSON.parse(init.body),redirect:init.redirect});
    return Response.json({content:[{type:'text',text:'Fixture output'}]});
  });
  const h=await harness(t,{aiLimit:1,provider:mock});
  const cookie=await h.login('owner');
  const body={prompt:'A harmless fixture prompt',maxTokens:12};
  const response=await h.req('/api/ivdj/ai',{method:'POST',body,cookie});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{text:'Fixture output',provenance:{provider:'anthropic',model:allowed}});
  assert.equal((await h.req('/api/ivdj/ai',{method:'POST',body,cookie})).status,429);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0],{url:'https://api.anthropic.com/v1/messages',headers:{
    'content-type':'application/json','x-api-key':'fixture-not-a-real-key','anthropic-version':'2023-06-01'},
    data:{model:allowed,max_tokens:12,messages:[{role:'user',content:body.prompt}]},redirect:'error'});
});

test('logout revokes session and releases a pending provider call',async t=>{
  let abortResolve;
  let startResolve;
  const started=new Promise(r=>{startResolve=r});
  const aborted=new Promise(r=>{abortResolve=r});
  const h=await harness(t,{provider:({signal})=>new Promise((resolve,reject)=>{
    startResolve();
    signal.addEventListener('abort',()=>{abortResolve();reject(new Error('cancelled'));},{once:true});
  })});
  const cookie=await h.login('owner');
  const pending=h.req('/api/ivdj/ai',{method:'POST',body:{prompt:'Normal fixture'},cookie});
  await started;
  assert.equal((await h.req('/api/ivdj/session',{method:'DELETE',cookie})).status,200);
  await aborted;
  assert.equal((await pending).status,502);
  assert.deepEqual(await (await h.req('/api/ivdj/session',{cookie})).json(),{username:null});
});

test('two relay clients converge, reconnect refreshes state, viewer remains read-only and privacy deletes only owned values',async t=>{
  const h=await harness(t);
  const [oc,ec,vc]=await Promise.all([h.login('owner'),h.login('editor'),h.login('viewer')]);
  const owner=peer(h.base,oc), editor=peer(h.base,ec), viewer=peer(h.base,vc);
  assert.deepEqual((await owner.next()).values,{});
  assert.equal((await editor.next()).role,'editor');
  assert.equal((await viewer.next()).role,'viewer');
  owner.write({op:'set',key:'title',value:'<Intro & A>'});
  editor.write({op:'set',key:'title',value:'<Intro & B>'});
  const [a,b,v]=await Promise.all([owner,editor,viewer].map(async peer=>{
    const first=await peer.next();
    assert.equal(first.version,1);
    return peer.next();
  }));
  assert.equal(a.version,2);
  assert.deepEqual(a.values,b.values);
  assert.deepEqual(a.values,v.values);
  assert.ok(['<Intro & A>','<Intro & B>'].includes(a.values.title));
  viewer.write({op:'set',key:'title',value:'Viewer draft'});
  assert.deepEqual(await viewer.next(),{type:'error',code:'read_only'});
  editor.ws.close();
  await once(editor.ws,'close');
  const again=peer(h.base,ec);
  assert.deepEqual((await again.next()).values,a.values);
  owner.write({op:'set',key:'privateNote',value:'Temporary note'});
  await Promise.all([owner.next(),again.next(),viewer.next()]);
  const exported=await (await h.req('/api/ivdj/privacy',{cookie:oc})).json();
  assert.equal(exported.username,'owner');
  assert.equal(exported.retainedPrompts,false);
  assert.equal(exported.contributions.find(x=>x.key==='privateNote').value,'Temporary note');
  const erased=await (await h.req('/api/ivdj/privacy',{method:'DELETE',cookie:oc})).json();
  assert.equal(erased.logout,true);
  assert.equal(erased.accountConfigurationRemoved,false);
  assert.equal((await viewer.next()).values.privateNote,undefined);
  assert.equal((await h.req('/api/ivdj/privacy',{cookie:oc})).status,401);
});

test('authenticated relay handshake and room entitlement are required',async t=>{
  const h=await harness(t);
  const cookie=await h.login('viewer');
  for (const [credentials,room,expected] of [[null,'room1',401],[cookie,'otherroom',403]]) {
    const socket=peer(h.base,credentials,room).ws;
    const status=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{socket.terminate();reject(Error('Missing handshake response'));},3000);
      socket.once('unexpected-response',(_request,response)=>{
        clearTimeout(timer);
        response.resume(); resolve(response.statusCode);
      });
    });
    assert.equal(status,expected);
    socket.terminate();
  }
});
