const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
(async()=>{
  const root=path.resolve(__dirname,'..');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'digit-advanced-'));
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({offline:true,viewport:{width:800,height:660}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='warning') console.log(m.text().slice(0,180))});
    const file=path.join(dir,'test.html');
    const read=name=>fs.readFileSync(path.join(root,name),'utf8');
    const main=read('app.js').replace(/\}\)\(\);\s*$/,'window.api={state,params,view,paintSample,beginPortrait,setMotion,setMode,requestFrame};})();');
    const html=read('index.html').replace('<head>','<head><base href="'+pathToFileURL(root+path.sep).href+'">')
      .replace('<script src="app.js"></script>',()=>'<script>'+main+'</script>');
    fs.writeFileSync(file,html);
    await page.goto(pathToFileURL(file).href);
    await page.click('#sample');
    await page.waitForSelector('#viewer[aria-hidden=false]');
    await page.evaluate(()=>api.setMotion(false));
    await page.click('#panelToggle');
    await page.click('[data-panel=tune]');
    await page.selectOption('#engine','advanced');
    await page.waitForFunction(()=>api.state.faceReady);
    const points=await page.evaluate(()=>api.state.faces.map(f=>f.points.length));
    console.log('Single',points,errors);
    assert.deepEqual(points,[68]);
    const result=await page.evaluate(async()=>{
      const {state,params,view,paintSample,beginPortrait,setMode}=api;
      const check=(v,msg)=>{if(!v)throw Error(msg)};
      const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const wait=async()=>{for(let i=0;!state.faceReady && i<600;i++) await raf();check(state.faceReady,'timeout')};
      const blend=document.querySelector('#blend');
      setMode('letters');   // fine-mark blending is a text-mode feature; grain blends per pixel
      const cells=state.cells, signature=()=>cells.reduce((n,c)=>n+c.x+c.y+c.gi,0), before=signature();
      const times=[];
      for(const n of [0,25,50,75,100]){
        await raf();
        const start=performance.now();
        blend.value=n;blend.dispatchEvent(new Event('input',{bubbles:true}));
        await raf();times.push(Math.round(performance.now()-start));
        check(cells===state.cells && signature()===before,'blend changed grid');
      }
      check(cells.some(c=>c.small),'no fine marks');
      for(const b of document.querySelectorAll('[data-style]')){
        setMode(b.dataset.style);
        check(state.cache && state.cells.length,b.dataset.style);
      }
      setMode('letters');
      const sample=document.createElement('canvas');
      sample.width=640;sample.height=800;paintSample(sample.getContext('2d'));
      const group=document.createElement('canvas');
      group.width=1920;group.height=800;
      const g=group.getContext('2d');
      for(let i=0;i<3;i++) g.drawImage(sample,i*640,0);
      const loads=[];
      for(let i=0;i<5;i++){
        state.img=group;
        const start=performance.now();
        beginPortrait();await wait();
        loads.push(Math.round(performance.now()-start));
      }
      check(state.faces.length===3,'expected three faces, got '+state.faces.length);
      function fits(){
        const {dx,dy,dw,dh}=state.grid.sample,z=state.zoomMax;
        for(const face of state.faces) for(const sign of [-.5,.5]){
          const x=(dx+dw*(face.x+sign*face.w)-state.focus.x)*z+state.focus.x;
          const y=(dy+dh*(face.y+sign*face.h)-state.focus.y)*z+state.focus.y;
          check(x>=0&&x<=view.w&&y>=0&&y<=view.h,'clipped face');
        }
      }
      fits();
      const marks=state.cells;
      document.querySelector('#faceList button:last-child').click();
      check(state.focus.x>view.w/2 && state.cells===marks,'manual focus');
      document.querySelector('#faceList button').click();fits();
      api.setMotion(true,true);
      const fps=[];
      for(let i=0;i<5;i++){
        const start=performance.now();
        for(let j=0;j<15;j++) await raf();
        fps.push(Math.round(15000/(performance.now()-start)));
      }
      return {times,loads,fps,heapMB:Math.round(performance.memory.usedJSHeapSize/1048576)};
    });
    console.log(result);
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(500);
    await page.evaluate(()=>{document.getElementById('panelToggle').click()});
    await page.click('[data-panel=tune]');
    await page.selectOption('#engine','classic');
    await page.click('#undo');
    assert.equal(await page.inputValue('#engine'),'advanced');
    await page.click('#redo');
    assert.equal(await page.inputValue('#engine'),'classic');
    assert.deepEqual(errors,[]);
    console.log('Advanced checks passed');
  } finally {
    await browser.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
