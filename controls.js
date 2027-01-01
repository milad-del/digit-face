function setupControls({params,state,els,canvas,toast,openPanel,refresh,restore,requestFrame,explode}) {
  const get = id => document.getElementById(id);
  const keys = ['engine','blend','faceFocus','smart','edges','autoLight','background','quality','speed','duration','depth','wave'];
  const settings = Object.keys(params).filter(k=>!['compare','compareX'].includes(k));
  const snapshot = () => { const out = {}; for (const k of settings) out[k] = params[k]; return out; };
  const defaults = snapshot();
  const history = [defaults];
  let cursor = 0;
  function buttons() {
    get('undo').disabled=!cursor;
    get('redo').disabled=cursor===history.length-1;
  }
  function remember() {
    const next=snapshot();
    if (JSON.stringify(history[cursor])===JSON.stringify(next)) return;
    history.splice(cursor+1);
    history.push(next);
    if (history.length>51) history.shift();
    cursor=history.length-1;
    buttons();
  }
  function sync() {
    for (const k of keys) {
      const input=get(k);
      if (input.type==='checkbox') input.checked=params[k];
      else input.value=params[k];
    }
    get('advancedTools').hidden=params.engine!=='advanced';
    get('blendOut').value=params.blend+'%';
    get('faceFocus').closest('label').hidden=params.engine==='advanced';
    get('durationOut').value=params.duration ? (params.duration/10).toFixed(1)+'s' : 'Auto';
    get('speedOut').value=params.speed/100+'×';
    for (const k of ['detail','contrast','exposure','dust','zoomSpeed']) {
      get(k).value=Math.round(params[k]*100);
      get(k+'Out').value=get(k).value;
    }
    get('chars').value=params.text;
    buttons();
  }
  for (const k of keys) {
    const input=get(k);
    input.addEventListener(input.type==='range'?'input':'change',()=>{
      params[k]=input.type==='checkbox'?input.checked:input.type==='range'?+input.value:input.value;
      sync();
      refresh(k);
    });
  }
  const viewer=get('viewer');
  viewer.addEventListener('change',e=>{
    if (e.target.matches('input:not([type=file]),select')) remember();
  });
  viewer.addEventListener('click',e=>{
    if (e.target.closest('[data-style],[data-transition]')) remember();
  });
  function move(delta) {
    if (!history[cursor+delta]) return;
    cursor+=delta;
    restore(history[cursor]);
    sync();
  }
  get('undo').onclick=()=>move(-1);
  get('redo').onclick=()=>move(1);
  window.addEventListener('keydown',e=>{
    if (!state.img || !(e.ctrlKey||e.metaKey) || (e.target.matches && e.target.matches('input[type=text],textarea'))) return;
    const k=e.key.toLowerCase();
    if (k==='z'||k==='y') {
      e.preventDefault();
      move(e.shiftKey||k==='y'?1:-1);
    }
  });

  const storageKey='digit-face.presets.v1';
  const list=get('presetList');
  let presets=[];
  try {
    const saved=JSON.parse(localStorage.getItem(storageKey)||'[]');
    if (Array.isArray(saved)) presets=saved.map(p=>p&&p.data?{...p,data:{engine:'classic',blend:50,...p.data}}:p).filter(p=>p&&typeof p.name==='string' && p.data &&
      settings.every(k=>typeof p.data[k]===typeof defaults[k]));
  } catch {}
  function populate() {
    list.replaceChildren(...presets.map((p,i)=>new Option(p.name,String(i))));
    list.disabled=get('applyPreset').disabled=get('deletePreset').disabled=!presets.length;
  }
  function save(next) {
    try { localStorage.setItem(storageKey,JSON.stringify(next)); }
    catch { toast('Storage unavailable. Enable local storage to save presets.'); return false; }
    presets=next;
    populate();
    return true;
  }
  get('presets').onclick=()=>{
    if (!get('panel').classList.contains('is-open')) openPanel('tune');
    else document.querySelector('[data-panel=tune]').click();
    get('savedTitle').scrollIntoView({block:'center'});
    get('presetName').focus();
  };
  get('savePreset').onclick=()=>{
    const name=get('presetName').value.trim();
    if (!name) return toast('Enter a preset name.');
    if (presets.some(p=>p.name===name)) return toast('Choose a different name.');
    if (save([...presets,{name,data:snapshot()}])) {
      list.selectedIndex=presets.length-1;
      get('presetName').value='';
      toast('Preset saved');
    }
  };
  get('deletePreset').onclick=()=>save(presets.filter((_,i)=>i!==list.selectedIndex));
  get('applyPreset').onclick=()=>{
    const p=presets[list.selectedIndex];
    if (!p) return;
    restore(p.data);
    sync();
    remember();
  };
  populate();
  sync();

  const exit=()=>{
    document.body.classList.remove('clean');
    if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  };
  get('full').onclick=async()=>{
    document.body.classList.add('clean');
    try { await document.documentElement.requestFullscreen(); } catch {}
  };
  get('exitClean').onclick=exit;
  document.addEventListener('fullscreenchange',()=>{
    if (!document.fullscreenElement) document.body.classList.remove('clean');
  });
  window.addEventListener('keydown',e=>{if(e.key==='Escape' && document.body.classList.contains('clean')) exit();});
  get('explode').onclick=explode;

  const player=get('player');
  let url, audio, analyser, bins;
  get('song').onchange=()=>{
    const file=get('song').files[0];
    if (!file) return;
    player.pause();
    if (url) URL.revokeObjectURL(url);
    player.src=url=URL.createObjectURL(file);
    player.hidden=false;
    try {
      if (!audio) {
        audio=new AudioContext();
        analyser=audio.createAnalyser();
        analyser.fftSize=512;
        bins=new Uint8Array(analyser.frequencyBinCount);
        audio.createMediaElementSource(player).connect(analyser).connect(audio.destination);
      }
      audio.resume().catch(()=>{});
    } catch { toast('Audio response unavailable in this browser.'); }
  };
  player.onplay=()=>{if(audio) audio.resume().catch(()=>{});requestFrame();};
  player.onpause=requestFrame;
  player.onerror=()=>toast('Could not play this audio file.');
  function beat() {
    if (!params.motion || player.paused || !analyser) return 0;
    analyser.getByteFrequencyData(bins);
    return (bins[1]+bins[2]+bins[3])/765;
  }

  // Two fingers control zoom; a single tap is still reserved for focus.
  const touches=new Map();
  let initial=0, zoom=0;
  const distance=()=>{
    const [a,b]=touches.values();
    return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  };
  canvas.addEventListener('pointerdown',e=>{
    if (e.pointerType!=='touch'||params.compare||state.phase!=='settled') return;
    touches.set(e.pointerId,e);
    if (touches.size===2) {
      initial=Math.max(1,distance());
      zoom=state.zoomProg;
      state.paused=true;
      refresh('pinch');
    }
  });
  canvas.addEventListener('pointermove',e=>{
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId,e);
    if (touches.size===2) {
      state.zoomProg=Math.min(1,Math.max(0,zoom+Math.log(distance()/initial)));
      refresh('pinch');
    }
  });
  for (const type of ['pointerup','pointercancel']) window.addEventListener(type,e=>touches.delete(e.pointerId));
  return {beat,playing:()=>params.motion && !player.paused};
}
