const {chromium}=require('playwright-core');
const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const types={js:'text/javascript',html:'text/html',css:'text/css',svg:'image/svg+xml',webmanifest:'application/manifest+json'};
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
  console.log(url);
  const type=types[url.split('.').pop()];
  if(!type||!/^([\w-]+\/)?[\w.-]+$/.test(url)||!fs.existsSync(path.join(root,url))){
    res.writeHead(404).end();return;
  }
  res.setHeader('Content-Type',type);
  res.end(fs.readFileSync(path.join(root,url)));
});
(async()=>{
  const browser=await chromium.launch({channel:'chrome'});
  try {
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const context=await browser.newContext({viewport:{width:820,height:700},acceptDownloads:true});
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>console.log(r.url().slice(0,65),r.failure()));
    await context.route('https://**',r=>r.abort());
    await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.click('#sample');
    await page.click('#panelToggle');
    await page.click('#presets');
    await page.fill('#presetName','Old');
    await page.click('#savePreset');
    await page.evaluate(()=>{
      const key='digit-face.presets.v1';
      const list=JSON.parse(localStorage.getItem(key));
      delete list[0].data.engine;
      delete list[0].data.blend;
      localStorage.setItem(key,JSON.stringify(list));
    });
    await context.setOffline(true);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.click('#sample');
    await page.click('#panelToggle');
    await page.click('[data-panel=tune]');
    assert.equal(await page.textContent('#presetList'),'Old');
    await page.selectOption('#engine','advanced');
    await page.waitForSelector('#faceList canvas',{state:'attached'});
    await page.click('#applyPreset');
    assert.equal(await page.inputValue('#engine'),'classic');
    await page.selectOption('#engine','advanced');
    await page.waitForSelector('#faceList canvas',{state:'attached'});
    await page.click('#panelClose');
    for(const id of ['save','record']){
      const dl=page.waitForEvent('download',{timeout:20000});
      await page.click('#'+id);
      const f=await dl;
      assert.ok(fs.statSync(await f.path()).size>1000);
      console.log(f.suggestedFilename());
    }
    const empty=await page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=3072;c.height=2048;
      const g=c.getContext('2d'),gr=g.createLinearGradient(0,0,3072,2048);
      gr.addColorStop(0,'#040404');gr.addColorStop(1,'#363636');
      g.fillStyle=gr;g.fillRect(0,0,c.width,c.height);
      return c.toDataURL().split(',')[1];
    });
    await page.setInputFiles('#fileInput',{name:'dark.png',mimeType:'image/png',buffer:Buffer.from(empty,'base64')});
    await page.waitForFunction(()=>document.getElementById('faceStatus').textContent.startsWith('No faces'));
    assert.equal(await page.locator('#faceList button').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Offline reload, legacy preset, exports and large dark image passed');
  }finally{server.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
