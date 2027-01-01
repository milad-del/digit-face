// Local-only portrait analysis. Keep the input bounded even for large photos.
const Portrait = (() => {
  let worker;
  function detect(pico, model, image) {
    const bytes = Int8Array.from(atob(model), ch => ch.charCodeAt(0));
    const classify = pico.unpack_cascade(bytes);
    const hits = pico.run_cascade(image, classify, {
      minsize: 32, maxsize: Math.min(image.ncols, image.nrows),
      scalefactor: 1.12, shiftfactor: 0.08
    });
    const best = pico.cluster_detections(hits, 0.2).sort((a,b) => b[3]-a[3])[0];
    if (!best || best[3] < 35) return null;
    const [y,x,size] = best;
    return {x:x/image.ncols, y:y/image.nrows, w:size/image.ncols, h:size/image.nrows};
  }

  function cancel() {
    if (worker) worker.terminate();
    worker = null;
  }

  function find(img, done) {
    cancel();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 420 / Math.max(img.width, img.height));
    const w = canvas.width = Math.max(1, Math.round(img.width*scale));
    const h = canvas.height = Math.max(1, Math.round(img.height*scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img,0,0,w,h);
    const data = ctx.getImageData(0,0,w,h).data;
    const pixels = new Uint8Array(w*h);
    for (let i=0; i<pixels.length; ++i)
      pixels[i] = (2*data[i*4]+7*data[i*4+1]+data[i*4+2])/10;
    const image = {pixels, nrows:h, ncols:w, ldim:w};
    // A blob worker also works when the app is opened directly via file://.
    function fallback() {
      cancel();
      let face = null;
      try { face = detect(pico, faceModel, image); } catch {}
      done(face);
    }
    try {
      const methods = ['unpack_cascade','run_cascade','cluster_detections']
        .map(key => key + ':' + pico[key].toString()).join(',');
      const source = 'const pico={' + methods + '};onmessage=e=>postMessage((' +
        detect.toString() + ')(pico,e.data.model,e.data.image));';
      const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
      try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
      worker.onmessage = e => { cancel(); done(e.data); };
      worker.onerror = fallback;
      worker.postMessage({model:faceModel, image});
    } catch { fallback(); }
  }

  // Separable box blur with clamped borders for a soft, inexpensive backdrop.
  function blur(values,w,h,r) {
    let src = values;
    for (const horizontal of [true,false]) {
      const dst = new Float32Array(src.length);
      const length = horizontal ? w : h, step = horizontal ? 1 : w;
      for (let i=0; i<(horizontal ? h : w); i++) {
        const base = horizontal ? i*w : i;
        const at = j => src[base+step*Math.max(0,Math.min(length-1,j))];
        let sum = 0;
        for (let j=-r; j<=r; j++) sum += at(j);
        for (let j=0; j<length; j++) {
          dst[base+j*step] = sum/(2*r+1);
          sum += at(j+r+1)-at(j-r);
        }
      }
      src = dst;
    }
    return src;
  }

  function enhance(sample, grid, face, options, regions) {
    const {cols:w,rows:h,cellW,cellH} = grid;
    const {lums,dx,dy,dw,dh} = sample;
    const f = face || {x:0.5,y:0.46,w:0.52,h:0.5};
    const out = new Float32Array(lums.length);
    const bg = options.background === 'blur' ? blur(lums,w,h,Math.max(2,Math.round(w*0.024))) : null;
    for (let y=1; y<h-1; y++) for (let x=1; x<w-1; x++) {
      const i = y*w+x;
      const u = ((x+0.5)*cellW-dx)/dw, v = ((y+0.5)*cellH-dy)/dh;
      const X = (u-f.x)/f.w, Y = (v-f.y)/f.h;
      const mask = regions ? regions.mask[i] : Math.max(0,Math.min(1,(1.1-Math.hypot(X*1.4,Y*1.12))*4));
      const a = lums[i-1], b = lums[i+1], c = lums[i-w], d = lums[i+w];
      let value = lums[i];
      if (regions) {
        const detail=regions.detail[i];
        value+=(value-(a+b+c+d)/4)*detail*(options.smart?1.45:0.72);
      } else if (options.smart) {
        const eyes = Math.exp(-35*(Y+0.13)**2);
        const mouth = Math.exp(-52*(Y-0.23)**2);
        value += (value-(a+b+c+d)/4)*mask*(0.65+eyes+mouth);
      }
      if (options.edges) value += 0.42*Math.hypot(a-b,c-d);
      if (bg) value = value*mask+bg[i]*(1-mask);
      if (options.background === 'isolate') value *= mask;
      out[i] = Math.max(0,Math.min(1,value));
    }
    return out;
  }
  return {find,cancel,enhance};
})();
