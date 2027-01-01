const Studio = (() => {
  const get = id => document.getElementById(id);
  const styles = {
    matrix:['Matrix rain','Falling columns of green code.'],
    glitch:['Glitch','Broken scanlines and split channels.'],
    cyber:['Cyberpunk','Electric cyan and pink circuitry.'],
    watercolor:['Watercolor','Overlapping translucent washes.'],
    halftone:['Halftone','Variable dots on a print screen.'],
    binary:['Binary','A portrait in zeroes and ones.'],
    persian:['Persian','Light and shadow in Persian script.'],
    custom:['Your text','Use your own set of characters.']
  };
  const switches = names => Object.entries(names).map(([id,label]) =>
    `<label>${label}<input type="checkbox" id="${id}"></label>`).join('');
  const section = name => document.querySelector('[data-sec="'+name+'"]');
  document.querySelector('.style-grid').insertAdjacentHTML('beforeend',
    Object.entries(styles).map(([id,[name,desc]]) =>
      `<button class="style-card" data-style="${id}" aria-pressed="false">
       <span class="style-name">${name}</span><span class="style-desc">${desc}</span></button>`).join(''));
  section('style').querySelector('p').textContent='Your photo in each material. Choose a preview to render the full portrait.';
  document.querySelector('.panel-body').insertAdjacentHTML('beforebegin',`
    <div class="tools"><button id="undo" disabled>Undo</button><button id="redo" disabled>Redo</button>
    <button id="presets">Presets</button><button id="full">Full screen</button></div>`);
  get('viewer').insertAdjacentHTML('beforeend','<button class="btn-ghost" id="exitClean">Exit full screen</button>');
  section('tune').insertAdjacentHTML('afterbegin',`
    <div class="settings">
      <h3>Image engine</h3>
      <label>Rendering<select id="engine"><option value="classic">Classic</option><option value="advanced">Advanced</option></select></label>
      <div id="advancedTools" hidden>
        <label>Color Blend<input id="blend" type="range" min="0" max="100" value="50"><output id="blendOut">50%</output></label>
        <div class="blendEnds"><span>Artistic</span><span>Original</span></div>
        <h3>Face manager</h3>
        <div id="faceList" aria-label="Zoom target"></div>
      </div>
      <h3>Portrait</h3>
      ${switches({faceFocus:'Focus on face',smart:'Enhance eyes & lips',edges:'Emphasize edges',autoLight:'Balance light automatically'})}
      <label>Background<select id="background"><option value="keep">Original</option>
        <option value="blur">Blur</option><option value="isolate">Soft cutout</option></select></label>
      <span id="faceStatus" role="status" class="panel-note"></span>
      <label>Quality<select id="quality"><option value="auto">Automatic</option>
        <option value="full">Full</option><option value="eco">Lightweight</option></select></label>
      <h3 id="savedTitle">Saved settings</h3>
      <div class="preset-row"><input id="presetName" aria-label="Preset name" placeholder="Preset name" maxlength="40"><button id="savePreset">Save</button></div>
      <div class="preset-row"><select id="presetList" aria-label="Saved presets"></select>
        <button id="applyPreset">Apply</button><button id="deletePreset">Delete</button></div>
    </div>`);
  get('chars').maxLength=160;
  get('chars').dir='auto';
  const motion = section('motion');
  motion.querySelector('.motion-card').parentElement.insertAdjacentHTML('beforeend',[
    ['morph','Mark morph',"Move the chosen style's own marks from the old image into the new portrait."],
    ['burst','Explosion',"Scatter the portrait into the style's own marks and gather it back together."]
  ].map(([id,label,desc])=>`<button class="motion-card" data-transition="${id}" aria-pressed="false">
    <span class="motion-txt"><span class="motion-name">${label}</span>
    <span class="motion-desc">${desc}</span></span></button>`).join(''));
  motion.insertAdjacentHTML('afterbegin',`
    <div class="settings">
      <label>Duration<input type="range" min="0" max="60" id="duration" value="0"><output id="durationOut">Auto</output></label>
      <label>Speed<input type="range" min="50" max="200" step="5" id="speed" value="100"><output id="speedOut">1×</output></label>
      ${switches({depth:'3D mark parallax',wave:'Tap to create a wave'})}
      <button id="explode">Play explosion</button>
      <h3>Music response</h3>
      <input type="file" accept="audio/*" aria-label="Choose local audio" id="song">
      <audio id="player" controls hidden></audio>
      <p class="panel-note">Play a local track to pulse with the bass. Audio stays on your device and is not included in the video.</p>
      <h3>Photo transitions</h3>
    </div>`);

  const glyphs = {binary:'01',persian:'آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی',matrix:'01アイカナテサヨネホ'};
  function drawMark(g,c,x,y,w,h,mode,lut,ramp) {
    const tone=c.t, row=c.gy==null?Math.floor(y/h):c.gy, col=c.gx==null?Math.floor(x/w):c.gx;
    const random = ((Math.imul(row+17,7919)^Math.imul(col+9,104729))>>>0)%997/997;
    if (mode==='glitch' || mode==='cyber') g.globalAlpha *= Math.sqrt(tone);
    if (mode==='glitch') {
      // the centre slice carries the portrait's own tone; red and cyan fringes peek
      // out below and above it, widest in the shadows and thinnest in the highlights,
      // so bright skin stays soft while dark tones keep the chromatic glitch tint
      const offset = Math.sin(row*82.7)>0.78 ? w*2.4 : 0;
      const hc = h*(0.22+0.68*tone), top = y - hc*0.5 - h*0.02;
      const fringe = h*(0.30-0.22*tone);
      g.fillStyle='#ff255d'; g.fillRect(x+offset-w, top+hc-h*0.02, w*1.3, fringe+h*0.02);
      g.fillStyle='#28eeff'; g.fillRect(x+offset, top-fringe, w, fringe+h*0.02);
      g.fillStyle=c.color||lut[c.ci]; g.fillRect(x+offset-w/2, top, w, hc);
    } else if (mode==='cyber') {
      const hh = h * (0.34 + 0.56 * tone), bot = y + h * 0.42;
      g.fillStyle = c.color || lut[c.ci]; g.fillRect(x-w/2,bot-hh,w,hh);
      g.fillStyle=tone>0.7?'#fff4ff':random<0.42?'#ff32b5':'#05ddff';
      g.fillRect(x-w/2,bot-h*(0.10+0.36*tone),w,h*(0.10+0.36*tone));
      if ((row+col)%3===0) g.fillRect(x,y-h/2,w*0.24,h);
    } else if (mode==='watercolor') {
      g.globalAlpha*=0.19+tone*0.16;
      g.beginPath();
      g.ellipse(x+w*(random-0.5),y,w*(1.2+random),h*(0.7+tone),random*3,0,Math.PI*2);
      g.fill();
    } else if (mode==='halftone') {
      g.beginPath();
      g.arc(x+(row%2)*w*0.5,y,Math.sqrt(tone)*w*0.84,0,Math.PI*2);
      g.fill();
    } else {
      const chars=glyphs[mode];
      if (mode==='matrix' && !c.color) g.fillStyle='rgb(38,'+Math.round(60+195*tone)+',98)';
      const ch=chars ? chars[Math.floor(random*chars.length)] : ramp[c.gi];
      g.fillText(ch,x,y+h*0.035);
      // fixed-alphabet styles: the same stroke the app set for this tone step
      if (chars) { g.strokeStyle = g.fillStyle; g.strokeText(ch,x,y+h*0.035); }
    }
  }

  return {styles,drawMark,glyphs};
})();
