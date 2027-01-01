const Advanced = (() => {
  // Execute the bundled CPU model in a disposable worker, including on file://.
  async function infer({data}) {
    try {
      const {width,height,rgba,model,weights,manifest}=data;
      const pixels=new Uint8Array(width*height);
      for(let i=0;i<pixels.length;i++) pixels[i]=(2*rgba[i*4]+7*rgba[i*4+1]+rgba[i*4+2])/10;
      const classify=pico.unpack_cascade(Int8Array.from(atob(model),c=>c.charCodeAt(0)));
      const hits=pico.run_cascade({pixels,nrows:height,ncols:width,ldim:width},classify,
        {shiftfactor:0.08,minsize:32,maxsize:Math.min(width,height),scalefactor:1.12});
      const boxes=pico.cluster_detections(hits,0.2).filter(b=>b[3]>=35).sort((a,b)=>a[1]-b[1]);
      const {tf,nets}=faceapi;
      // Tensor-only inference never creates DOM media elements.
      faceapi.env.setEnv({Image:class {},Video:class {},Canvas:self.OffscreenCanvas || class {},ImageData});
      await tf.setBackend('cpu');
      const bytes=Uint8Array.from(atob(weights),c=>c.charCodeAt(0));
      nets.faceLandmark68TinyNet.loadFromWeightMap(tf.io.decodeWeights(bytes.buffer,manifest));
      const faces=[];
      for(const [cy,cx,size] of boxes) {
        const input=new Int32Array(112*112*3);
        for(let y=0;y<112;y++) for(let x=0;x<112;x++) {
          const i=4*(Math.floor(cy+(y/112-0.5)*size)*width+Math.floor(cx+(x/112-0.5)*size));
          input.set(rgba.subarray(i,i+3),3*(y*112+x));
        }
        const tensor=tf.tensor3d(input,[112,112,3],'int32');
        const result=await nets.faceLandmark68TinyNet.detectLandmarks(tensor);
        tensor.dispose();
        const points=result.positions.map(p=>[(cx+(p.x/112-0.5)*size)/width,(cy+(p.y/112-0.5)*size)/height]);
        faces.push({x:cx/width,y:cy/height,w:size/width,h:size/height,points});
      }
      postMessage({faces});
    } catch(e) { postMessage({error:String(e.stack||e)}); }
  }
  function find(img,done) {
    const cv=document.createElement('canvas'),scale=Math.min(1,640/Math.max(img.width,img.height));
    const width=cv.width=Math.max(1,Math.round(img.width*scale)), height=cv.height=Math.max(1,Math.round(img.height*scale));
    const g=cv.getContext('2d');
    g.drawImage(img,0,0,width,height);
    const rgba=g.getImageData(0,0,width,height).data;
    const methods=['unpack_cascade','run_cascade','cluster_detections'].map(k=>k+':'+pico[k]).join(',');
    const {source,weights,manifest}=landmarkBundle;
    const code=source+'\n;const pico={'+methods+'};onmessage='+infer.toString();
    const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
    let worker;
    try { worker=new Worker(url); } finally { URL.revokeObjectURL(url); }
    const timer=setTimeout(()=>{
      stop();
      done({error:'Landmark analysis timed out'});
    },30000);
    const stop=()=>{clearTimeout(timer);worker.terminate();};
    worker.onerror=e=>{stop();done({error:e.message});};
    worker.onmessage=e=>{stop();done(e.data);};
    worker.postMessage({width,height,rgba,model:faceModel,weights,manifest},[rgba.buffer]);
    return stop;
  }

  // Rasterize facial regions once per analysis, rather than testing every
  // landmark against every cell. Coordinates stay relative to the original.
  function regions(grid,faces) {
    const {cols,rows,cellW,cellH,sample:s}=grid;
    const detail=new Float32Array(cols*rows), mask=new Float32Array(detail.length);
    function stamp(x,y,w,h,level,field) {
      const cx=(s.dx+x*s.dw)/cellW-0.5,cy=(s.dy+y*s.dh)/cellH-0.5;
      const rx=Math.max(1,w*s.dw/cellW),ry=Math.max(1,h*s.dh/cellH);
      for(let j=Math.max(0,Math.floor(cy-ry));j<=Math.min(rows-1,cy+ry);j++)
        for(let i=Math.max(0,Math.floor(cx-rx));i<=Math.min(cols-1,cx+rx);i++){
          const k=j*cols+i;
          const a=1-((i-cx)/rx)**2-((j-cy)/ry)**2;
          field[k]=Math.max(field[k],Math.min(level,a*level*(field===mask?3:1)));
        }
    }
    for(const f of faces) {
      stamp(f.x,f.y,f.w*.8,f.h,1,mask);
      f.points.forEach(([x,y],i)=>stamp(x,y,f.w*.095,f.h*.075,i<17 ? .35 : i<36 ? .65 : 1,detail));
    }
    return {detail,mask};
  }

  function frame(state,view,index) {
    const faces=state.faces, s=state.grid.sample;
    state.zoomMax=2.35;
    if(!faces || !faces.length || !s || state.focusLock) return;
    const selected=faces[index];
    const group=selected?[selected]:faces;
    const range=(axis,size,offset,span,limit)=>{
      const lo=Math.max(0,offset+span*Math.min(...group.map(f=>f[axis]-.59*f[size])));
      const hi=Math.min(limit,offset+span*Math.max(...group.map(f=>f[axis]+.59*f[size])));
      return [lo,hi];
    };
    const [l,r]=range('x','w',s.dx,s.dw,view.w);
    const [t,b]=range('y','h',s.dy,s.dh,view.h);
    const z=state.zoomMax=Math.max(1,Math.min(2.35,view.w/(r-l),view.h/(b-t)));
    // Scaling about F gives a viewport starting at (1-1/z)*F.
    const pivot=(a,b,n)=>z<=1?n/2:Math.min(n,Math.max(0,((a+b)/2-n/(2*z))/(1-1/z)));
    state.focus={x:pivot(l,r,view.w),y:pivot(t,b,view.h)};
  }

  function shade(cell,sample,cols,rgb,blend) {
    const i=4*(cell.fine!=null?cell.fine:(cell.gy*cols+cell.gx));
    const channel=k=>Math.round(rgb[k]+(sample.data[i+k]-rgb[k])*blend);
    return 'rgb('+channel(0)+','+channel(1)+','+channel(2)+')';
  }

  function glyphs(grid,ramp) {
    const error=new Float32Array(grid.cols*grid.rows);
    const candidates=['—','/','|','\\'].map((ch,index)=>{
      const sets=['-_=~','/','|!Il1','\\'];
      return ramp.reduce(function (out,c,i){ if(sets[index].indexOf(c)!==-1) out.push(i); return out; },[]);
    });
    return (k,td,dx,dy)=>{
      const n=ramp.length,w=grid.cols;
      const ideal=Math.min(n-1,Math.max(0,td*(n-1)+error[k]));
      let gi=Math.round(ideal);
      if(Math.hypot(dx,dy)>.16) {
        const group=Math.abs(dx)>2*Math.abs(dy)?2:Math.abs(dy)>2*Math.abs(dx)?0:dx*dy>0?1:3;
        const best=candidates[group].reduce((a,b)=>Math.abs(b-ideal)<Math.abs(a-ideal)?b:a,Infinity);
        if(Math.abs(best-ideal)<n*.19) gi=best;
      }
      const delta=Math.min(1,Math.max(-1,ideal-gi))/16;
      if(k%w<w-1) {error[k+1]+=7*delta;error[k+w+1]+=delta;}
      if(k%w) error[k+w-1]+=3*delta;
      error[k+w]+=5*delta;
      return gi;
    };
  }
  return {find,regions,frame,shade,glyphs};
})();
