// A bounded point cloud shared by the WebGL and Canvas renderers.
// Every record is 24 floats: [fromX, fromY, toX, toY, angle, depth, light, radius,
// spin, tilt, wobble, seed, angularVel, delay, span, spare,
// oldLight, oldR, oldG, oldB, newLight, newR, newG, newB]. Positions are normalised
// to the stage; radius and wobble are in CSS pixels. The same formula is used by the
// shader, the canvas fallback and the per-style marks path, so the explosion and
// the mark morph look the same whichever renderer a style goes through.
const MotionFX = (() => {
  const REC = 24, STRIDE = REC * 4;
  let gl, program, buffer, checked = false, cloud, source, target, cloudLut, points, cloudW, cloudH;
  function init() {
    checked = true;
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('webgl',{alpha:true, antialias:false});
    if (!g) return;
    const p = g.createProgram();
    function attach(type, code) {
      const s = g.createShader(type);
      g.shaderSource(s,code);
      g.compileShader(s);
      if (!g.getShaderParameter(s,g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(s));
      g.attachShader(p,s);
      g.deleteShader(s);
    }
    attach(g.VERTEX_SHADER, `
      attribute vec4 ends;
      attribute vec4 info;
      attribute vec4 swirl;
      attribute vec4 phase;
      attribute vec4 oldT;      // x = light, yzw = rgb (0..255)
      attribute vec4 newT;
      uniform vec4 motion;      // gather: progress tau | otherwise: mix, swirl amount, depth, size
      uniform float gathering;  // 1 = staggered travel home, 0 = plain morph / swirl
      uniform float arcing;     // 1 = marks leave the old portrait and arc into the new one
      uniform vec2 pointer;
      uniform vec2 invView;
      uniform vec2 timeDust;
      varying vec3 vColor;
      varying float vLight;
      void main() {
        float s, q;
        if (gathering > 0.5) {
          // each point leaves after its own delay and is home after delay + span
          float raw = clamp((motion.x - phase.y) / phase.z, 0.0, 1.0);
          s = raw*raw*(3.0-2.0*raw);
          // a gather drifts in from the cloud (1-s); an arc leaves the old portrait
          // straight from its place, swells mid-flight and lands with no offset
          q = arcing > 0.5 ? 2.0*s*(1.0-s) : 1.0 - s;
        } else {
          s = motion.x;
          q = motion.y;
        }
        float depth = info.y;
        float z = 1.0 + depth*motion.z;
        vec2 pos = (mix(ends.xy,ends.zw,s)-0.5)*z + pointer*depth;
        float rr = info.w*q*sqrt(sqrt(max(q,0.0)))*(0.55+0.9*timeDust.y);
        float ang = info.x + q*swirl.x + timeDust.x*phase.x;
        pos += vec2(cos(ang)*rr*invView.x,
                    (sin(ang)*rr*swirl.y + sin(timeDust.x*1.3+swirl.w)*swirl.z*q)*invView.y);
        gl_Position = vec4(pos*vec2(2.,-2.),0.,1.);
        // the mark keeps the old portrait's tone at the start and the new one's at the end
        vLight = mix(oldT.x,newT.x,s);
        vColor = mix(oldT.yzw,newT.yzw,s)*(1.0/255.0);
        gl_PointSize = max(1.,motion.w*(0.4+vLight)*z);
      }`);
    attach(g.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec3 vColor;
      varying float vLight;
      void main() {
        float a = 1.-smoothstep(.28,.5,length(gl_PointCoord-.5));
        gl_FragColor = vec4(vColor,a*vLight);
      }`);
    g.linkProgram(p);
    if (!g.getProgramParameter(p,g.LINK_STATUS)) throw Error(g.getProgramInfoLog(p));
    gl=g; program=p; buffer=g.createBuffer();
    g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER,buffer);
    for (const [name,size,offset] of [['ends',4,0],['info',4,16],['swirl',4,32],['phase',4,48],['oldT',4,64],['newT',4,80]]) {
      const loc=g.getAttribLocation(p,name);
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc,size,g.FLOAT,false,STRIDE,offset);
    }
    g.enable(g.BLEND);
    g.blendFuncSeparate(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA,g.ONE,g.ONE_MINUS_SRC_ALPHA);
  }

  function rgbOf(lut,p) {
    if (!lut) return [255,255,255];
    const i = p.ci<0 ? 0 : p.ci>255 ? 255 : p.ci|0;
    return lut[i] || [255,255,255];
  }

  // pair every "from" point with a "to" point once per photo/style; the GPU path,
  // the canvas fallback and the per-style mark path all read the same records
  function syncCloud(from,to,w,h,lut) {
    if (source===from && target===to && cloudLut===lut && cloudW===w && cloudH===h) return;
    source=from; target=to; cloudLut=lut; cloudW=w; cloudH=h;
    points=Math.max(from.length,to.length);
    cloud=new Float32Array(points*REC);
    for (let i=0; i<points; i++) {
      const a=from[Math.floor(i*from.length/points)], b=to[Math.floor(i*to.length/points)];
      const ca=rgbOf(lut,a), cb=rgbOf(lut,b);
      cloud.set([a.x/w,a.y/h,b.x/w,b.y/h,
        b.ang,b.t-0.5,0.2+0.8*b.t,b.rad,
        b.spin,b.tilt,b.wob,b.k,
        b.angVel,b.delay,b.span,0,
        0.2+0.8*a.t,ca[0],ca[1],ca[2],0.2+0.8*b.t,cb[0],cb[1],cb[2]],i*REC);
    }
    if (gl) gl.bufferData(gl.ARRAY_BUFFER,cloud,gl.STATIC_DRAW);
  }

  // plain swirl: t morphs the base from the old to the new portrait and "burst" is
  // the swirl amount (0 = on the base, 1 = fully spread, like the intro cloud at the
  // start of its gather). Used by the explosion's fly-apart phase and the 3D parallax.
  // With "gather" (0..1) every point travels home on its own delay + span; "arc" makes
  // that travel an arc that starts and ends exactly on its mark (the mark morph).
  function draw(ctx,view,state,from,t,burst,depth,px,py,opacity,dust,gather,arc) {
    const to = state.particles;
    if (!to.length || opacity<=0) return;
    if (!from || !from.length) from=to;
    const {w,h} = view;
    const d = dust==null ? 0.6 : dust, dk = 0.55+0.9*d;
    if (!checked) { try { init(); } catch { gl=null; } }
    syncCloud(from,to,w,h,state.lutRGB);
    const tSec=performance.now()/1000;
    const size=Math.max(1.6, Math.sqrt(w*h/points)*0.56);
    const g = gather==null ? null : (gather<=0?0:gather>=1?1:gather);
    const arcing = g!=null && !!arc;
    ctx.save();
    ctx.globalAlpha=opacity;
    if (gl && !gl.isContextLost()) {
      if (gl.canvas.width!==w || gl.canvas.height!==h) {
        gl.canvas.width=w; gl.canvas.height=h;
        gl.viewport(0,0,w,h);
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      const loc=name=>gl.getUniformLocation(program,name);
      gl.uniform4f(loc('motion'),g==null?t:g,g==null?burst:0,depth,size);
      gl.uniform1f(loc('gathering'),g==null?0:1);
      gl.uniform1f(loc('arcing'),arcing?1:0);
      gl.uniform2f(loc('pointer'),px,py);
      gl.uniform2f(loc('invView'),1/w,1/h);
      gl.uniform2f(loc('timeDust'),tSec,d);
      gl.drawArrays(gl.POINTS,0,points);
      ctx.drawImage(gl.canvas,0,0);
    } else {
      for (let i=0; i<cloud.length; i+=REC) {
        let s, q;
        if (g==null) { s=t; q=burst>0?burst:0; }
        else {
          let raw=(g-cloud[i+13])/cloud[i+14];
          raw=raw<=0?0:raw>=1?1:raw;
          s=raw*raw*(3-2*raw); q=arcing?2*s*(1-s):1-s;
        }
        const dp=cloud[i+5], z=1+dp*depth;
        const rr=cloud[i+7]*q*Math.sqrt(Math.sqrt(q))*dk;
        const ang=cloud[i+4]+q*cloud[i+8]+tSec*cloud[i+12];
        const x=(cloud[i]*(1-s)+cloud[i+2]*s-0.5)*z+px*dp+Math.cos(ang)*rr/w;
        const y=(cloud[i+1]*(1-s)+cloud[i+3]*s-0.5)*z+py*dp+(Math.sin(ang)*rr*cloud[i+9]+Math.sin(tSec*1.3+cloud[i+11])*cloud[i+10]*q)/h;
        const light=cloud[i+16]*(1-s)+cloud[i+20]*s;
        ctx.fillStyle='rgb('+Math.round(cloud[i+17]*(1-s)+cloud[i+21]*s)+','+
          Math.round(cloud[i+18]*(1-s)+cloud[i+22]*s)+','+Math.round(cloud[i+19]*(1-s)+cloud[i+23]*s)+')';
        ctx.globalAlpha=opacity*light;
        ctx.fillRect((x+0.5)*w,(y+0.5)*h,size*z,size*z);
      }
    }
    ctx.restore();
  }
  // the same trajectory and depth as the shader, but every point is handed to
  // drawOne(particle, x, y, z, alphaMul) so a style can burst into its own
  // marks (glyphs, tiles, rings…) instead of generic glowing dots. A mark carries
  // the old portrait's look while it leaves and the new one's after it has turned,
  // so an explosion or a morph really is the old marks becoming the new marks.
  function marks(ctx,view,state,from,t,burst,depth,px,py,opacity,drawOne,dust,gather,arc) {
    const to = state.particles;
    if (!to.length || opacity<=0) return;
    if (!from || !from.length) from=to;
    const {w,h} = view;
    const d = dust==null ? 0.6 : dust, dk = 0.55+0.9*d;
    if (!checked) { try { init(); } catch { gl=null; } }
    syncCloud(from,to,w,h,state.lutRGB);
    const tSec=performance.now()/1000;
    const g = gather==null ? null : (gather<=0?0:gather>=1?1:gather);
    const arcing = g!=null && !!arc;
    for (let i=0, k=0; i<cloud.length; i+=REC, k++) {
      const a=from[Math.floor(k*from.length/points)];
      const p=to[Math.floor(k*to.length/points)];
      let s, q;
      if (g==null) { s=t; q=burst>0?burst:0; }
      else {
        let raw=(g-cloud[i+13])/cloud[i+14];
        raw=raw<=0?0:raw>=1?1:raw;
        s=raw*raw*(3-2*raw); q=arcing?2*s*(1-s):1-s;
      }
      const dp=cloud[i+5], z=1+dp*depth;
      const rr=cloud[i+7]*q*Math.sqrt(Math.sqrt(q))*dk;
      const ang=cloud[i+4]+q*cloud[i+8]+tSec*cloud[i+12];
      const x=((cloud[i]*(1-s)+cloud[i+2]*s-0.5)*z+px*dp+Math.cos(ang)*rr/w+0.5)*w;
      const y=((cloud[i+1]*(1-s)+cloud[i+3]*s-0.5)*z+py*dp+(Math.sin(ang)*rr*cloud[i+9]+Math.sin(tSec*1.3+cloud[i+11])*cloud[i+10]*q)/h+0.5)*h;
      // marks outside the stage or too faint to see are not worth a draw call
      const pad=16*z;
      if (x<-pad || x>w+pad || y<-pad || y>h+pad) continue;
      if (arcing) {
        // smooth hand-over from the old mark to the new one around mid-flight
        const wNew=s<=0.3?0:s>=0.7?1:(s-0.3)/0.4, wOld=1-wNew;
        if (wOld>0.03) { const mul=opacity*wOld*(0.2+0.8*a.t); if (a.a*mul>=0.012) drawOne(a,x,y,z,mul); }
        if (wNew>0.03) { const mul=opacity*wNew*(0.2+0.8*p.t); if (p.a*mul>=0.012) drawOne(p,x,y,z,mul); }
      } else {
        // one mark per point: the old one while it is still leaving, the new one after
        const ap=s<0.5?a:p;
        const mul=opacity*(0.2+0.8*ap.t);
        if (ap.a*mul<0.012) continue;
        drawOne(ap,x,y,z,mul);
      }
    }
  }
  function release() { source=target=cloud=cloudLut=null; cloudW=cloudH=0; }

  function rain(ctx,state,now) {
    const {cellH}=state.grid;
    const rows=state.grid.rows+18;
    ctx.save();
    ctx.font='500 '+cellH+'px monospace';
    ctx.textAlign='center';
    ctx.fillStyle='#a4ffbf';
    for (const c of state.cells) {
      const delta=(rows+((now*0.024+c.gx*87.41)%rows)-c.gy)%rows;
      if (delta>14) continue;
      ctx.globalAlpha=(1-delta/14)*c.a;
      ctx.fillText((c.gx+c.gy+Math.floor(now/170))%2,c.x,c.y);
    }
    ctx.restore();
  }
  return {draw,marks,release,rain};
})();
