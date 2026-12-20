// SPDX-License-Identifier: MIT
(function () {
  'use strict';
  // This script is optional on static GitHub Pages. Nothing connects by itself.
  const API='/api/ivdj';
  let sync;
  let controller;
  const syncClient = async () => {
    if (!sync) sync=import('./service-sync.mjs').then(mod=>mod.createSyncClient()).catch(err=>{sync=undefined;throw err});
    return sync;
  };
  async function json(path,method='GET',data,signal) {
    const request={ method, credentials:'same-origin', cache:'no-store', redirect:'error', referrerPolicy:'same-origin', signal };
    if (data!==undefined) {
      request.headers={'Content-Type':'application/json'};
      request.body=JSON.stringify(data);
    }
    const response=await fetch(API+path,request);
    const result=await response.json().catch(()=>null);
    if (!response.ok || !result) throw Object.assign(new Error(result?.error ?? 'service_unavailable'),{status:response.status});
    return result;
  }
  function cancelAI() { controller?.abort(); }
  async function generate(input) {
    if (controller) throw Error('ai_request_in_progress');
    controller=new AbortController();
    const signal=controller.signal;
    try { return await json('/ai','POST',input,signal); }
    finally { controller=null; }
  }
  function collaborate({room,onSnapshot=()=>{},onStatus=()=>{},onError=()=>{}}) {
    if (typeof room!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(room)) throw new Error('invalid_room');
    const url=new URL(API+'/collab/'+room,location.href);
    url.protocol=url.protocol==='https:'?'wss:':'ws:';
    let socket,timer,closed=false,delay=500,ready=false;
    async function connect() {
      if (closed) return;
      onStatus('connecting');
      try {
        const {username}=await json('/session');
        if (closed) return;
        if (!username) {closed=true;onError('unauthenticated');onStatus('closed');return;}
        socket=new WebSocket(url);
      } catch {
        if (!closed) retry();
        return;
      }
      socket.addEventListener('message',event=>{
        if (closed || typeof event.data!=='string') return;
        let data;
        try {data=JSON.parse(event.data);} catch {return;}
        if (data?.type==='snapshot' && Number.isSafeInteger(data.version) &&
          data.values && typeof data.values==='object' && !Array.isArray(data.values) &&
          ['owner','editor','viewer'].includes(data.role)) {
          if (!ready) {ready=true;delay=500;onStatus('open');}
          onSnapshot(data);
        } else if (data?.type==='error' && typeof data.code==='string') onError(data.code);
      });
      socket.addEventListener('close',()=>{
        if (closed) return;
        const established=ready;
        ready=false;
        if (!established && delay>=8000) {closed=true;onError('relay_unavailable_or_denied');onStatus('closed');return;}
        retry();
      });
    }
    function retry() {
      if (closed) return;
      onStatus('retrying');
      timer=setTimeout(connect,delay);
      delay=Math.min(delay*2,8000);
    }
    const write=message=>{
      if (!ready || !socket || socket.readyState!==WebSocket.OPEN) throw new Error('relay_offline');
      socket.send(JSON.stringify(message));
    };
    void connect();
    return Object.freeze({
      set:(key,value)=>write({op:'set',key,value}),
      delete:key=>write({op:'delete',key}),
      close:()=>{
        if (closed) return;
        closed=true;
        ready=false;
        clearTimeout(timer);
        socket?.close();
        onStatus('closed');
      }
    });
  }
  window.IVDJServices=Object.freeze({
    login:data=>json('/session','POST',data),
    session:()=>json('/session'),
    logout:()=>{cancelAI();return json('/session','DELETE')},
    generate,cancelAI,collaborate,
    exportServiceData:()=>json('/privacy'),
    eraseServiceData:()=>{cancelAI();return json('/privacy','DELETE')},
    enableSync:async options=>(await syncClient()).enable(options),
    disableSync:async ()=>{if(sync) await (await sync).disable()},
    syncList:async options=>(await syncClient()).list(options),
    syncWrite:async record=>(await syncClient()).write(record),
    syncDelete:async record=>(await syncClient()).remove(record),
    exportSync:async ()=>(await syncClient()).list(),
    eraseSync:async ()=>(await syncClient()).erase()
  });
})();
