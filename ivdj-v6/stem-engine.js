/* Experimental HT-Demucs 4-stem ONNX client. Audio stays in this browser. */
(() => {
  'use strict';
  const MODEL = 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx';
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort.min.js';
  const SR=44100, N=343980, OVERLAP=Math.floor(N/4), STEP=N-OVERLAP;
  const names=['drums','bass','other','vocals'];
  let session=null, loading=null, busy=false, urls=[];
  const el=id=>document.getElementById(id);
  const status=msg=>{el('real-stem-status').textContent=msg};
  const timeout=(promise,ms,message)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error(message)),ms))]);
  async function loadRuntime(){
    if(window.ort)return window.ort;
    await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=ORT;script.onload=resolve;script.onerror=()=>reject(new Error('ONNX Runtime konnte nicht geladen werden.'));document.head.appendChild(script);setTimeout(()=>reject(new Error('Zeitüberschreitung beim Laden der Laufzeit.')),30000)});
    if(!window.ort)throw new Error('ONNX Runtime ist nicht verfügbar.');
    return window.ort;
  }
  async function initialize(){
    if(session)return session;if(loading)return loading;
    loading=(async()=>{
      status('ONNX Runtime wird geladen …');const ort=await loadRuntime();ort.env.wasm.numThreads=1;
      status('Modell wird heruntergeladen (ca. 166 MB) …');
      const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),180000);
      let bytes;try{const response=await fetch(MODEL,{signal:controller.signal});if(!response.ok)throw new Error('Modell-Download: HTTP '+response.status);bytes=await response.arrayBuffer()}finally{clearTimeout(timer)}
      status('Modell wird initialisiert …');
      const s=await timeout(ort.InferenceSession.create(bytes,{executionProviders:['wasm']}),180000,'Modellinitialisierung hat zu lange gedauert.');
      if(!s.inputNames.includes('mix')||!s.outputNames.includes('stems'))throw new Error('Modell-Schnittstelle stimmt nicht mit HT-Demucs überein.');
      session=s;status('Modell bereit. Audiodatei auswählen (maximal 30 Sekunden).');return s;
    })();
    try{return await loading}finally{loading=null}
  }
  async function separate(session,ort,channels,progress){
    const total=channels[0].length;if(!total||channels[1].length!==total)throw new Error('Ungültige Audiodaten.');
    const out=names.map(()=>[new Float32Array(total),new Float32Array(total)]),weights=new Float32Array(total);
    const chunks=Math.ceil(total/STEP);
    for(let i=0;i<chunks;i++){
      const start=i*STEP,len=Math.min(N,total-start),input=new Float32Array(2*N);
      input.set(channels[0].subarray(start,start+len),0);input.set(channels[1].subarray(start,start+len),N);
      const result=await session.run({mix:new ort.Tensor('float32',input,[1,2,N])});
      const tensor=result.stems;if(!tensor||tensor.data.length!==8*N)throw new Error('Unerwartete Modell-Ausgabe; keine Stems gespeichert.');
      for(let k=0;k<len;k++){
        let w=1;if(i>0&&k<OVERLAP)w=(k+1)/(OVERLAP+1);if(i<chunks-1&&k>=N-OVERLAP)w=Math.min(w,(N-k)/(OVERLAP+1));
        weights[start+k]+=w;
        for(let stem=0;stem<4;stem++)for(let c=0;c<2;c++)out[stem][c][start+k]+=tensor.data[(stem*2+c)*N+k]*w;
      }
      progress(i+1,chunks);await new Promise(resolve=>setTimeout(resolve,0));
    }
    for(let j=0;j<4;j++)for(let c=0;c<2;c++)for(let i=0;i<total;i++)out[j][c][i]/=Math.max(weights[i],1e-8);
    return out;
  }
  function wav(channels){
    const n=channels[0].length,buf=new ArrayBuffer(44+n*6),v=new DataView(buf);let p=0;
    const str=s=>{for(const c of s)v.setUint8(p++,c.charCodeAt(0))},u16=n=>{v.setUint16(p,n,true);p+=2},u32=n=>{v.setUint32(p,n,true);p+=4};
    str('RIFF');u32(36+n*6);str('WAVE');str('fmt ');u32(16);u16(1);u16(2);u32(SR);u32(SR*6);u16(6);u16(24);str('data');u32(n*6);
    for(let i=0;i<n;i++)for(let c=0;c<2;c++){let x=Math.max(-1,Math.min(1,channels[c][i]));let sample=Math.round(x<0?x*8388608:x*8388607);v.setUint8(p++,sample&255);v.setUint8(p++,(sample>>8)&255);v.setUint8(p++,(sample>>16)&255)}
    return new Blob([buf],{type:'audio/wav'});
  }
  async function decode(file){
    const C=window.AudioContext||window.webkitAudioContext,ctx=new C();let buffer;
    try{buffer=await ctx.decodeAudioData(await file.arrayBuffer())}finally{await ctx.close()}
    if(buffer.duration>30)throw new Error('Bitte einen Ausschnitt von höchstens 30 Sekunden verwenden.');
    const length=Math.ceil(buffer.duration*SR),offline=new OfflineAudioContext(2,length,SR),source=offline.createBufferSource();source.buffer=buffer;source.connect(offline.destination);source.start();const rendered=await offline.startRendering();return [rendered.getChannelData(0),rendered.getChannelData(1)];
  }
  function clear(){urls.forEach(URL.revokeObjectURL);urls=[];el('real-stem-results').replaceChildren()}
  async function run(){
    const file=el('real-stem-file').files[0];if(!file){status('Bitte zuerst eine Audiodatei auswählen.');return}if(busy)return;busy=true;el('real-stem-run').disabled=true;clear();
    try{const s=await initialize();status('Audiodatei wird dekodiert …');const channels=await decode(file);const out=await separate(s,window.ort,channels,(i,n)=>status('Trennung läuft: Abschnitt '+i+' von '+n+' …'));
      const target=el('real-stem-results');names.forEach((name,i)=>{const url=URL.createObjectURL(wav(out[i]));urls.push(url);const row=document.createElement('div'),label=document.createElement('strong'),audio=document.createElement('audio'),link=document.createElement('a');label.textContent=name+' ';audio.controls=true;audio.src=url;link.href=url;link.download=name+'.wav';link.textContent=' WAV herunterladen';row.append(label,audio,link);target.append(row)});status('Vier Stems erzeugt. Bitte Qualität und Ausrichtung anhören und prüfen.');
    }catch(e){status('STEM-Trennung fehlgeschlagen: '+(e.message||e))}finally{busy=false;el('real-stem-run').disabled=false}
  }
  window.IvdjStemEngine={separate,wav};
  const init=()=>{el('real-stem-load').addEventListener('click',()=>initialize().catch(e=>status('Modell nicht verfügbar: '+(e.message||e))));el('real-stem-run').addEventListener('click',run);window.addEventListener('pagehide',clear,{once:true})};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
