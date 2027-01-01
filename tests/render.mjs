import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

function checkPortrait() {
  const result = {};
  try {
    setMotion(false);
    const photo = document.createElement('canvas');
    photo.width = 640;
    photo.height = 800;
    paintSample(photo.getContext('2d'));
    state.img = photo;
    beginPortrait();
    function fingerprint() {
      const c = state.cache;
      const pixels = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let hash = 0, ink = 0;
      for (let i=0; i<pixels.length; i+=4) {
        ink += pixels[i+3];
        hash = Math.imul(hash ^ (pixels[i] | pixels[i+1]<<8 | pixels[i+2]<<16 | pixels[i+3]<<24),16777619);
      }
      if (!ink) throw Error('Empty portrait');
      return hash;
    }
    params.quality='full';
    els.chars.value='Hello';
    for (const b of els.styleBtns) {
      if (b.dataset.style==='custom') els.chars.dispatchEvent(new Event('change',{bubbles:true}));
      b.click();
      result[b.dataset.style] = fingerprint();
    }
    els.chars.value='';
    els.chars.dispatchEvent(new Event('change',{bubbles:true}));
    frame(performance.now());
    if (framePending) throw Error('Static portrait kept animating');
    const before = fingerprint();
    els.dust.value = '12';
    els.dust.dispatchEvent(new Event('input'));
    if (before !== fingerprint()) throw Error('Dust changed portrait');
    els.compare.click();
    if (!framePending) throw Error('Compare did not repaint');
    frame(performance.now());
    if (!params.compare) throw Error('Compare failed');
    els.compare.click();
    els.replay.click();
    if (state.phase !== 'intro' || !framePending) throw Error('Replay failed');
    frame(state.introStart + state.introDur / 2);
    if (!framePending) throw Error('Animation stalled');
    frame(state.introStart + state.introDur + 1);
    if (state.phase !== 'settled') throw Error('Intro never finished');
    // the advanced engine holds the push-in back until face analysis reports in
    state.finding = false;
    setMotion(true, true);
    frame(performance.now());
    if (!framePending || !state.zoomProg) throw Error('Zoom did not resume');
    els.hold.click();
    frame(performance.now());
    if (framePending) throw Error('Pause failed');
    canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:view.w/2,clientY:view.h/2}));
    frame(performance.now());
    if (!state.scatterDirty || !framePending) throw Error('Scatter failed');
    const sample = state.grid.sample;
    params.contrast = 0.7;
    reprocess(1);
    if (!sample || state.grid.sample !== sample) throw Error('Photo sampled again');
    reprocess(2);
    if (state.grid.sample === sample) throw Error('Stale grid');
    for (const type of TRANSITIONS.filter(t => t !== 'dust')) {
      state.phase = 'trans';
      state.transition = {type, start:0, dur:1000, old:photo};
      frame(500);
      if (!framePending) throw Error(type+' transition stalled');
      frame(1001);
      if (state.phase !== 'settled') throw Error(type+' transition failed');
    }
    const beforeAdjustments=fingerprint();
    $('edges').click();
    $('smart').click();
    $('autoLight').click();
    $('background').value='blur';
    $('background').dispatchEvent(new Event('change',{bubbles:true}));
    reprocess(1);
    if (fingerprint()===beforeAdjustments) throw Error('Portrait enhancements failed');
    $('undo').click();
    if (params.background!=='keep') throw Error('Undo failed');
    $('redo').click();
    if (params.background!=='blur') throw Error('Redo failed');
    $('presetName').value='Test';
    $('savePreset').click();
    if (!$('presetList').length) throw Error('Save preset failed');
    $('edges').click();
    $('applyPreset').click();
    if (!params.edges) throw Error('Preset restore failed');
    $('deletePreset').click();
    $('explode').click();
    frame(state.transition.start+1100);
    if (!framePending) throw Error('Burst stalled');
    // Exercise the synchronous PNG fallback without downloading a file.
    let png;
    HTMLCanvasElement.prototype.toBlob = undefined;
    HTMLAnchorElement.prototype.click = function() { png = this.href; };
    exportPng();
    if (!png?.startsWith('data:image/png;base64,iVBOR')) throw Error('PNG export failed');
  } catch (e) { result.error = String(e); }
  document.body.textContent = JSON.stringify(result);
}

const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const dir = mkdtempSync(join(tmpdir(),'digit-face-'));
try {
  const source = readFileSync(process.argv[2] || new URL('../index.html',import.meta.url),'utf8');
  const page = join(dir,'test.html');
  const html = source.replace(/^<link .*fonts.*$/gm,'').replace(/<script src="(.*?)"><\/script>/g,(_,src)=>{
    const url = new URL('../'+src,import.meta.url);
    if (src!=='app.js') return '<script src="'+url.href+'"></script>';
    const app=readFileSync(url,'utf8').replace(/\}\)\(\);\s*$/,()=> '('+checkPortrait+')();\n})();');
    return '<script>'+app+'</script>';
  });
  writeFileSync(page,html);
  const dom = execFileSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+join(dir,'profile'),'--window-size='+(process.env.TEST_SIZE || '720,640'),'--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
  const result = JSON.parse(dom.match(/<body[^>]*>(\{.*?\})/s)?.[1] || '{}');
  console.log(result);
  assert.ok(!result.error,result.error);
  const values = Object.values(result);
  assert.equal(values.length,17);
  assert.equal(new Set(values).size,17);
} finally { rmSync(dir,{recursive:true,force:true,maxRetries:5}); }

