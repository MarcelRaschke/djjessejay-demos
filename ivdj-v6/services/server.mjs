// SPDX-License-Identifier: MIT
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, lstat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { checkPassword, loadAccounts, validName } from './accounts.mjs';

const API = '/api/ivdj';
const COOKIE = 'ivdj_sid';
const publicRoot = fileURLToPath(new URL('../', import.meta.url));
const allowedEntry = new Set(['index.html', 'stem-engine.js', 'service-client.js', 'service-sync.mjs', 'privacy/data.mjs', 'services-panel.mjs', 'media-provenance.js']);
const publicFolders = new Set(['assets', 'media', 'privacy']);
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  '.json': 'application/json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav'
};
const scalar = x => x === null || typeof x === 'boolean' || Number.isFinite(x) || (typeof x === 'string' && Buffer.byteLength(x) <= 4096);
const validKey = x => typeof x === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,47}$/.test(x) &&
  !['__proto__', 'constructor', 'prototype'].includes(x);
const bodyKeys = (data, allowed) => data && !Array.isArray(data) && typeof data === 'object' && Object.keys(data).every(k => allowed.includes(k));
const fail = (status, code) => Object.assign(new Error(code), { status, code });
const encode = o => JSON.stringify(o);

function send(res, status, data, headers = {}) {
  const payload = encode(data);
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Content-Length':Buffer.byteLength(payload),...headers});
  res.end(payload);
}

async function readBody(req, limit = 24 * 1024) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    req.resume();
    throw fail(415, 'json_required');
  }
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw fail(413, 'body_too_large');
  }
  // Listeners let us send a proper 413 without an async iterator destroying the socket.
  return new Promise((resolveBody, rejectBody) => {
    let bytes = 0;
    let chunks = [];
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > limit) {
        chunks = [];
        rejectBody(fail(413, 'body_too_large'));
      } else chunks.push(chunk);
    });
    req.once('end', () => {
      try { resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { rejectBody(fail(400, 'invalid_json')); }
    });
    req.once('error', () => rejectBody(fail(400, 'body_unavailable')));
  });
}

async function serveStatic(req, res, pathname) {
  const path = pathname === '/' || pathname === '/ivdj-v6/' ? 'index.html' :
    pathname.replace(/^\/(?:ivdj-v6\/)?/, '');
  const chunks = path.split('/');
  if (chunks.some(part => !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(part))) return false;
  if (!allowedEntry.has(path) && !(chunks.length > 1 && publicFolders.has(chunks[0]))) return false;
  if (!mime[extname(path)]) return false;
  const filename = resolve(publicRoot, path);
  if (!filename.startsWith(resolve(publicRoot) + sep)) return false;
  // No public symlink, including intermediate segments.
  let file = publicRoot;
  let stats;
  try {
    for (const part of chunks) {
      file = resolve(file, part);
      stats = await lstat(file);
      if (stats.isSymbolicLink()) return false;
    }
  } catch { return false; }
  if (!stats?.isFile()) return false;
  res.writeHead(200, {'Content-Type': mime[extname(path)], 'Content-Length':stats.size,
    'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'same-origin',
    'X-Frame-Options':'DENY', 'Cache-Control':'no-cache'});
  if (req.method === 'HEAD') res.end();
  else {
    const stream = createReadStream(file);
    stream.once('error', () => res.destroy());
    stream.pipe(res);
  }
  return true;
}

export function makeAnthropicProvider(key, upstreamFetch = fetch) {
  if (!key) return undefined;
  return async ({model, prompt, maxTokens, signal}) => {
    const response = await upstreamFetch('https://api.anthropic.com/v1/messages', {
      method:'POST', redirect:'error', signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
      headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
      body: encode({model,max_tokens:maxTokens,messages:[{role:'user',content:prompt}]})
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error('Provider unavailable');
    }
    let size = 0;
    const chunks = [];
    const reader = response.body.getReader();
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 256 * 1024) throw new Error('Provider response too large');
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const content = JSON.parse(Buffer.concat(chunks).toString('utf8')).content;
    if (!Array.isArray(content)) throw new Error('Provider response invalid');
    return content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n');
  };
}

function normalizeOrigin(value) {
  const url = new URL(value);
  if (url.origin !== value || (url.protocol !== 'https:' && !(url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('Invalid iVDJ origin');
  return url.origin;
}

export function createIVDJServer({
  origin = 'http://localhost:8080', accounts: docs = {}, provider,
  models = ['claude-opus-4-1'], now = Date.now, aiLimit = 10, authenticatingLimit = 8
} = {}) {
  origin = normalizeOrigin(origin);
  if (!Array.isArray(models) || models.length === 0 || models.length > 25 ||
    models.some(m => typeof m !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(m))) throw new Error('Invalid model list');
  const accounts = loadAccounts(docs);
  const sessions = new Map();
  const rooms = new Map();
  const loginWindows = new Map();
  const aiWindows = new Map();
  const aiInflight = new Map();
  const wss = new WebSocketServer({ noServer:true, perMessageDeflate:false, maxPayload:8*1024 });
  const expires = 2 * 60 * 60 * 1000;
  const cookieFlags = '; HttpOnly; SameSite=Strict; Path=/api/ivdj' + (origin.startsWith('https:') ? '; Secure' : '');
  let authenticating = 0;

  const expireSession = token => {
    const member=sessions.get(token)?.id;
    sessions.delete(token);
    const request=aiInflight.get(member);
    if (request?.token===token) request.controller.abort();
    for (const ws of wss.clients) if (ws.sessionToken === token) ws.close(1008, 'Session expired');
  };

  const sessionToken = req => {
    const cookies = (req.headers.cookie ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(COOKIE+'='));
    if (cookies.length !== 1) return '';
    const token = cookies[0].slice(COOKIE.length+1);
    return /^[a-f0-9]{64}$/.test(token) ? token : '';
  };

  const activeSession = token => {
    const item = sessions.get(token);
    if (!item) return null;
    if (item.until <= now()) { expireSession(token); return null; }
    return item.id;
  };

  function limited(map, key, limit, windowMs) {
    let entry = map.get(key);
    if (!entry || entry.until <= now()) {
      if (map.size >= 2000 && !map.has(key)) return true;
      entry = {count:0,until:now()+windowMs};
      map.set(key,entry);
    }
    return ++entry.count > limit;
  }

  const ss = (room, id) => ({
    type:'snapshot', version:room.version, role:accounts.get(id).rooms.get(room.name),
    values:Object.fromEntries([...room.values].map(([k,item]) => [k,item.value]))
  });
  const tell = (ws, record) => {
    if (ws.readyState !== 1) return;
    if (ws.bufferedAmount > 128 * 1024) { ws.close(1013, 'Reconnect required'); return; }
    ws.send(encode(record));
  };
  const broadcast = room => {
    for (const peer of room.peers) {
      const id = activeSession(peer.sessionToken);
      if (id && accounts.get(id)?.rooms.has(room.name)) tell(peer, ss(room,id));
    }
  };

  const clean = setInterval(() => {
    for (const [token, session] of sessions) if (session.until <= now()) expireSession(token);
    for (const map of [loginWindows,aiWindows]) for (const [key,v] of map) if (v.until <= now()) map.delete(key);
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      if (ws.readyState === 1) ws.ping();
    }
  }, 30_000);
  clean.unref();

  async function handle(req,res) {
    const rawPath = req.url?.split('?')[0] ?? '';
    const method = req.method;
    if (rawPath === '/healthz' && ['GET','HEAD'].includes(method)) { send(res, 200, {status:'ok'}); return; }
    if (!rawPath.startsWith(API+'/')) {
      if (['GET','HEAD'].includes(method) && await serveStatic(req,res,rawPath)) return;
      send(res, 404, {error:'not_found'});
      return;
    }
    // POST/DELETE and any explicit cross-origin header fail closed. Read APIs
    // are inaccessible cross-origin (no CORS); authenticated cookies are Strict.
    const validOrigin = req.headers.origin === origin;
    if ((req.headers.origin && !validOrigin) || (!['GET','HEAD'].includes(method) && !validOrigin)) {
      req.resume();
      throw fail(403, 'origin_denied');
    }
    const token = sessionToken(req);
    const id = activeSession(token);
    if (rawPath === API+'/session') {
      if (method === 'GET') { send(res, 200, {username:id}); return; }
      if (method === 'DELETE') {
        if (id) expireSession(token);
        send(res, 200, {username:null}, {'Set-Cookie':COOKIE+'='+cookieFlags+'; Max-Age=0'});
        return;
      }
      if (method === 'POST') {
        if (limited(loginWindows, req.socket.remoteAddress ?? 'unknown', 25, 60_000) ||
          authenticating >= authenticatingLimit) { req.resume(); throw fail(429, 'limit_reached'); }
        const body = await readBody(req,4096);
        if (!bodyKeys(body,['username','password'])) throw fail(400,'invalid_input');
        // Recheck after body delivery to cap expensive concurrent KDF calls.
        if (authenticating >= authenticatingLimit) throw fail(429, 'limit_reached');
        authenticating++;
        let accepted;
        try { accepted = await checkPassword(accounts,body.username,body.password); }
        finally { authenticating--; }
        if (!accepted) throw fail(401,'unauthenticated');
        if (sessions.size >= 512) throw fail(429,'limit_reached');
        if (id) expireSession(token);
        const newToken = randomBytes(32).toString('hex');
        sessions.set(newToken,{id:body.username,until:now()+expires});
        send(res,200,{username:body.username},{'Set-Cookie':COOKIE+'='+newToken+cookieFlags+'; Max-Age='+expires/1000});
        return;
      }
    }
    if (rawPath === API+'/ai' && method === 'POST') {
      if (!id) { req.resume(); throw fail(401,'unauthenticated'); }
      const body = await readBody(req);
      if (!bodyKeys(body,['model','prompt','maxTokens']) || typeof body.prompt !== 'string' ||
        !body.prompt.trim() || Buffer.byteLength(body.prompt)>16*1024 ||
        (body.maxTokens !== undefined && (!Number.isInteger(body.maxTokens) || body.maxTokens<1 || body.maxTokens>2048))) {
        throw fail(400,'invalid_input');
      }
      const model = body.model ?? models[0];
      if (!models.includes(model)) throw fail(403,'model_denied');
      if (activeSession(token) !== id) throw fail(401,'unauthenticated');
      if (aiInflight.has(id) || limited(aiWindows,id,aiLimit,60_000)) throw fail(429,'limit_reached');
      if (!provider) throw fail(503,'provider_unconfigured');
      const controller=new AbortController();
      const active={token,controller};
      aiInflight.set(id,active);
      const disconnect=()=>{if(!res.writableFinished) controller.abort();};
      res.on('close',disconnect);
      if(res.destroyed) disconnect();
      let text;
      try { text = await provider({model,prompt:body.prompt,maxTokens:body.maxTokens ?? 1024,signal:controller.signal}); }
      catch { throw fail(502,'provider_failed'); }
      finally {
        res.off('close',disconnect);
        if (aiInflight.get(id)===active) aiInflight.delete(id);
      }
      if (res.destroyed) return;
      if (activeSession(token) !== id) throw fail(401,'unauthenticated');
      if (typeof text !== 'string' || !text || Buffer.byteLength(text) > 64*1024) throw fail(502,'provider_failed');
      send(res,200,{text,provenance:{provider:'anthropic',model}});
      return;
    }
    if (rawPath === API+'/privacy' && ['GET','DELETE'].includes(method)) {
      if (!id) throw fail(401,'unauthenticated');
      if (method === 'GET') {
        const contributions = [];
        for (const room of rooms.values()) {
          for (const [key,item] of room.values) if (item.author===id) contributions.push({room:room.name,key,value:item.value});
        }
        send(res,200,{username:id,contributions,retainedPrompts:false});
      } else {
        let removed = 0;
        for (const room of rooms.values()) {
          let changed = false;
          for (const [key,item] of room.values) if (item.author===id) {
            room.values.delete(key);
            changed = true;
            removed++;
          }
          if (changed) { room.version++; broadcast(room); }
        }
        // Invalidate every session of this account, including other devices.
        for (const [t,v] of sessions) if (v.id===id) expireSession(t);
        aiWindows.delete(id);
        send(res,200,{removed,logout:true,accountConfigurationRemoved:false},
          {'Set-Cookie':COOKIE+'='+cookieFlags+'; Max-Age=0'});
      }
      return;
    }
    send(res,404,{error:'not_found'});
  }

  const server = createServer({requestTimeout:15_000,headersTimeout:8_000,maxHeaderSize:8192},(req,res) => {
    void handle(req,res).catch(err => {
      if (!res.headersSent && !res.destroyed) send(res,err.status ?? 500,{error:err.status ? err.code : 'internal_error'});
      else if (!res.writableEnded) res.destroy();
    });
  });
  server.maxConnections = 150;

  server.on('upgrade',(req,socket,head) => {
    const deny = code => socket.end('HTTP/1.1 '+code+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    const roomName = req.url?.match(/^\/api\/ivdj\/collab\/([a-zA-Z0-9_-]{1,48})$/)?.[1];
    if (!validName(roomName)) return deny('404 Not Found');
    if (req.headers.origin !== origin) return deny('403 Forbidden');
    const token = sessionToken(req);
    const id = activeSession(token);
    if (!id) return deny('401 Unauthorized');
    if (!accounts.get(id).rooms.has(roomName)) return deny('403 Forbidden');
    if (wss.clients.size >= 100) return deny('429 Too Many Requests');
    if (!rooms.has(roomName)) rooms.set(roomName,{name:roomName,values:new Map(),peers:new Set(),version:0});
    const room = rooms.get(roomName);
    wss.handleUpgrade(req,socket,head,ws => {
      ws.sessionToken=token;
      ws.alive=true;
      ws.on('error',()=>{});
      ws.on('pong',()=>{ws.alive=true});
      room.peers.add(ws);
      ws.on('close',()=>{room.peers.delete(ws)});
      tell(ws,ss(room,id));
      const writes = new Map();
      ws.on('message',(data,binary) => {
        const member = activeSession(token);
        const role = accounts.get(member)?.rooms.get(room.name);
        if (!role) { ws.close(1008,'Session expired'); return; }
        if (limited(writes,member,45,10_000)) { ws.close(1008,'Write limit'); return; }
        if (role === 'viewer') { tell(ws,{type:'error',code:'read_only'}); return; }
        let record;
        try { if (!binary) record=JSON.parse(data.toString('utf8')); } catch { /* reject below */ }
        if (!bodyKeys(record,['op','key','value']) || !validKey(record.key) ||
          !['set','delete'].includes(record.op) ||
          (record.op==='set' ? !scalar(record.value) : Object.hasOwn(record,'value'))) {
          tell(ws,{type:'error',code:'invalid_message'}); return;
        }
        const next = new Map(room.values);
        if (record.op==='delete') next.delete(record.key);
        else next.set(record.key,{author:member,value:record.value});
        if (next.size>64 || Buffer.byteLength(encode(Object.fromEntries([...next].map(([k,x])=>[k,x.value]))))>32768) {
          tell(ws,{type:'error',code:'room_full'}); return;
        }
        room.values=next;
        room.version++;
        broadcast(room);
      });
    });
  });
  server.on('close',()=>{clearInterval(clean); wss.close();});
  return {server, close:async () => {
    for (const socket of wss.clients) socket.terminate();
    await new Promise((resolveClose,reject)=>server.close(error=>error?reject(error):resolveClose()));
  }};
}

async function main() {
  const port = Number(process.env.IVDJ_PORT ?? 8080);
  const origin = process.env.IVDJ_ORIGIN ?? 'http://localhost:'+port;
  const docs = process.env.IVDJ_ACCOUNTS_FILE ? JSON.parse(await readFile(process.env.IVDJ_ACCOUNTS_FILE,'utf8')) : {};
  const key = process.env.IVDJ_ANTHROPIC_KEY_FILE ? (await readFile(process.env.IVDJ_ANTHROPIC_KEY_FILE,'utf8')).trim() : '';
  const models = process.env.IVDJ_AI_MODELS?.split(',').map(x=>x.trim()) ?? undefined;
  const {server} = createIVDJServer({origin,accounts:docs,provider:makeAnthropicProvider(key),models});
  server.once('error',()=>{
    console.error('ivdj_service_start_failed');
    process.exitCode=1;
  });
  server.listen(port,process.env.IVDJ_BIND ?? '127.0.0.1',()=>console.info('ivdj_service_ready'));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(()=>{
    console.error('ivdj_service_configuration_invalid');
    process.exitCode=1;
  });
}
