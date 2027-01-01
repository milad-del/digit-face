(() => {
  'use strict';

  /* ============================================================
     helpers
     ============================================================ */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const easeZoom = (p) => p * p * (3 - 2 * p);

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(ix, iy) {
    let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    const top = a + (b - a) * ux, bot = c + (d - c) * ux;
    return top + (bot - top) * uy;
  }

  /* ============================================================
     constants & look
     ============================================================ */
  const FONT_STACK = '"IBM Plex Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
  // punctuation → letters → shade blocks: ink is measured below, so the heaviest
  // marks (the blocks) land at the top and bright tones can actually read as bright
  const GLYPH_POOL = '.,:;!|/-_~+*=^()[]{}<>iltfrjvxzsaceoynuwhbdpqgkXYZUVWCOQ0#&%@$░▒▓█';
  const CHAR_ASPECT = 0.60;          // cell width / cell height
  const MAX_PARTICLES = 14000;
  // stochastic dither: a stable per-cell hash in [-0.5, 0.5). The marks form a dense
  // measured ladder, so the threshold only ever swaps a cell between two neighbours.
  function cellNoise(gx, gy) {
    let h = Math.imul(gx, 374761393) ^ Math.imul(gy, 668265263) ^ 0x5bd1e995;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296 - 0.5;
  }
  // The OS preference only picks the starting state; the in-app switches stay in
  // control afterwards so motion can always be turned back on.
  const reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const REDUCED = !!(reduceQuery && reduceQuery.matches);

  // warm monochrome palette: near-black → umber → rose-taupe → cream.
  // Midtones matched to the reference video's skin patches (R:G:B ≈ 1 : 0.78 : 0.67).
  const PAL_STOPS = [
    [0.00, 22, 15, 12],
    [0.10, 60, 42, 34],
    [0.28, 120, 90, 76],
    [0.48, 178, 142, 122],
    [0.70, 226, 200, 180],
    [0.88, 250, 236, 222],
    [1.00, 255, 249, 242],
  ];
  const PAL_CSS = new Array(256);
  (function buildPalette() {
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let a = PAL_STOPS[0], b = PAL_STOPS[PAL_STOPS.length - 1];
      for (let k = 0; k < PAL_STOPS.length - 1; k++) {
        if (t >= PAL_STOPS[k][0] && t <= PAL_STOPS[k + 1][0]) { a = PAL_STOPS[k]; b = PAL_STOPS[k + 1]; break; }
      }
      const f = (t - a[0]) / ((b[0] - a[0]) || 1);
      PAL_CSS[i] = 'rgb(' + Math.round(lerp(a[1], b[1], f)) + ',' + Math.round(lerp(a[2], b[2], f)) + ',' + Math.round(lerp(a[3], b[3], f)) + ')';
    }
  })();

  /* ============================================================
     dom
     ============================================================ */
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const canvas = $('stage');
  const ctx = canvas.getContext('2d');
  const els = {
    landing: $('landing'), pick: $('pick'), sample: $('sample'), file: $('fileInput'),
    viewer: $('viewer'), fileName: $('fileName'), newPhoto: $('newPhoto'),
    replay: $('replay'), hold: $('hold'), holdLbl: $('holdLbl'), holdIcon: $('holdIcon'), save: $('save'),
    record: $('record'), compare: $('compare'),
    zoom: $('zoomToggle'),
    detail: $('detail'), detailOut: $('detailOut'),
    contrast: $('contrast'), contrastOut: $('contrastOut'),
    exposure: $('exposure'), exposureOut: $('exposureOut'),
    zoomSpeed: $('zoomSpeed'), zoomSpeedOut: $('zoomSpeedOut'),
    dust: $('dust'), dustOut: $('dustOut'),
    motion: $('motion'), motionLbl: $('motionLbl'),
    scatter: $('scatter'), scatterLbl: $('scatterLbl'),
    chars: $('chars'),
    reduceMotion: $('reduceMotion'),
    toast: $('toast'), spec: $('specGlyphs'), dropveil: $('dropveil'), vTop: document.querySelector('.v-top'),
    panel: $('panel'), panelToggle: $('panelToggle'), panelClose: $('panelClose'),
    panelTabs: Array.prototype.slice.call(document.querySelectorAll('.panel-tab')),
    panelSecs: Array.prototype.slice.call(document.querySelectorAll('.panel-sec')),
    styleBtns: Array.prototype.slice.call(document.querySelectorAll('.style-card')),
    motionBtns: Array.prototype.slice.call(document.querySelectorAll('.motion-card')),
  };

  /* ============================================================
     state
     ============================================================ */
  const view = { w: 1, h: 1, dpr: 1 };
  const STYLES = ['stipple', 'letters', 'particles', 'mosaic', 'lines', 'diamonds', 'stitch', 'stars', 'rings', ...Object.keys(Studio.styles)];
  const STIP_CHUNK = 160;   // grain cells painted per pixel block (bounds the temp pixel buffer)
  const TRANSITIONS = ['dust', 'fade', 'slide', 'zoom', 'blinds', 'iris', 'tiles', 'morph', 'burst'];
  const TRANS_DUR = { dust: 3400, fade: 1100, slide: 950, zoom: 1100, blinds: 1300, iris: 1250, tiles: 1400, morph: 2400, burst: 2400 };
  const params = {
    // Advanced is the default engine and Detail starts at full: the most detailed
    // portrait the grid can build. Both can still be lowered in Tune.
    engine:'advanced', blend:50, faceFocus:false, smart:false, edges:false, autoLight:false, background:'keep',
    quality:'auto', speed:100, duration:0, wave:false, depth:false,
    detail: 1, contrast: 0.5, exposure: 0.5, zoom: !REDUCED, zoomSpeed: 0.58, dust: 0.6, motion: !REDUCED, scatter: !REDUCED, mode: 'stipple', transition: 'dust', text: '', compare: false, compareX: 0.5 };
  const state = {
    img: null, name: '', url: '',
    seed: 20261228,
    ramp: [],
    rampEpoch: 0,
    tone: null,           // measured tone response: { key, inv, max }
    lutRGB: null,         // the same ramp as [r,g,b] triples, for the pixel painter
    field: null,          // { cols, rows, t, a } tone field of the portrait (grain painter)
    grid: null,           // { cellW, cellH, cols, rows }
    cells: [],            // lit cells of the portrait
    particles: [],        // formation particles
    cache: null,          // cached final portrait (offscreen canvas)
    lut: PAL_CSS,         // colour ramp of the portrait (warm monochrome)
    dustColor: '#f8e8cd', // colour of the gathering dust
    focus: { x: 0, y: 0 },
    focusLock: false,     // true once the user picks a focus point (kept across re-draws/resizes)
    phase: 'idle',        // 'idle' | 'intro' | 'trans' | 'settled'
    mouse: { x: 0, y: 0, active: false },
    scatterDirty: false,
    scatterMoved: false,
    introStart: 0, introDur: 3400,
    introOld: null,       // previous portrait melting under a fresh dust gathering
    transition: null,     // active photo-change transition
    zoomProg: 0, zoomMax: 2.35, paused: false,
  };

  /* ============================================================
     canvas sizing
     ============================================================ */
  function measureView() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, lightDevice() ? 1 : 2);
    view.w = w; view.h = h; view.dpr = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }

  /* ============================================================
     idle dust on the landing page (tiny squares of warm light)
     ============================================================ */
  const dust = [];
  function initDust() {
    dust.length = 0;
    const rnd = mulberry32(11235813);
    const n = window.innerWidth < 700 ? 46 : 88;
    for (let i = 0; i < n; i++) {
      dust.push({
        u: rnd(), v: rnd(), k: rnd() * 90,
        s: 0.6 + rnd() * rnd() * 1.8,
        a: 0.05 + rnd() * 0.34,
        vx: (rnd() - 0.5) * 0.012,
        vy: -0.004 - rnd() * 0.011,
      });
    }
  }
  function drawDust(now, dt) {
    const t = now / 1000;
    const w = view.w, h = view.h;
    ctx.fillStyle = '#f6e4c6';
    for (let i = 0; i < dust.length; i++) {
      const d = dust[i];
      if (dt > 0) {
        const ang = (vnoise(d.u * 3.2 + 7.3, d.v * 3.2 + t * 0.045) - 0.5) * 2.4 + Math.sin(t * 0.25 + d.k) * 0.5;
        d.u += (Math.cos(ang) * 0.006 + d.vx) * dt;
        d.v += (Math.sin(ang) * 0.005 + d.vy) * dt;
        if (d.u < -0.03) d.u += 1.06;
        if (d.u > 1.03) d.u -= 1.06;
        if (d.v < -0.03) d.v += 1.06;
        if (d.v > 1.03) d.v -= 1.06;
      }
      const tw = 0.55 + 0.45 * Math.sin(t * 0.7 + d.k * 3.1);
      ctx.globalAlpha = clamp(d.a * tw, 0, 1);
      const r = d.s;
      ctx.fillRect(d.u * w - r, d.v * h - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
  }

  /* ============================================================
     glyph ramp (measured ink, so density is always sorted)
     ============================================================ */
  function measureRamp() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 72;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.font = '500 52px ' + FONT_STACK;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#fff';
    const pool = (params.text && params.text.trim()) ? Array.from(new Set(params.text)).filter((ch) => ch.trim() !== '' || ch === ' ') : Array.from(GLYPH_POOL);
    const items = [];
    for (const ch of pool) {
      c.clearRect(0, 0, 72, 72);
      c.fillText(ch, 36, 38);
      const data = c.getImageData(0, 0, 72, 72).data;
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      items.push({ ch, ink: sum });
    }
    items.sort((a, b) => a.ink - b.ink);
    state.ramp = items.map((o) => o.ch);
    state.rampEpoch++;
    state.tone = null;
    fillSpecimen();
  }

  function fillSpecimen() {
    const box = els.spec;
    if (!box) return;
    box.textContent = '';
    const ramp = state.ramp;
    if (!ramp.length) return;
    const count = Math.min(12, ramp.length);
    for (let i = 0; i < count; i++) {
      // a one-character custom set has nothing to spread out: show it once
      const k = count === 1 ? 0 : Math.round(i * (ramp.length - 1) / (count - 1));
      const span = document.createElement('span');
      span.textContent = ramp[k];
      const t = count === 1 ? 0.8 : 0.22 + (i / (count - 1)) * 0.78;
      span.style.color = PAL_CSS[Math.round(clamp(t, 0, 1) * 255)];
      box.appendChild(span);
    }
  }

  /* ============================================================
     grain painter (stipple): film grain, continuous in tone
     Every pixel takes the photograph's tone at its position, modulated by a soft
     noise field that lives on a ~1.3 px lattice and is interpolated with a smoothstep.
     That gives the mottled, rounded 1–2 px speckle of the reference video instead of
     hard single-pixel dither, and the grain is as dense in shadows as in light.
     The swing stays well under 100% of the local tone so midtones read as a velvety
     stipple (flat skin patches in the reference swing ≈ 0.5–1.6× their mean) rather
     than salt-and-pepper, which is what the old ±125% swing produced once the tone
     curve pushed shadows up.
     ============================================================ */
  const GRAIN_PX = 1.3;      // speckle pitch in device pixels (video: 1–2 px)
  const GRAIN_AMP = 0.82;    // brightness swing of the grain, relative to the local tone
  // bilinear value noise in [-1, 1], anchored to absolute device pixels so the grain
  // never crawls when the cache is rebuilt
  function grainNoise(x, y) {
    return vnoise(x, y) * 2 - 1;
  }
  // map a rendered value (0..1) to premultiplied-ready rgba bytes, fading into the ink
  // background at the very bottom so dark areas stay clean black with no brown veil
  function grainAlpha(v) {
    return v <= 0 ? 0 : v >= 0.05 ? 255 : Math.round(smooth(0, 0.05, v) * 255);
  }
  // paint a pw×ph device-pixel patch of grain at origin (c0, r0) in cells. With no tone
  // field it renders a flat tone (tConst, aConst) — that is how the tone curve is measured.
  function paintGrainPatch(g, c0, r0, pw, ph, cs, cellW, cellH, cols, rows, field, tConst, aConst) {
    const rgb = state.lutRGB;
    if (!rgb || pw < 1 || ph < 1) return;
    const px0 = Math.round(c0 * cellW * cs), py0 = Math.round(r0 * cellH * cs);
    const chunk = Math.max(1, Math.min(ph, Math.floor(65536 / pw)));
    const buf = new Uint8ClampedArray(pw * chunk * 4);
    const fT = field ? field.t : null, fA = field ? field.a : null;
    const invG = 1 / GRAIN_PX;
    for (let y0 = 0; y0 < ph; y0 += chunk) {
      const hn = Math.min(chunk, ph - y0);
      if (y0 > 0) buf.fill(0);
      for (let yy = 0; yy < hn; yy++) {
        const yg = y0 + yy;
        const yc = (yg + 0.5) / cs;
        const v = yc / cellH - 0.5;
        let ry0 = Math.floor(v), fy = v - ry0;
        if (ry0 < 0) { ry0 = 0; fy = 0; }
        if (ry0 > rows - 1) { ry0 = rows - 1; fy = 0; }
        const ry1 = Math.min(rows - 1, ry0 + 1);
        const rowA = ry0 * cols, rowB = ry1 * cols;
        const dst = yy * pw * 4;
        const ny = (py0 + yg + 0.5) * invG;
        for (let xx = 0; xx < pw; xx++) {
          const xc = (xx + 0.5) / cs;
          const u = xc / cellW - 0.5;
          let rx0 = Math.floor(u), fx = u - rx0;
          if (rx0 < 0) { rx0 = 0; fx = 0; }
          if (rx0 > cols - 1) { rx0 = cols - 1; fx = 0; }
          const rx1 = Math.min(cols - 1, rx0 + 1);
          let t, a;
          if (fT) {
            const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
            t = fT[rowA + rx0] * w00 + fT[rowA + rx1] * w10 + fT[rowB + rx0] * w01 + fT[rowB + rx1] * w11;
            a = fA[rowA + rx0] * w00 + fA[rowA + rx1] * w10 + fA[rowB + rx0] * w01 + fA[rowB + rx1] * w11;
          } else { t = tConst; a = aConst; }
          const tone = t * a;
          if (tone <= 0.004) continue;
          // the swing narrows as the tone climbs, so highlights keep a little texture
          // without clipping (measured in the reference: grain std ≈ 0.11 of tone on
          // bright skin vs ≈ 0.2 on midtones — highlights are noticeably calmer)
          const amp = GRAIN_AMP * (1 - 0.85 * smooth(0.40, 0.85, tone));
          let val = tone * (1 + amp * grainNoise((px0 + xx + 0.5) * invG, ny));
          if (val <= 0) continue;
          if (val > 1) val = 1;
          const al = grainAlpha(val);
          if (al <= 0) continue;
          const c = rgb[(val * 255 + 0.5) | 0];
          const o = dst + xx * 4;
          if(field && advanced() && params.blend) {
            const data=state.grid.sample.data, mix=params.blend/100;
            const base=4*((fy<.5?rowA:rowB)+(fx<.5?rx0:rx1));
            for(let channel=0;channel<3;channel++) buf[o+channel]=lerp(c[channel],data[base+channel],mix);
            buf[o+3]=al;
            continue;
          }
          buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; buf[o + 3] = al;
        }
      }
      // the last chunk can be shorter than chunk: build the ImageData over exactly pw×hn pixels
      g.putImageData(new ImageData(new Uint8ClampedArray(buf.buffer, 0, pw * hn * 4), pw, hn), px0, py0 + y0);
    }
  }

  /* ============================================================
     grid + analysis: photograph → cells
     ============================================================ */
  function setupGrid() {
    // one density schedule for every style, so each material carries the same
    // photographic detail (pitch ≈ 0.0017–0.0045 of the stage width across Detail,
    // ~3–4 px on a laptop at the default Detail): the grain painter uses square
    // cells, the mark styles a 0.6 aspect, both drawn from the same cell budget
    const target = Math.max(12000, lerp(36000, 132000, params.detail)) * (view.w * view.h) / 891000;
    if (params.mode === 'stipple') {
      const budget = Math.min(target, lightDevice() ? 64000 : 200000);
      let cellH = Math.sqrt((view.w * view.h) / budget);
      cellH = Math.max(1.8, cellH);
      const cols = Math.max(1, Math.round(view.w / cellH));
      const rows = Math.max(1, Math.round(view.h / cellH));
      state.grid = { cellW: view.w / cols, cellH: view.h / rows, cols, rows };
      return;
    }
    // every mark costs one draw call, so the mark grid tops out a little lower
    const budget = Math.min(target, lightDevice() ? 48000 : 110000);
    let cellH = Math.sqrt((view.w * view.h) / (CHAR_ASPECT * budget));
    cellH = Math.max(2.2, cellH);
    const cols = Math.max(1, Math.round(view.w / (cellH * CHAR_ASPECT)));
    const rows = Math.max(1, Math.round(view.h / cellH));
    state.grid = { cellW: view.w / cols, cellH: view.h / rows, cols, rows };
  }

  /* ============================================================
     tone response: what luminance does a tone step actually produce?
     The marks are tiny, so a cell at tone 1 only shows about half a cell of
     ink. Render a strip of every tone step with the real marks, palette and
     cell size, measure what lands on screen, and invert that curve: the
     portrait then asks for the tone whose ink equals the photo's brightness.
     ============================================================ */
  const TONE_STEPS = 33, TONE_LUT_N = 1024, INK_BG_LUM = 0.024;   // 0.024 = luminance of --ink (#070605)
  function calibrateTone(cellW, cellH, cs) {
    const mode = params.mode, ramp = state.ramp, n = ramp.length, lut = state.lut;
    const key = 's2|' + mode + '|' + cellW.toFixed(3) + '|' + cellH.toFixed(3) + '|' + cs.toFixed(3) + '|' + state.rampEpoch + '|' + lut[0] + lut[128] + lut[255];
    if (state.tone && state.tone.key === key) return state.tone.inv;
    let cov = null, ink = null;
    // measurement window: 12×4 cells for the mark modes, a 120×40 px patch for the grain
    // (roughly the same 48-cell area at its 4.5 px pitch), both far wider than one mark
    const R = new Float32Array(TONE_STEPS);
    const measure = (d, sw, sh) => {
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3] / 255;
        sum += a * (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255 + (1 - a) * INK_BG_LUM;
      }
      return sum / (sw * sh);
    };
    if (mode === 'stipple') {
      // the grain painter averages over real pixels: a fixed 120×40 px patch is measured
      // at 1:1, so the result does not depend on the (tiny) cell size
      const sw = 120, sh = 40;
      const strip = document.createElement('canvas');
      strip.width = Math.round(sw * cs);
      strip.height = Math.round(sh * cs);
      const g = strip.getContext('2d', { willReadFrequently: true });
      const one = document.createElement('canvas');
      one.width = sw; one.height = sh;
      const v = one.getContext('2d', { willReadFrequently: true });
      v.imageSmoothingEnabled = true;
      v.imageSmoothingQuality = 'high';
      for (let k = 0; k < TONE_STEPS; k++) {
        const t = k / (TONE_STEPS - 1);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, strip.width, strip.height);
        paintGrainPatch(g, 0, 0, strip.width, strip.height, cs, cellW, cellH, 1, 1, null, t, 1);
        v.clearRect(0, 0, sw, sh);
        v.drawImage(strip, 0, 0, sw, sh);
        R[k] = measure(v.getImageData(0, 0, sw, sh).data, sw, sh);
      }
    } else {
      const cols = 12, rows = 4;   // a whole 4×4 Bayer tile wide, so the dither averages out
      const sw = Math.max(1, Math.round(cols * cellW)), sh = Math.max(1, Math.round(rows * cellH));
      const strip = document.createElement('canvas');
      strip.width = Math.max(1, Math.round(cols * cellW * cs));
      strip.height = Math.max(1, Math.round(rows * cellH * cs));
      const g = strip.getContext('2d', { willReadFrequently: true });
      const one = document.createElement('canvas');
      one.width = sw; one.height = sh;
      const v = one.getContext('2d', { willReadFrequently: true });
      v.imageSmoothingEnabled = true;
      v.imageSmoothingQuality = 'high';
      const probe = { x: 0, y: 0, t: 0, a: 1, gi: 0, ci: 255 };
      // one pass over the 33 tone steps with a caller-chosen ink
      const runStrip = (inkAt, out) => {
        for (let k = 0; k < TONE_STEPS; k++) {
          const t = k / (TONE_STEPS - 1);
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.clearRect(0, 0, strip.width, strip.height);
          g.setTransform(cs, 0, 0, cs, 0, 0);
          if (isText(mode)) {
            g.font = '500 ' + (cellH * 1.1) + 'px ' + FONT_STACK;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
          }
          probe.t = t;
          probe.a = smooth(0.012, 0.085, t);
          probe.ci = inkAt(k, t);
          for (let gy = 0; gy < rows; gy++) {
            for (let gx = 0; gx < cols; gx++) {
              probe.gi = clamp(Math.floor(t * n + cellNoise(gx, gy)), 0, n - 1);
              drawScatterCell(g, probe, (gx + 0.5) * cellW, (gy + 0.5) * cellH, cellW, cellH, mode, lut);
            }
          }
          g.globalAlpha = 1;
          v.clearRect(0, 0, sw, sh);
          v.drawImage(strip, 0, 0, sw, sh);
          out[k] = measure(v.getImageData(0, 0, sw, sh).data, sw, sh);
        }
      };
      // pass 1: cream ink measures how much of each cell the mark covers. The ink
      // for each step is then chosen to hold that step's own brightness (dark tones
      // draw with dark umber ink, light tones with cream), the way the grain does,
      // instead of every mark being cream and only its size changing.
      const white = new Float32Array(TONE_STEPS);
      runStrip(() => 255, white);
      const lumW = state.palLum ? state.palLum[255] : 0.975;
      cov = new Float32Array(TONE_STEPS);
      ink = new Uint8Array(TONE_STEPS);
      for (let k = 0; k < TONE_STEPS; k++) {
        const t = k / (TONE_STEPS - 1);
        cov[k] = clamp((white[k] - INK_BG_LUM) / (lumW - INK_BG_LUM), 0, 1);
        ink[k] = paletteIndexForLum(lumW * t);
      }
      // pass 2: the real ink of every step, measured the same way
      runStrip((k) => ink[k], R);
    }
    // a heavier glyph can never read darker: drop the small dips the measurement has
    for (let k = 1; k < TONE_STEPS; k++) if (R[k] < R[k - 1]) R[k] = R[k - 1];
    // invert the curve: displayed brightness → tone step (how much ink to ask for)
    const inv = new Float32Array(TONE_LUT_N);
    let j = 0;
    for (let i = 0; i < TONE_LUT_N; i++) {
      const s = i / (TONE_LUT_N - 1);
      if (s <= R[0]) { inv[i] = 0; continue; }
      if (s >= R[TONE_STEPS - 1]) { inv[i] = 1; continue; }
      while (j < TONE_STEPS - 2 && R[j + 1] < s) j++;
      const spanL = R[j + 1] - R[j];
      inv[i] = (j + (spanL > 1e-6 ? (s - R[j]) / spanL : 0)) / (TONE_STEPS - 1);
    }
    state.tone = { key, inv, resp: R, max: R[TONE_STEPS - 1], cov, ink };
    return inv;
  }

  // nearest ramp entry for a wanted ink luminance (the ramp brightens monotonically)
  function paletteIndexForLum(L) {
    const lums = state.palLum;
    if (!lums) return clamp(Math.round(L * 255), 0, 255);
    let lo = 0, hi = 255;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lums[mid] < L) lo = mid + 1; else hi = mid;
    }
    if (lo > 0 && Math.abs(lums[lo - 1] - L) <= Math.abs(lums[lo] - L)) lo--;
    return lo;
  }
  // ink palette index for a tone step; the grain styles keep their continuous ramp
  function toneInk(t) {
    const ink = state.tone && state.tone.ink;
    if (!ink) return clamp(Math.round((0.06 + 0.94 * Math.pow(t, 0.9)) * 255), 0, 255);
    const x = clamp(t, 0, 1) * (TONE_STEPS - 1);
    const k = Math.min(TONE_STEPS - 2, Math.floor(x));
    return Math.round(lerp(ink[k], ink[k + 1], x - k));
  }

  // A new photo, resize or change in grid geometry creates a fresh grid.
  // Tone, palette and character changes can reuse its sampled luminance.
  function sampleGrid(img, grid) {
    const { cellW, cellH, cols, rows } = grid;
    const { w, h } = view;
    const iw = img.naturalWidth || img.width || 1;
    const ih = img.naturalHeight || img.height || 1;

    // fit the photo inside the stage, centered; the rest stays dark
    const fit = Math.min(w / iw, h / ih);
    const dw = iw * fit, dh = ih * fit;
    const dx = (w - dw) / 2, dy = (h - dh) / 2;

    // sample the photo at grid resolution
    const sc = document.createElement('canvas');
    sc.width = cols; sc.height = rows;
    const sx = sc.getContext('2d', { willReadFrequently: true });
    sx.imageSmoothingEnabled = true;
    sx.imageSmoothingQuality = 'high';
    sx.drawImage(img, dx / cellW, dy / cellH, dw / cellW, dh / cellH);
    const data = sx.getImageData(0, 0, cols, rows).data;

    const gx0 = Math.max(0, Math.floor(dx / cellW) - 1);
    const gx1 = Math.min(cols, Math.ceil((dx + dw) / cellW) + 1);
    const gy0 = Math.max(0, Math.floor(dy / cellH) - 1);
    const gy1 = Math.min(rows, Math.ceil((dy + dh) / cellH) + 1);

    const lums = new Float32Array(cols * rows);
    const hist = new Uint32Array(256);
    let counted = 0;
    for (let gy = gy0; gy < gy1; gy++) {
      for (let gx = gx0; gx < gx1; gx++) {
        const o = (gy * cols + gx) * 4;
        const al = data[o + 3] / 255;
        if (al < 0.01) continue;
        const l = ((0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255) * al;
        lums[gy * cols + gx] = l;
        hist[Math.min(255, Math.round(l * 255))]++;
        counted++;
      }
    }
    if (!counted) return null;

    // auto levels: read the photo's own black and white points so dark or dim
    // photographs stretch over the whole palette instead of being crushed to black.
    // The dark end clips only 0.75% (2% swallowed soft shadows); the light end 2%.
    let acc = 0, p98 = 0, p02 = 0;
    const edgeHi = Math.max(1, counted * 0.02);
    const edgeLo = Math.max(1, counted * 0.0075);
    for (let v = 255; v >= 0; v--) {
      acc += hist[v];
      if (acc >= edgeHi) { p98 = v / 255; break; }
    }
    acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= edgeLo) { p02 = v / 255; break; }
    }
    const hi = Math.max(p98, p02 + 0.05);
    const spanL = 1 / (hi - p02);
    return { data, dx, dy, dw, dh, gx0, gx1, gy0, gy1, lums, p02, spanL };
  }

  function analyze() {
    const { img, grid } = state;
    if (!img || !grid || !state.ramp.length) return;
    const mode = params.mode;
    const { w, h } = view;
    const { cellW, cellH, cols, rows } = grid;
    if (!grid.sample) grid.sample = sampleGrid(img, grid);
    const sample = grid.sample;
    if (!sample) {
      state.cells = [];
      state.field = null;
      state.cache = null;
      return;
    }
    const { dx, dy, dw, dh, gx0, gx1, gy0, gy1, p02, spanL } = sample;
    const regions=advanced() && state.faces.length ? Advanced.regions(grid,state.faces) : null;
    const detailThreshold=lightDevice() ? .72 : .42;
    const glyph=advanced() && ['letters','custom'].includes(mode)?Advanced.glyphs(grid,state.ramp):null;
    const lums = regions || params.edges || params.smart || params.background!=='keep'
      ? Portrait.enhance(sample,grid,state.face,params,regions) : sample.lums;
    // contrast = neutral gamma at 50, flatter below, deeper shadows above
    // exposure = brightness in half stops around 50
    // Both paths share the same contrast gain, so Auto light keeps its neutral at 50 too.
    const contrastGain = Math.pow(2, ((params.contrast == null ? 0.5 : params.contrast) - 0.5) * 2.2);
    let gamma = contrastGain;
    const lift = Math.pow(2, ((params.exposure == null ? 0.5 : params.exposure) - 0.5) * 1.8);
    if (params.autoLight) {
      let sum=0,count=0;
      for (const l of lums) if (l>0) { sum+=clamp((l-p02)*spanL,0,1); count++; }
      const mean=clamp(sum/(count||1),0.05,0.95);
      gamma=clamp(Math.log(0.46)/Math.log(mean),0.45,2.4)*contrastGain;
    }
    const cs = Math.max(1, Math.min(2.35 * view.dpr, Math.sqrt(cacheBudget() / (w * h))));
    const tone = calibrateTone(cellW, cellH, cs);
    const TN = TONE_LUT_N - 1;
    const ramp = state.ramp;
    const n = ramp.length;
    const rnd = mulberry32((0x9e3779b9 ^ Math.imul(state.seed, 2654435761)) | 0);
    const fwX = 0.11, fwY = 0.10;
    const cells = [];
    const fieldT = mode === 'stipple' ? new Float32Array(cols * rows) : null;
    const fieldA = mode === 'stipple' ? new Float32Array(cols * rows) : null;
    let sw = 0, sfx = 0, sfy = 0;

    for (let gy = gy0; gy < gy1; gy++) {
      for (let gx = gx0; gx < gx1; gx++) {
        const raw = lums[gy * cols + gx];
        if (raw <= 0) continue;
        const cx = (gx + 0.5) * cellW;
        const cy = (gy + 0.5) * cellH;
        const u = (cx - dx) / dw;
        const v = (cy - dy) / dh;
        if (u <= 0 || u >= 1 || v <= 0 || v >= 1) continue;

        // soft edges: the photograph melts into the night
        const feather = smooth(0, fwX, u) * smooth(0, fwX, 1 - u) * smooth(0, fwY, v) * smooth(0, fwY, 1 - v);
        if (feather <= 0.002) continue;

        // target brightness on screen: levels → contrast gamma → exposure, fading at the edges
        let s = clamp((raw - p02) * spanL, 0, 1);
        s = Math.min(1, Math.pow(s, gamma) * lift);
        s *= feather;
        if (s <= INK_BG_LUM) continue;
        // ask the calibrated response curve which tone step gives that much light
        const t = tone[Math.min(TN, Math.round(s * TN))];
        if (t <= 0.002) continue;

        const a = smooth(0.012, 0.085, t);
        if (a <= 0.004) continue;

        // stochastic dithering picks the mark; grain keeps it alive
        const jit = (rnd() - 0.5) * 0.045;
        const td = clamp(t + jit, 0, 1);
        const index=gy*cols+gx;
        const gi = glyph?glyph(index,td,(lums[index+1]||0)-(lums[index-1]||0),
          (lums[index+cols]||0)-(lums[index-cols]||0)):clamp(Math.floor(td * n + cellNoise(gx, gy)), 0, n - 1);
        const ci = toneInk(t);

        const mark={ x: cx, y: cy, t, a, gi, ci, gx, gy, sx: 0, sy: 0, svx: 0, svy: 0, px: 0, py: 0 };
        if(regions && regions.detail[index]>detailThreshold && mode!=='stipple' && cellH>=2.8) {
          // Four independently sampled marks preserve fine structure around landmarks:
          // each half-cell runs the same tone pipeline as a full cell, so the marks
          // around eyes and lips stay on the portrait's own tonal ladder.
          if(!grid.fine) grid.fine=sampleGrid(img,{cols:cols*2,rows:rows*2,cellH:cellH/2,cellW:cellW/2});
          for(let j=0;j<2;j++) for(let i=0;i<2;i++) {
            const fine=(gy*2+j)*cols*2+gx*2+i;
            let sv=clamp((grid.fine.lums[fine]-p02)*spanL,0,1);
            sv=Math.min(1,Math.pow(sv,gamma)*lift)*feather;
            if(sv<=INK_BG_LUM) continue;
            const tv=tone[Math.min(TN,Math.round(sv*TN))];
            if(tv<=0.002) continue;
            const av=smooth(0.012,0.085,tv);
            if(av<=0.004) continue;
            cells.push({...mark,small:true,fine,a:av,x:cx+(i-.5)*cellW/2,y:cy+(j-.5)*cellH/2,
              t:tv,ci:toneInk(tv),
              gi:clamp(gi+Math.round((tv-t)*(n-1)),0,n-1)});
          }
        } else cells.push(mark);
        if (mode === 'stipple') { fieldT[gy * cols + gx] = t; fieldA[gy * cols + gx] = a; }
        const wgt = t * t;
        sw += wgt; sfx += cx * wgt; sfy += cy * wgt;
      }
    }

    if (mode === 'stipple') state.field = { cols, rows, t: fieldT, a: fieldA };
    else state.field = null;
    state.cells = cells;
    if(advanced()) {
      recolor();
      Advanced.frame(state,view,selectedFace);
      if(state.faces.length) return;
    }
    if (state.focusLock && state.img) return;   // keep the point the user picked
    if (params.faceFocus && state.face) {
      state.focus.x = dx+dw*state.face.x;
      state.focus.y = dy+dh*state.face.y;
      return;
    }
    if (sw > 0) {
      state.focus.x = clamp(sfx / sw, dx + dw * 0.30, dx + dw * 0.70);
      state.focus.y = clamp(sfy / sw, dy + dh * 0.28, dy + dh * 0.62);
    } else {
      state.focus.x = w / 2;
      state.focus.y = h / 2;
    }
  }

  /* ============================================================
     particles: one spark per lit cell
     ============================================================ */
  function buildParticles() {
    MotionFX.release();
    const w = view.w, h = view.h;
    const lit = state.cells.filter((c) => c.a > 0.05);
    let picked = lit;
    const dust = params.dust == null ? 0.6 : params.dust;
    // grain has no marks to draw, so it can afford the full GPU cloud; mark styles
    // draw each spark in canvas 2D, which needs a smaller cloud to stay fluid, and
    // the outline/fill shapes (stars, rings, watercolour…) need fewer still
    const heavy = params.mode === 'particles' || params.mode === 'diamonds' ||
      params.mode === 'stars' || params.mode === 'rings' || params.mode === 'watercolor' ||
      params.mode === 'halftone';
    const cloud = params.mode === 'stipple'
      ? (lightDevice() ? 5000 : MAX_PARTICLES)
      : (lightDevice() ? 1800 : (heavy ? 3200 : 6000));
    const maxP = Math.max(200, Math.round(cloud * (0.25 + 1.25 * dust)));
    if (lit.length > maxP) {
      // wide photos have more lit cells than we can afford sparks for. Take an
      // evenly spaced subset in scan order: the dust then covers the whole photo
      // instead of crowding into whichever rows come first.
      picked = new Array(maxP);
      const step = lit.length / maxP;
      for (let i = 0, acc = 0.5 * step; i < maxP; i++, acc += step) picked[i] = lit[Math.floor(acc)];
    }
    const rnd = mulberry32((0xC0FFEE ^ Math.imul(state.seed, 2246822519)) | 0);
    const ref = Math.min(w, h);
    const parts = new Array(picked.length);
    for (let i = 0; i < picked.length; i++) {
      const c = picked[i];
      const r1 = rnd(), r2 = rnd(), r3 = rnd(), r4 = rnd();
      parts[i] = {
        x: c.x, y: c.y, t: c.t, a: c.a,
        // mark description, so a spark can be drawn as its style's own mark
        gi: c.gi, ci: c.ci, color: c.color, small: c.small, gx: c.gx, gy: c.gy,
        ang: rnd() * Math.PI * 2,
        rad: ref * (0.06 + 0.62 * Math.pow(r2, 1.35)),
        spin: (1.4 + r3 * 3.4) * (r1 < 0.5 ? 1 : -1),
        angVel: (r4 - 0.5) * 0.9,
        // right side settles first, with a noisy wave across the frame
        delay: 0.06 + 0.36 * clamp(0.55 * (1 - c.x / w) + 0.45 * r1, 0, 1),
        span: 0.34 + 0.18 * r2,
        tilt: 0.45 + r3 * 0.5,
        wob: 10 + r3 * 26,
        k: r4 * 62.8,
      };
    }
    state.particles = parts;
  }

  /* ============================================================
     final portrait cache (one offscreen canvas, drawn once)
     ============================================================ */
  function renderCache() {
    requestFrame();
    previews();
    const w = view.w, h = view.h;
    if (!state.cells.length) { state.cache = null; syncUI(); return; }
    if (!state.cache) Promise.resolve().then(syncUI);
    const mode = params.mode;
    const cap = Math.sqrt(cacheBudget() / (w * h));
    // the grain field is one sample per css pixel: a full-detail buffer would be far
    // too large, and the zoom reads it as soft film grain anyway
    const cs = mode === 'stipple' ? 1 : Math.max(1, Math.min(2.35 * view.dpr, cap));
    const cw = Math.max(1, Math.round(w * cs));
    const ch = Math.max(1, Math.round(h * cs));
    let cv = state.cache;
    if (!cv || cv.width !== cw || cv.height !== ch) {
      cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
    }
    const c = cv.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cw, ch);
    c.setTransform(cs, 0, 0, cs, 0, 0);
    const { cellW, cellH, cols, rows } = state.grid;
    const cells = state.cells;

    if (mode === 'stipple') {
      // grain is painted per pixel straight onto the cache (no per-cell marks)
      if (state.field && state.lutRGB) paintGrainPatch(c, 0, 0, cw, ch, cs, cellW, cellH, cols, rows, state.field, 0, 0);
      state.cache = cv;
      return;
    }

    // every other mode draws through drawScatterCell so the cache, the hover scatter
    // and the tone calibration strip can never drift apart
    if (isText(mode)) {
      c.font = '500 ' + (cellH * 1.1) + 'px ' + FONT_STACK;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
    }
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      drawScatterCell(c, cell, cell.x, cell.y, cellW, cellH, mode, state.lut);
    }
    c.globalAlpha = 1;
    state.cache = cv;
  }

  /* ============================================================
     formation drawing
     ============================================================ */
  function drawIntro(u, now) {
    const w = view.w, h = view.h;
    // a previous portrait melts away under the gathering dust
    if (state.introOld) {
      const oa = 1 - smooth(0, 0.5, u);
      if (oa > 0.004) {
        const io = state.introOld;
        ctx.save();
        ctx.globalAlpha = oa;
        if (io.z !== 1) {
          ctx.translate(io.focus.x, io.focus.y);
          ctx.scale(io.z, io.z);
          ctx.translate(-io.focus.x, -io.focus.y);
        }
        ctx.drawImage(io.snap, 0, 0, w, h);
        ctx.restore();
      }
    }
    const parts = state.particles;
    const tSec = now / 1000;
    const appear = smooth(0, 0.20, u);
    const cacheA = smooth(0.72, 1.0, u);
    const cellH = state.grid ? state.grid.cellH : 8;
    const cellW = state.grid ? state.grid.cellW : 5;
    const mode = params.mode;
    const dust = params.dust == null ? 0.6 : params.dust;
    const partMul = appear * (1 - cacheA) * (0.35 + 1.15 * dust);

    if (partMul > 0.003) {
      if (mode === 'stipple') {
        // grain gathers as fine specks
        ctx.fillStyle = state.dustColor;
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          const raw = (u - p.delay) / p.span;
          const s = raw <= 0 ? 0 : raw >= 1 ? 1 : raw * raw * (3 - 2 * raw);
          const rem = 1 - s;
          const a = p.a * partMul * (0.50 + 0.50 * Math.min(1, s * 1.6 + appear * 0.35));
          if (a < 0.008) continue;
          const sizeK = 0.55 + 0.62 * p.t;
          let x = p.x, y = p.y;
          let r;
          if (rem > 0.0001) {
            const ang = p.ang + rem * p.spin + tSec * p.angVel;
            const rr = p.rad * rem * Math.sqrt(Math.sqrt(rem)) * (0.55 + 0.9 * dust);
            x = p.x + Math.cos(ang) * rr;
            y = p.y + Math.sin(ang) * rr * p.tilt + Math.sin(tSec * 1.3 + p.k) * p.wob * rem;
            r = cellH * (0.16 * rem + 0.14) * sizeK;
          } else {
            r = cellH * 0.14 * sizeK;
          }
          // off-stage specks cannot show: skip them before touching the canvas
          if (x + r < 0 || x - r > w || y + r < 0 || y - r > h) continue;
          ctx.globalAlpha = Math.min(1, a);
          ctx.fillRect(x - r, y - r, r * 2, r * 2);
        }
      } else {
        // every other style gathers as its own marks: letters fly in as glyphs,
        // mosaic as tiles, rings as rings — the same marks the portrait is made of.
        // The GPU draws the whole cloud in one instanced call; if WebGL2 is out,
        // the canvas-2D loop below draws the same marks one by one.
        const S = Math.min(2, view.dpr || 1);
        const BW = Math.max(2, Math.round(w * S)), BH = Math.max(2, Math.round(h * S));
        if (introGLFrame(parts, u, now, BW, BH) && dgl) {
          ctx.globalAlpha = 1;
          ctx.drawImage(dgl.cv, 0, 0, w, h);
        } else {
          markFont(ctx, mode, cellH);
          // the flying marks grow up to 1.5×, so their ink reach scales with that
          const padDef = INK_PAD[mode] || [3.6, 1.9];
          const reachX = padDef[0] * cellW * 1.5 + 1, reachY = padDef[1] * cellH * 1.5 + 1;
          for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            const raw = (u - p.delay) / p.span;
            const s = raw <= 0 ? 0 : raw >= 1 ? 1 : raw * raw * (3 - 2 * raw);
            const rem = 1 - s;
            const a = p.a * partMul * (0.50 + 0.50 * Math.min(1, s * 1.6 + appear * 0.35));
            if (a < 0.008) continue;
            let x = p.x, y = p.y;
            if (rem > 0.0001) {
              const ang = p.ang + rem * p.spin + tSec * p.angVel;
              const rr = p.rad * rem * Math.sqrt(Math.sqrt(rem)) * (0.55 + 0.9 * dust);
              x = p.x + Math.cos(ang) * rr;
              y = p.y + Math.sin(ang) * rr * p.tilt + Math.sin(tSec * 1.3 + p.k) * p.wob * rem;
            }
            // off-stage marks cannot show: skip them before touching the canvas
            if (x < -reachX || x > w + reachX || y < -reachY || y > h + reachY) continue;
            // marks sit a little larger while they fly, then settle to their exact size
            drawCloudMark(ctx, p, x, y, 1 + 0.5 * rem, Math.min(1, a));
          }
        }
      }
    }
    if (cacheA > 0.003 && state.cache) {
      ctx.globalAlpha = cacheA;
      ctx.drawImage(state.cache, 0, 0, w, h);
    }
    ctx.globalAlpha = 1;
  }

  /* ============================================================
     photo-change transitions (fade / slide / zoom / blinds)
     ============================================================ */
  function drawTransition(tr, p) {
    const w = view.w, h = view.h;
    const oldSnap = tr.old, newSnap = state.cache;
    const drawOld = (extra, zoomNow) => {
      if (!oldSnap) return;
      ctx.save();
      if (extra) extra();
      const F = tr.oldFocus || { x: w / 2, y: h / 2 };
      const z = zoomNow == null ? (tr.oldZ || 1) : zoomNow;
      if (z !== 1) {
        ctx.translate(F.x, F.y);
        ctx.scale(z, z);
        ctx.translate(-F.x, -F.y);
      }
      ctx.drawImage(oldSnap, 0, 0, w, h);
      ctx.restore();
    };
    const drawNew = (extra, alpha) => {
      if (!newSnap) return;
      ctx.save();
      if (extra) extra();
      ctx.globalAlpha = alpha == null ? 1 : alpha;
      ctx.drawImage(newSnap, 0, 0, w, h);
      ctx.restore();
    };

    if (tr.type==='morph') {
      // Mark morph: every mark lifts off the old portrait from exactly where it sat,
      // arcs to its place in the new portrait and turns into the new mark on the way.
      // The sharp new portrait only fades in once every mark has landed.
      const take = smooth(0, 0.12, p);       // marks take over from the old portrait
      const g = clamp(p / 0.9, 0, 1);        // the last mark (delay + span <= 0.94) is home by 0.9
      const hand = smooth(0.9, 1, p);        // sharp portrait takes over from the marks
      ctx.save();
      ctx.globalAlpha = 1 - take;
      drawOld();
      ctx.restore();
      drawMotion(ctx,tr.from,0,0,0,0,0,take*(1-hand),params.mode,g,true);
      drawNew(null,hand);
    } else if (tr.type==='burst') {
      // Explosion, in three acts, all with the style's own marks:
      //  1. fly apart — the marks peel off the old portrait and spread into the same
      //     cloud the intro starts from (the old portrait fades under them as they go)
      //  2. gather — the intro's own staggered swirl brings every mark home, onto the
      //     marks of the new portrait, so the portrait is built out of its marks
      //  3. hand over — only once every mark is home does the sharp portrait fade in
      const APART = 0.28, HOME = 0.84;
      const outA = smooth(0.03, 0.24, p);       // marks take over from the old portrait
      const hand = smooth(HOME, 1, p);          // sharp portrait takes over from the marks
      const show = outA * (1 - hand);
      // a new photo settles unzoomed while the old one was still zoomed in: the old
      // portrait pulls back to the full view as it dissolves, landing on its own marks
      let oldZoomNow = null;
      if (tr.dense && tr.dense.zoom !== tr.oldZ) {
        oldZoomNow = tr.oldZ + (tr.dense.zoom - tr.oldZ) * smooth(0.01, 0.2, p);
      }
      ctx.save();
      ctx.globalAlpha = 1 - outA;
      drawOld(null, oldZoomNow);
      ctx.restore();
      if (tr.dense) {
        // full-density hand-over: every lit cell of both portraits is its own tiny
        // mark, stamped into one software buffer and blitted once; the camera stays
        // where it was, so the marks and the sharp new portrait share the same zoom
        if (show > 0.003) {
          const layer = denseBurstFrame(tr.dense, p, show);
          if (layer) ctx.drawImage(layer, 0, 0, w, h);
        }
        const F = tr.dense.focus, dz = tr.dense.zoom;
        drawNew(() => {
          if (dz !== 1) {
            ctx.translate(F.x, F.y);
            ctx.scale(dz, dz);
            ctx.translate(-F.x, -F.y);
          }
        }, hand);
      } else {
        if (p < APART) {
          const q = smooth(0, APART, p);
          drawMotion(ctx,tr.from,0,q,q*0.5,0,0,show,params.mode);
        } else {
          const tau = clamp((p - APART) / (HOME - APART), 0, 1);
          drawMotion(ctx,tr.from,0,0,(1-tau)*0.5,0,0,show,params.mode,tau);
        }
        drawNew(null,hand);
      }
    } else if (tr.type === 'fade') {
      const e = smooth(0, 1, p);
      drawOld();
      drawNew(() => {
        const s = 1 + 0.03 * (1 - e);
        ctx.translate(w / 2, h / 2);
        ctx.scale(s, s);
        ctx.translate(-w / 2, -h / 2);
      }, e);
    } else if (tr.type === 'slide') {
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      drawOld(() => ctx.translate(-w * e, 0));
      drawNew(() => ctx.translate(w * (1 - e), 0), 1);
    } else if (tr.type === 'zoom') {
      const eo = 1 - Math.pow(1 - p, 3);
      drawOld(() => {
        ctx.globalAlpha = 1 - smooth(0.1, 0.85, p);
        const s = 1 + 0.45 * p * p;
        ctx.translate(w / 2, h / 2);
        ctx.scale(s, s);
        ctx.translate(-w / 2, -h / 2);
      });
      drawNew(() => {
        const s = 0.78 + 0.22 * eo;
        ctx.translate(w / 2, h / 2);
        ctx.scale(s, s);
        ctx.translate(-w / 2, -h / 2);
      }, smooth(0, 0.6, p));
    } else if (tr.type === 'blinds') {
      drawOld();
      if (newSnap) {
        const n = 12;
        const sh = h / n;
        for (let i = 0; i < n; i++) {
          const lp = smooth(0, 1, clamp((p - i * 0.035) / 0.58, 0, 1));
          if (lp <= 0.001) continue;
          const open = sh * lp;
          const y0 = i * sh + (sh - open) / 2;
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, y0, w, open);
          ctx.clip();
          ctx.drawImage(newSnap, 0, 0, w, h);
          ctx.restore();
        }
      }
    } else if (tr.type === 'iris') {
      drawOld();
      if (newSnap) {
        const R = smooth(0, 1, p) * Math.hypot(w, h) * 0.52;
        if (R > 0.5) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, R, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(newSnap, 0, 0, w, h);
          ctx.restore();
        }
      }
    } else if (tr.type === 'tiles') {
      drawOld();
      if (newSnap) {
        const cols = 8, rows = 10;
        const tw = w / cols, th = h / rows;
        const kx = newSnap.width / w, ky = newSnap.height / h;
        const pad = 0.6;
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < cols; i++) {
            const d = 0.30 * hash2(i * 7 + 3, j * 5 + 1) + 0.05 * (i / (cols - 1) + j / (rows - 1));
            const lp = smooth(0, 1, clamp((p - d) / 0.46, 0, 1));
            if (lp <= 0.001) continue;
            const sc = 0.55 + 0.45 * lp;
            const cw2 = tw * sc, ch2 = th * sc;
            const x0 = i * tw + (tw - cw2) / 2, y0 = j * th + (th - ch2) / 2;
            const sx = Math.max(0, i * tw * kx - pad * kx);
            const sy = Math.max(0, j * th * ky - pad * ky);
            const ex = Math.min(newSnap.width, (i + 1) * tw * kx + pad * kx);
            const ey = Math.min(newSnap.height, (j + 1) * th * ky + pad * ky);
            ctx.save();
            ctx.beginPath();
            ctx.rect(x0 - 0.4, y0 - 0.4, cw2 + 0.8, ch2 + 0.8);
            ctx.clip();
            ctx.drawImage(newSnap, sx, sy, ex - sx, ey - sy, i * tw - pad, j * th - pad, tw + pad * 2, th + pad * 2);
            ctx.restore();
          }
        }
      }
    }
  }

  /* ============================================================
     ui sync
     ============================================================ */
  function syncUI() {
    requestFrame();
    els.zoom.checked = params.zoom;
    if (els.motion) els.motion.checked = params.motion;
    if (els.motionLbl) els.motionLbl.textContent = params.motion ? 'On' : 'Off';
    if (els.reduceMotion) els.reduceMotion.checked = !params.motion;
    const canHold = !!state.img && params.zoom && params.motion && state.phase === 'settled' && state.zoomProg < 1;
    els.hold.disabled = !canHold;
    els.holdLbl.textContent = state.paused ? 'Resume' : 'Pause';
    els.holdIcon.innerHTML = state.paused
      ? '<path d="M5.3 3.2 12.4 8l-7.1 4.8z" fill="currentColor" stroke="none"/>'
      : '<path d="M5.6 3.4v9.2M10.4 3.4v9.2"/>';
    els.detailOut.textContent = els.detail.value;
    els.contrastOut.textContent = els.contrast.value;
    els.save.disabled = !(state.img && state.cache);
    if (els.record) els.record.disabled = recording || !(state.img && state.cache);
    if (els.compare) { els.compare.disabled = !(state.img && state.cache); els.compare.setAttribute('aria-pressed', params.compare ? 'true' : 'false'); els.compare.classList.toggle('is-on', params.compare); }
    if (els.scatter) { els.scatter.checked = params.scatter; if (els.scatterLbl) els.scatterLbl.textContent = params.scatter ? 'On' : 'Off'; }
  }

  /* ============================================================
     studio panels: style, motion, tune
     ============================================================ */
  let panelOpen = false;
  function openPanel(tab) {
    if (tab) setPanelTab(tab);
    panelOpen = true;
    body.classList.add('editing');
    previews();
    els.panel.classList.add('is-open');
    els.panel.setAttribute('aria-hidden', 'false');
    els.panelToggle.setAttribute('aria-expanded', 'true');
    els.panelToggle.classList.add('is-on');
    // focus the tab that is actually showing, not always the first one
    const activeTab = els.panelTabs.find((b) => b.classList.contains('is-on')) || els.panelTabs[0];
    const focusTab = () => {
      if (!panelOpen || !activeTab || document.activeElement === activeTab) return;
      activeTab.focus();
      // if the panel was not focusable yet, try once more on the next frame
      if (document.activeElement !== activeTab) requestAnimationFrame(() => { if (panelOpen) activeTab.focus(); });
    };
    setTimeout(focusTab, 0);
  }
  function closePanel(restoreFocus) {
    if (!panelOpen) return;
    const hadFocus = els.panel.contains(document.activeElement);
    if (hadFocus) document.activeElement.blur();
    panelOpen = false;
    body.classList.remove('editing');
    previewJob++;
    els.panel.classList.remove('is-open');
    els.panel.setAttribute('aria-hidden', 'true');
    els.panelToggle.setAttribute('aria-expanded', 'false');
    els.panelToggle.classList.remove('is-on');
    if (restoreFocus && hadFocus) els.panelToggle.focus();
  }
  function setPanelTab(tab) {
    els.panelTabs.forEach((b) => {
      const on = b.dataset.panel === tab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    els.panelSecs.forEach((s) => { s.hidden = s.dataset.sec !== tab; });
    document.querySelector('.panel-body').scrollTop=0;
    previews();
  }

  function setMode(mode) {
    if (!STYLES.includes(mode) || (params.mode === mode && mode!=='custom')) return;
    const grainWas = params.mode === 'stipple';
    const prevMode = params.mode;
    // changing style on a finished portrait plays the explosion: the previous
    // style's own marks peel off the old portrait, turn into the new style's
    // marks on the way and gather into the new portrait
    let oldSnap = null, oldZ = 1, oldFocus = null, oldParts = null, oldCells = null;
    if (params.motion && state.cache && state.img && state.phase === 'settled' && prevMode !== mode) {
      oldSnap = document.createElement('canvas');
      oldSnap.width = state.cache.width;
      oldSnap.height = state.cache.height;
      oldSnap.getContext('2d').drawImage(state.cache, 0, 0);
      oldZ = 1 + (state.zoomMax - 1) * easeZoom(state.zoomProg);
      oldFocus = { x: state.focus.x, y: state.focus.y };
      oldParts = state.particles;
      oldCells = state.cells;
    }
    params.mode = mode;
    if (mode==='custom') {
      setPanelTab('tune');
      els.chars.focus();
      els.chars.scrollIntoView({block:'center'});
    }
    // the grain mode uses square cells at its own pitch, the mark modes a fixed aspect
    if (grainWas !== (mode === 'stipple')) setupGrid();
    els.styleBtns.forEach((b) => {
      const on = b.dataset.style === mode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // each mode has its own ink coverage, so the tone curve is re-measured
    if (state.img) { analyze(); buildParticles(); renderCache(); }
    if (oldSnap) {
      // grain has no marks of its own, so the style hand-over only applies between
      // the mark styles; grain keeps the plain explosion
      const markHand = prevMode !== 'stipple' && mode !== 'stipple';
      // full-density hand-over: every lit cell of both portraits flies as its own
      // tiny mark (falls back to the sparse cloud for grain or if nothing is lit)
      const dense = markHand && oldCells ? buildDenseBurst(prevMode, oldCells, mode, oldZ, state.focus) : null;
      if (markHand && !dense) {
        for (let i = 0; i < oldParts.length; i++) oldParts[i].fm = prevMode;
      }
      state.phase = 'trans';
      state.ripple = null;
      state.introOld = null;
      // the dense hand-over keeps the camera where it is (no push-in replay and no
      // jump at the hand-over); the sparse cloud restarts unzoomed as before
      if (!dense) state.zoomProg = 0;
      state.transition = burstTransition(oldParts, oldSnap, oldZ, oldFocus, dense);
      syncUI();
      requestFrame();
    }
  }

  function setTransition(name) {
    if (TRANSITIONS.indexOf(name) === -1) return;
    params.transition = name;
    els.motionBtns.forEach((b) => {
      const on = b.dataset.transition === name;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  // the warm monochrome ramp is the one colour voice of the app
  function buildLut() {
    state.lut = PAL_CSS;
    state.dustColor = '#f8e8cd';
    // numeric copy of the ramp: the grain painter writes raw pixels and cannot use css strings
    state.lutRGB = state.lut.map((s) => {
      const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(s);
      return m ? [m[1] | 0, m[2] | 0, m[3] | 0] : [255, 255, 255];
    });
    // luminance of every ramp entry: the mark styles pick their ink by brightness,
    // so a tone step asks for the palette colour that has that much light in it
    state.palLum = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const p = state.lutRGB[i];
      state.palLum[i] = (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
    }
  }

  // ---- native app shell (Capacitor Android) ----------------------------------
  // The same page runs in the browser and inside the Android WebView. On the
  // phone there is no download link, so finished files go through the system
  // share sheet instead (save to gallery / files, or send straight on); the web
  // build keeps its plain download.
  function nativePlatform() {
    try {
      const C = window.Capacitor;
      return !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());
    } catch (e) { return false; }
  }
  function nativePlugin(name) {
    try {
      const C = window.Capacitor;
      if (!C) return null;
      if (C.Plugins && C.Plugins[name]) return C.Plugins[name];
      if (typeof C.registerPlugin === 'function') return C.registerPlugin(name);
    } catch (e) {}
    return null;
  }
  function nativeShareBase64(fname, b64) {
    const FS = nativePlugin('Filesystem'), SH = nativePlugin('Share');
    if (!FS || !SH || !b64) return Promise.reject(new Error('native plugins unavailable'));
    return FS.writeFile({ path: fname, data: b64, directory: 'CACHE' })
      .then((res) => SH.share({ title: fname, text: fname, files: [res.uri] }));
  }
  function nativeShareBlob(fname, blob) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        const b64 = s.slice(s.indexOf(',') + 1);
        nativeShareBase64(fname, b64).then(res, rej);
      };
      fr.onerror = () => rej(new Error('read failed'));
      fr.readAsDataURL(blob);
    });
  }

  // save the settled portrait as a PNG file
  function exportPng() {
    if (!state.img || !state.cache) { toast('Load a photo first.'); return; }
    const cv = document.createElement('canvas');
    cv.width = state.cache.width;
    cv.height = state.cache.height;
    const c = cv.getContext('2d');
    c.fillStyle = '#070605';
    c.fillRect(0, 0, cv.width, cv.height);
    c.drawImage(state.cache, 0, 0);
    const base = (state.name || 'portrait').replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'portrait';
    const fname = 'digit-face-' + base + '.png';
    const finish = (url, revoke) => {
      const a = document.createElement('a');
      a.href = url;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (revoke) setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Saved ' + fname);
    };
    const fail = () => toast('Could not save the image.');
    if (nativePlatform()) {
      // phone: hand the PNG to the system share sheet
      const sendNative = () => {
        try {
          const b64 = cv.toDataURL('image/png').split(',')[1] || '';
          toast('Preparing ' + fname + '…');
          nativeShareBase64(fname, b64)
            .then(() => toast('Choose where to save ' + fname))
            .catch(() => fail());
        } catch (e) { fail(); }
      };
      if (cv.toBlob) cv.toBlob((blob) => { if (blob) nativeShareBlob(fname, blob).then(() => toast('Choose where to save ' + fname), fail); else sendNative(); }, 'image/png');
      else sendNative();
      return;
    }
    if (cv.toBlob) {
      cv.toBlob((blob) => {
        if (!blob) { fail(); return; }
        finish(URL.createObjectURL(blob), true);
      }, 'image/png');
    } else {
      try { finish(cv.toDataURL('image/png'), false); } catch (e) { fail(); }
    }
  }

  // record the formation as a WebM video
  let recording = false;
  function exportVideo() {
    if (!state.img || !state.cache) { toast('Load a photo first.'); return; }
    if (recording) { toast('Already recording.'); return; }
    if (!canvas.captureStream) { toast('Video recording is not supported in this browser.'); return; }
    const MR = window.MediaRecorder;
    if (!MR) { toast('Video recording is not supported in this browser.'); return; }
    let mime = 'video/webm;codecs=vp9';
    if (!MR.isTypeSupported || !MR.isTypeSupported(mime)) mime = 'video/webm;codecs=vp8';
    if (!MR.isTypeSupported || !MR.isTypeSupported(mime)) mime = 'video/webm';
    // build the recorder before touching the state: an unsupported mime/constructor
    // must never leave "recording" stuck on
    let stream = null, rec = null;
    try {
      stream = canvas.captureStream(30);
      try { rec = new MR(stream, { mimeType: mime, videoBitsPerSecond: 4000000 }); }
      catch (e) { rec = new MR(stream); }
    } catch (e) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      toast('Video recording is not supported in this browser.');
      return;
    }
    const chunks = [];
    const stopTracks = () => { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {} };
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      recording = false;
      if (els.record) els.record.setAttribute('aria-busy', 'false');
      if (!chunks.length) { stopTracks(); toast('Recording produced no video.'); syncUI(); return; }
      const blob = new Blob(chunks, { type: mime });
      const base = (state.name || 'portrait').replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'portrait';
      const fname = 'digit-face-' + base + '.webm';
      if (nativePlatform()) {
        // phone: hand the recorded video to the system share sheet
        toast('Preparing ' + fname + '…');
        nativeShareBlob(fname, blob)
          .then(() => toast('Choose where to save ' + fname), () => toast('Could not save the video.'))
          .then(() => { stopTracks(); syncUI(); });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fname;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Saved ' + fname);
      stopTracks();
      syncUI();
    };
    try { rec.start(200); } catch (e) {
      stopTracks();
      toast('Could not start the recording.');
      return;
    }
    recording = true;
    if (els.record) els.record.setAttribute('aria-busy', 'true');
    toast('Recording 8 seconds…');
    // restart the formation so the recording captures it
    state.phase = 'intro';
    state.introStart = performance.now() + 90;
    state.zoomProg = 0;
    state.paused = false;
    state.transition = null;
    state.introOld = null;
    syncUI();
    setTimeout(() => { try { if (rec.state !== 'inactive') rec.stop(); } catch (e) {} }, 8000);
  }

  /* ============================================================
     hover scatter: draw one cell displaced (mirrors renderCache per-mode)
     ============================================================ */
  const studioModeCache = Object.create(null);
  function isStudioMode(mode) {
    let known = studioModeCache[mode];
    if (known === undefined) known = studioModeCache[mode] = Object.prototype.hasOwnProperty.call(Studio.styles, mode);
    return known;
  }
  // Ink reach of one mark around its cell centre, in cell widths / heights.
  // Hover scatter repaints only the area its moving marks touch, so these bounds
  // must cover the outermost pixel of every mark in each style (plus slack for
  // the half-size "small" detail marks, which are drawn at full reach scaled by ½).
  const INK_PAD = {
    letters: [1.05, 0.78], custom: [1.05, 0.78], matrix: [1.72, 1.36], binary: [1.72, 1.36], persian: [1.72, 1.36],
    mosaic: [0.52, 0.52], particles: [0.82, 0.50], lines: [0.60, 0.49], diamonds: [0.94, 0.68], stitch: [1.20, 0.90],
    stars: [1.36, 1.38], rings: [1.34, 1.06], glitch: [3.75, 0.68], cyber: [0.68, 0.56],
    watercolor: [2.76, 1.76], halftone: [1.36, 0.54],
  };
  function markFont(ctx, mode, cellH) {
    if (!isText(mode)) return;
    ctx.font = '500 ' + (cellH * 1.1) + 'px ' + FONT_STACK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  }
  // fixed-alphabet glyph styles (binary, persian, matrix) draw from a handful of
  // thin characters, which can never cover a cell on their own. The glyph grows and
  // thickens with the tone step, so the brightest step fills its cell like the other
  // marks and highlights keep their gradation instead of clipping.
  const GLYPH_ALPHABET = { binary: 1, persian: 1, matrix: 1 };
  function alphabetFont(ctx, cellW, cellH, t) {
    ctx.font = '500 ' + (cellH * (1.1 + 1.90 * t)).toFixed(2) + 'px ' + FONT_STACK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = cellW * (0.04 + 0.36 * t);
  }

  // outline/fill shapes are several path ops each, which is slow when thousands fly
  // at once: the moving cloud draws them from a handful of pre-rendered tone sprites
  const SPRITE_MODES = { particles: 1, diamonds: 1, stars: 1, rings: 1, watercolor: 1, halftone: 1 };
  const SPRITE_BUCKETS = 6;
  // one cache per style: a style hand-over draws the previous style's marks and
  // the new style's marks in the same frame, so a single slot would rebuild the
  // previous style's sprites on every mark
  let spriteCache = Object.create(null);
  // dense style-change explosion: every lit cell of both portraits flies as its own
  // tiny mark through a software pixel buffer (see the dense block below)
  let denseLayer = null, denseLayerCtx = null, denseImg = null, denseBuf = null, denseBW = 0, denseBH = 0;
  // hover scatter paints its vector marks on a software-backed scratch canvas and
  // blits the patched region onto the main canvas: direct vector marks on the GPU
  // canvas cost ~16µs each on ANGLE/D3D11, the software rasteriser does them far
  // faster and the blit is a few milliseconds
  let scatterScratch = null, scatterCtx = null;
  // last composed scatter frame: while the cursor rests still the displaced marks
  // stop changing, so the composed frame is kept and simply blitted back at 60fps
  let scatterHold = null, scatterHoldCtx = null, scatterSig = null;
  function cloudSprites(mode) {
    const { cellW, cellH } = state.grid;
    const s = Math.min(2, view.dpr || 1);
    const cached = spriteCache[mode];
    if (cached && cached.cw === cellW &&
        cached.ch === cellH && cached.s === s && cached.lut === state.lut) return cached;
    const ext = {
      particles: [cellW * 0.82, cellW * 0.82],
      diamonds: [cellW * 0.94, cellH * 0.68],
      stars: [cellW * 1.36, cellH * 1.38],
      rings: [cellW * 1.34, cellH * 0.72 + cellW * 0.34],
      watercolor: [cellW * 2.75, cellH * 1.75],
      halftone: [cellW * 1.38, cellW * 0.88],
    }[mode];
    const W = Math.ceil(2 * ext[0] * s) + 2, H = Math.ceil(2 * ext[1] * s) + 2;
    const tiles = [];
    for (let b = 0; b < SPRITE_BUCKETS; b++) {
      const tone = (b + 0.5) / SPRITE_BUCKETS;
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      g.setTransform(s, 0, 0, s, 0, 0);
      const cell = { t: tone, ci: Math.round(tone * 255), color: undefined, small: false, gx: 0, gy: 0, gi: 0, a: 1 };
      drawScatterCell(g, cell, W / (2 * s), H / (2 * s), cellW, cellH, mode, state.lut, 1);
      tiles.push({ cv, cx: W / (2 * s), cy: H / (2 * s), inv: 1 / s });
    }
    spriteCache[mode] = { mode, cw: cellW, ch: cellH, s, lut: state.lut, tiles };
    return spriteCache[mode];
  }
  // one flying mark: the style's own mark at (x, y), k times its resting size
  function drawCloudMark(ctx, p, x, y, k, alpha, markMode) {
    const mode = markMode || params.mode;
    if (SPRITE_MODES[mode]) {
      const sp = cloudSprites(mode);
      const tile = sp.tiles[Math.min(SPRITE_BUCKETS - 1, Math.floor(p.t * SPRITE_BUCKETS))];
      const kk = (p.small ? 0.5 : 1) * k;
      ctx.globalAlpha = alpha;
      ctx.drawImage(tile.cv, x - tile.cx * kk, y - tile.cy * kk, tile.cv.width * tile.inv * kk, tile.cv.height * tile.inv * kk);
      return;
    }
    const cellW = state.grid.cellW, cellH = state.grid.cellH;
    drawScatterCell(ctx, p, x, y, cellW * k, cellH * k, mode, state.lut, alpha);
  }

  /* ============================================================
     dense style-change explosion
     The intro builds a portrait out of its own marks; a style change does the same
     with every lit cell of both portraits (tens of thousands of tiny marks). Each
     mark is stamped into a software pixel buffer — a pre-rendered alpha mask tinted
     with the cell's exact blended colour, or baked colour for the multi-colour
     styles — and the buffer is blitted once per frame, so the full density costs a
     few milliseconds instead of tens of thousands of canvas calls.
     ============================================================ */
  const DENSE_MAX = 60000, DENSE_PIX = 1900000;
  const DENSE_SHAPE_N = 12, DENSE_COLOR_N = 16;
  // marks whose look does not come from the cell colour: matrix has its own green,
  // glitch/cyber split channels, watercolour and halftone carry their own alpha
  const DENSE_RGBA = { matrix: 1, glitch: 1, cyber: 1, watercolor: 1, halftone: 1 };
  // glyph studio styles pick their character from the cell's column and row
  const DENSE_GLYPH = { binary: 1, persian: 1, matrix: 1 };
  const denseStamps = Object.create(null);
  const denseRGB = new Map();

  function cssRGB(s) {
    let v = denseRGB.get(s);
    if (v) return v;
    const m = String(s || '').match(/-?\d+/g) || [255, 255, 255];
    v = [+m[0] || 0, +m[1] || 0, +m[2] || 0];
    denseRGB.set(s, v);
    return v;
  }

  // stamp set of one style at the current grid and buffer scale
  function denseStampSet(mode, cellW, cellH, scale) {
    const key = mode + '|' + cellW.toFixed(3) + '|' + cellH.toFixed(3) + '|' + scale.toFixed(3);
    let set = denseStamps[key];
    if (set) return set;
    const pad = INK_PAD[mode] || [3.6, 1.9];
    const cx = pad[0] * cellW + 1, cy = pad[1] * cellH + 1;
    const text = isText(mode);
    set = {
      mode, cellW, cellH, scale, cx, cy,
      w: Math.max(2, Math.ceil(2 * cx * scale)), h: Math.max(2, Math.ceil(2 * cy * scale)),
      rgba: !!DENSE_RGBA[mode],
      kind: DENSE_GLYPH[mode] ? 'studio' : (text && !DENSE_RGBA[mode]) || mode === 'letters' || mode === 'custom' ? 'gi' : 'tone',
      masks: new Map(), pos: null,
    };
    denseStamps[key] = set;
    return set;
  }

  // for the row/column glyph styles: a (col,row) that yields glyph g
  function denseGlyphPos(set, g) {
    if (!set.pos) {
      const chars = Studio.glyphs[set.mode] || '';
      const len = Math.max(1, chars.length);
      const pos = new Array(len).fill(null);
      for (let row = 0; row < 80 && pos.indexOf(null) !== -1; row++) {
        for (let col = 0; col < 80; col++) {
          const rnd = ((Math.imul(row + 17, 7919) ^ Math.imul(col + 9, 104729)) >>> 0) % 997 / 997;
          const k = Math.floor(rnd * len);
          if (k < len && !pos[k]) pos[k] = [col, row];
        }
      }
      set.pos = pos;
    }
    return set.pos[g] || set.pos.find(Boolean) || [0, 0];
  }

  function denseStamp(set, id) {
    let m = set.masks.get(id);
    if (m) return m;
    const small = id >= 4096, base = id & 4095;
    let tone, gi = 0, gx = 0, gy = 0;
    if (set.kind === 'tone') {
      tone = set.rgba ? (base + 0.5) / DENSE_COLOR_N : (base + 0.5) / DENSE_SHAPE_N;
    } else if (set.kind === 'gi') {
      tone = 0.5; gi = base;
    } else {
      let g = base;
      if (set.rgba) { g = Math.floor(base / DENSE_COLOR_N); tone = (base % DENSE_COLOR_N + 0.5) / DENSE_COLOR_N; }
      else tone = 0.5;
      const p = denseGlyphPos(set, g);
      gx = p[0]; gy = p[1];
    }
    const cv = document.createElement('canvas');
    cv.width = set.w; cv.height = set.h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.setTransform(set.scale, 0, 0, set.scale, 0, 0);
    markFont(g, set.mode, set.cellH);
    const cell = { t: tone, ci: Math.round(tone * 255), color: undefined, small, gx, gy, gi, a: 1 };
    drawScatterCell(g, cell, set.cx, set.cy, set.cellW, set.cellH, set.mode, state.lut, 1);
    const px = g.getImageData(0, 0, set.w, set.h).data;
    const n = set.w * set.h;
    if (set.rgba) {
      // premultiplied colour + alpha, straight from the mark's own colours
      const rgba = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        const al = px[i * 4 + 3];
        rgba[i * 4] = Math.round(px[i * 4] * al / 255);
        rgba[i * 4 + 1] = Math.round(px[i * 4 + 1] * al / 255);
        rgba[i * 4 + 2] = Math.round(px[i * 4 + 2] * al / 255);
        rgba[i * 4 + 3] = al;
      }
      m = { w: set.w, h: set.h, cx: set.cx, cy: set.cy, rgba };
    } else {
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i++) mask[i] = px[i * 4 + 3];
      m = { w: set.w, h: set.h, cx: set.cx, cy: set.cy, mask };
    }
    set.masks.set(id, m);
    return m;
  }

  // stamp id of one cell in a stamp set (shape/glyph/colour bucket + half-size flag)
  function denseKey(set, c) {
    let key;
    if (set.kind === 'tone') {
      key = set.rgba
        ? Math.min(DENSE_COLOR_N - 1, Math.max(0, Math.floor((c.ci || 0) * DENSE_COLOR_N / 256)))
        : Math.min(DENSE_SHAPE_N - 1, Math.max(0, Math.floor(clamp(c.t, 0, 0.9999) * DENSE_SHAPE_N)));
    } else if (set.kind === 'gi') {
      key = c.gi || 0;
    } else {
      const chars = Studio.glyphs[set.mode] || '';
      const row = c.gy == null ? 0 : c.gy, col = c.gx == null ? 0 : c.gx;
      const rnd = ((Math.imul(row + 17, 7919) ^ Math.imul(col + 9, 104729)) >>> 0) % 997 / 997;
      const gl = Math.floor(rnd * Math.max(1, chars.length));
      key = set.rgba
        ? gl * DENSE_COLOR_N + Math.min(DENSE_COLOR_N - 1, Math.max(0, Math.floor((c.ci || 0) * DENSE_COLOR_N / 256)))
        : gl;
    }
    return key + (c.small ? 4096 : 0);
  }

  /* ---- WebGL2 instanced stamping --------------------------------------------
     The dense bursts and the intro cloud draw every mark as a textured quad on
     the GPU instead of stamping pixels on the CPU. The marks are the same
     pre-rendered stamps (alpha mask or baked colour), sampled with NEAREST and
     blended premultiplied, so the picture is the same — but tens of thousands
     of marks cost a few milliseconds even on a phone. If WebGL2 is missing or
     the context is lost, the software path below takes over unchanged. ---- */
  const DGL_STRIDE = 12;          // floats per instance: x,y,k, sw,sh, u0,v0,uw,vh, r,g,b
  let dgl = null, dglFailed = false;

  function dglContext() {
    if (dgl || dglFailed) return dgl;
    try {
      const cv = document.createElement('canvas');
      const gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
      if (!gl) { dglFailed = true; return null; }
      const mk = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
        return sh;
      };
      const vs = '#version 300 es\n' +
        'layout(location=0) in vec2 aCorner;\n' +
        'layout(location=1) in vec2 aPos;\n' +
        'layout(location=2) in float aK;\n' +
        'layout(location=3) in vec2 aSize;\n' +
        'layout(location=4) in vec4 aUV;\n' +
        'layout(location=5) in vec3 aTint;\n' +
        'uniform vec2 uView;\n' +
        'out vec2 vUV; out vec3 vTint; out float vK;\n' +
        'void main(){\n' +
        '  vec2 p = aPos + aCorner * aSize;\n' +
        '  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);\n' +
        '  vUV = aUV.xy + aCorner * aUV.zw; vTint = aTint; vK = aK;\n' +
        '}';
      const fs = '#version 300 es\n' +
        'precision mediump float;\n' +
        'uniform sampler2D uAtlas;\n' +
        'in vec2 vUV; in vec3 vTint; in float vK;\n' +
        'out vec4 o;\n' +
        'void main(){\n' +
        '  vec4 t = texture(uAtlas, vUV);\n' +
        '  o = vec4(t.rgb * vTint * vK, t.a * vK);\n' +
        '}';
      const prog = gl.createProgram();
      gl.attachShader(prog, mk(gl.VERTEX_SHADER, vs));
      gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(0, 0);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 48, 0); gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 48, 8); gl.vertexAttribDivisor(2, 1);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 48, 12); gl.vertexAttribDivisor(3, 1);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 48, 20); gl.vertexAttribDivisor(4, 1);
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 3, gl.FLOAT, false, 48, 36); gl.vertexAttribDivisor(5, 1);
      gl.bindVertexArray(null);
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      // second texture for the intro cloud: the tiles and marks there scale smoothly
      const itex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, itex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const st = {
        cv, gl, prog, vao, buf, tex, itex,
        uView: gl.getUniformLocation(prog, 'uView'),
        uAtlas: gl.getUniformLocation(prog, 'uAtlas'),
        data: new Float32Array(0), texData: new Uint8Array(0),
      };
      cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); dglFailed = true; dgl = null; }, false);
      dgl = st;
      return st;
    } catch (err) {
      dglFailed = true;
      dgl = null;
      return null;
    }
  }

  function dglEnsure(st, floats) {
    if (st.data.length >= floats) return;
    const n = Math.max(floats, st.data.length ? st.data.length * 2 : 4096 * DGL_STRIDE);
    st.data = new Float32Array(n);
    const gl = st.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, st.buf);
    gl.bufferData(gl.ARRAY_BUFFER, n * 4, gl.DYNAMIC_DRAW);
  }

  // draw n instances of the current atlas and return false when the GL path is dead
  function dglDraw(st, n, BW, BH, tex) {
    const gl = st.gl;
    if (gl.isContextLost()) { dglFailed = true; dgl = null; return false; }
    if (st.cv.width !== BW || st.cv.height !== BH) { st.cv.width = BW; st.cv.height = BH; }
    gl.viewport(0, 0, BW, BH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (n > 0) {
      gl.useProgram(st.prog);
      gl.bindVertexArray(st.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, st.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, st.data, 0, n * DGL_STRIDE);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex || st.tex);
      gl.uniform2f(st.uView, BW, BH);
      gl.uniform1i(st.uAtlas, 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n);
      gl.bindVertexArray(null);
    }
    return !gl.isContextLost();
  }

  // upload a packed atlas (premultiplied RGBA bytes) to the shared texture
  function dglUploadAtlas(st, W, H, bytes, tex) {
    const gl = st.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex || st.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  }

  // shelf-pack stamps into one power-of-two atlas, upload it and return each
  // stamp's quad rectangle: w, h, u0, v0, uw, vh
  function dglPackAtlas(items, st, tex) {
    const order = items.map((_, i) => i).sort((a, b) => items[b].m.h - items[a].m.h || items[b].m.w - items[a].m.w);
    let maxW = 0;
    for (let i = 0; i < items.length; i++) if (items[i].m.w > maxW) maxW = items[i].m.w;
    let AW = 1024;
    while (AW < maxW + 2) AW <<= 1;
    let x = 0, y = 0, rowH = 0;
    for (let k = 0; k < order.length; k++) {
      const it = items[order[k]], pw = it.m.w + 2, ph = it.m.h + 2;
      if (x + pw > AW) { x = 0; y += rowH; rowH = 0; }
      it.x = x + 1; it.y = y + 1;
      x += pw;
      if (ph > rowH) rowH = ph;
    }
    const needH = y + rowH;
    let AH = 64;
    while (AH < needH) AH <<= 1;
    if (AW > 4096 || AH > 4096) return null;
    const bytes = new Uint8Array(AW * AH * 4);
    for (let k = 0; k < items.length; k++) {
      const it = items[k], m = it.m, w = m.w, h = m.h, ax = it.x, ay = it.y;
      if (m.mask) {
        const mask = m.mask;
        for (let yy = 0; yy < h; yy++) {
          let si = yy * w, di = ((ay + yy) * AW + ax) * 4;
          for (let xx = 0; xx < w; xx++, si++, di += 4) {
            const v = mask[si];
            bytes[di] = v; bytes[di + 1] = v; bytes[di + 2] = v; bytes[di + 3] = v;
          }
        }
      } else {
        const rgba = m.rgba;
        for (let yy = 0; yy < h; yy++) {
          let si = yy * w * 4, di = ((ay + yy) * AW + ax) * 4;
          for (let xx = 0; xx < w * 4; xx++, si++, di++) bytes[di] = rgba[si];
        }
      }
    }
    dglUploadAtlas(st, AW, AH, bytes, tex);
    const rect = new Float32Array(items.length * 6);
    for (let i = 0; i < items.length; i++) {
      const it = items[i], m = it.m;
      rect[i * 6] = m.w; rect[i * 6 + 1] = m.h;
      rect[i * 6 + 2] = it.x / AW; rect[i * 6 + 3] = it.y / AH;
      rect[i * 6 + 4] = m.w / AW; rect[i * 6 + 5] = m.h / AH;
    }
    return rect;
  }

  // pack the stamps of a dense burst (old + new style) into one atlas and build the
  // per-instance static tables: stamp rectangle per mark, tint per mark
  function dglBurstPlan(d, st) {
    const count = d.count, setOld = d.setOld, setNew = d.setNew;
    const items = [];
    const mapOld = new Map(), mapNew = new Map();
    const add = (set, map, key) => {
      let id = map.get(key);
      if (id !== undefined) return id;
      id = items.length;
      items.push({ m: denseStamp(set, key), x: 0, y: 0 });
      map.set(key, id);
      return id;
    };
    const oId = new Uint32Array(count), nId = new Uint32Array(count);
    const oKey = d.oKey, nKey = d.nKey;
    for (let i = 0; i < count; i++) {
      oId[i] = add(setOld, mapOld, oKey[i]);
      nId[i] = add(setNew, mapNew, nKey[i]);
    }
    const rect = dglPackAtlas(items, st, st.tex);
    if (!rect) return false;
    const oAttr = new Float32Array(count * 6), nAttr = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      oAttr.set(rect.subarray(oId[i] * 6, oId[i] * 6 + 6), i * 6);
      nAttr.set(rect.subarray(nId[i] * 6, nId[i] * 6 + 6), i * 6);
    }
    const oCol = new Float32Array(count * 3), nCol = new Float32Array(count * 3);
    const oldBaked = setOld.rgba, newBaked = setNew.rgba;
    const oR = d.oR, oG = d.oG, oB = d.oB, nR = d.nR, nG = d.nG, nB = d.nB;
    for (let i = 0, j = 0, k = 0; i < count; i++, j += 3, k += 6) {
      oCol[j] = oldBaked ? 1 : oR[i] / 255;
      oCol[j + 1] = oldBaked ? 1 : oG[i] / 255;
      oCol[j + 2] = oldBaked ? 1 : oB[i] / 255;
      nCol[j] = newBaked ? 1 : nR[i] / 255;
      nCol[j + 1] = newBaked ? 1 : nG[i] / 255;
      nCol[j + 2] = newBaked ? 1 : nB[i] / 255;
    }
    return { oAttr, nAttr, oCol, nCol, ocx: setOld.cx, ocy: setOld.cy, ncx: setNew.cx, ncy: setNew.cy };
  }

  function denseBurstFrameGL(st, d, gp, p, show, BW, BH) {
    const count = d.count, S = d.S, z = d.zoom, fx = d.focus.x, fy = d.focus.y;
    const APART = 0.28, HOME = 0.84;
    const tSec = performance.now() / 1000;
    const peel = p < APART;
    const q = peel ? smooth(0, APART, p) : 0;
    const tau = peel ? 0 : clamp((p - APART) / (HOME - APART), 0, 1);
    const dk = d.dk;
    const ox = d.ox, oy = d.oy, nx = d.nx, ny = d.ny;
    const ang0 = d.ang, rad = d.rad, spin = d.spin, angVel = d.angVel;
    const delay = d.delay, span = d.span, tilt = d.tilt, wob = d.wob, ph = d.ph;
    const oFirst = d.oFirst, oA = d.oA, nA = d.nA;
    const oAttr = gp.oAttr, nAttr = gp.nAttr, oCol = gp.oCol, nCol = gp.nCol;
    const zs = z * S, ocx = gp.ocx * zs, ocy = gp.ocy * zs, ncx = gp.ncx * zs, ncy = gp.ncy * zs;
    dglEnsure(st, count * DGL_STRIDE);
    const out = st.data;
    let n = 0;
    for (let i = 0; i < count; i++) {
      let x, y, oldLook;
      if (peel) {
        if (!oFirst[i]) continue;
        oldLook = true;
        const a = ang0[i] + q * spin[i] + tSec * angVel[i];
        const rr = rad[i] * q * Math.sqrt(Math.sqrt(q)) * dk;
        x = ox[i] + Math.cos(a) * rr;
        y = oy[i] + Math.sin(a) * rr * tilt[i] + Math.sin(tSec * 1.3 + ph[i]) * wob[i] * q;
      } else {
        let raw = (tau - delay[i]) / span[i];
        raw = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
        const s = raw * raw * (3 - 2 * raw), rem = 1 - s;
        const a = ang0[i] + rem * spin[i] + tSec * angVel[i];
        const rr = rad[i] * rem * Math.sqrt(Math.sqrt(rem)) * dk;
        x = ox[i] * (1 - s) + nx[i] * s + Math.cos(a) * rr;
        y = oy[i] * (1 - s) + ny[i] * s + Math.sin(a) * rr * tilt[i] + Math.sin(tSec * 1.3 + ph[i]) * wob[i] * rem;
        oldLook = s < 0.5;
      }
      let k, attr, col, cx, cy;
      if (oldLook) {
        k = oA[i] * show;
        if (k < 0.004) continue;
        attr = oAttr; col = oCol; cx = ocx; cy = ocy;
      } else {
        k = nA[i] * show;
        if (k < 0.004) continue;
        attr = nAttr; col = nCol; cx = ncx; cy = ncy;
      }
      const b6 = i * 6;
      const sw = attr[b6], sh = attr[b6 + 1];
      const px = Math.round((fx + (x - fx) * z) * S - cx), py = Math.round((fy + (y - fy) * z) * S - cy);
      if (px >= BW || py >= BH || px + sw <= 0 || py + sh <= 0) continue;
      const o = n * DGL_STRIDE;
      out[o] = px; out[o + 1] = py; out[o + 2] = k;
      out[o + 3] = sw; out[o + 4] = sh;
      out[o + 5] = attr[b6 + 2]; out[o + 6] = attr[b6 + 3]; out[o + 7] = attr[b6 + 4]; out[o + 8] = attr[b6 + 5];
      const b3 = i * 3;
      out[o + 9] = col[b3]; out[o + 10] = col[b3 + 1]; out[o + 11] = col[b3 + 2];
      n++;
    }
    return dglDraw(st, n, BW, BH);
  }

  /* ---- intro cloud on the GPU ------------------------------------------------
     The intro's gathering marks are pre-rendered into one atlas per style (the
     six tone tiles of the outline/fill styles, or the same stamp sets the dense
     bursts use) and drawn as instanced quads. Flying marks scale smoothly with
     LINEAR sampling; the sharp portrait that takes over at the end is the
     untouched vector cache. Falls back to the canvas-2D loop when WebGL2 is out. */
  let introGLPlan = null;

  function buildIntroGLPlan(parts, st, mode, sprite, tiles, S, cellW, cellH) {
    const n = parts.length;
    if (sprite) {
      const W = tiles[0].cv.width, H = tiles[0].cv.height, pitch = W + 2;
      let AW = 64; while (AW < pitch * tiles.length + 2) AW <<= 1;
      let AH = 64; while (AH < H + 2) AH <<= 1;
      if (AW > 4096 || AH > 4096) return null;
      const bytes = new Uint8Array(AW * AH * 4);
      const tileX = [];
      for (let t = 0; t < tiles.length; t++) {
        const cv = tiles[t].cv, ax = t * pitch + 1;
        const px = cv.getContext('2d').getImageData(0, 0, W, H).data;
        for (let yy = 0; yy < H; yy++) {
          let si = yy * W * 4, di = ((yy + 1) * AW + ax) * 4;
          for (let xx = 0; xx < W; xx++, si += 4, di += 4) {
            const al = px[si + 3];
            if (al === 255) {
              bytes[di] = px[si]; bytes[di + 1] = px[si + 1]; bytes[di + 2] = px[si + 2]; bytes[di + 3] = 255;
            } else if (al !== 0) {
              // premultiplied, like the canvas the tile came from
              bytes[di] = Math.round(px[si] * al / 255);
              bytes[di + 1] = Math.round(px[si + 1] * al / 255);
              bytes[di + 2] = Math.round(px[si + 2] * al / 255);
              bytes[di + 3] = al;
            }
          }
        }
        tileX.push(ax);
      }
      dglUploadAtlas(st, AW, AH, bytes, st.itex);
      const attr = new Float32Array(n * 6), col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const p = parts[i];
        const tb = Math.min(SPRITE_BUCKETS - 1, Math.floor(p.t * SPRITE_BUCKETS));
        const ax = tileX[tb];
        attr[i * 6] = W; attr[i * 6 + 1] = H;
        attr[i * 6 + 2] = ax / AW; attr[i * 6 + 3] = 1 / AH;
        attr[i * 6 + 4] = W / AW; attr[i * 6 + 5] = H / AH;
        col[i * 3] = 1; col[i * 3 + 1] = 1; col[i * 3 + 2] = 1;
      }
      return { mode, sprite: true, S, cellW, cellH, tilesRef: tiles, lutRef: state.lut, count: n, attr, col, cxS: tiles[0].cx * S, cyS: tiles[0].cy * S, failed: false };
    }
    // mark styles: the same stamp sets the dense bursts use, rendered at buffer scale
    const set = denseStampSet(mode, cellW, cellH, S);
    const items = [], map = new Map();
    const pId = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const key = denseKey(set, parts[i]);
      let id = map.get(key);
      if (id === undefined) {
        id = items.length;
        items.push({ m: denseStamp(set, key), x: 0, y: 0 });
        map.set(key, id);
      }
      pId[i] = id;
    }
    const rect = dglPackAtlas(items, st, st.itex);
    if (!rect) return null;
    const attr = new Float32Array(n * 6), col = new Float32Array(n * 3);
    const baked = set.rgba, lut = state.lut;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const id = pId[i];
      attr.set(rect.subarray(id * 6, id * 6 + 6), i * 6);
      if (baked) {
        col[j] = 1; col[j + 1] = 1; col[j + 2] = 1;
      } else {
        const p = parts[i];
        const c = cssRGB(p.color || lut[p.ci]);
        col[j] = c[0] / 255; col[j + 1] = c[1] / 255; col[j + 2] = c[2] / 255;
      }
    }
    return { mode, sprite: false, S, cellW, cellH, tilesRef: null, lutRef: lut, count: n, attr, col, cxS: set.cx * S, cyS: set.cy * S, failed: false };
  }

  function introGLFrame(parts, u, now, BW, BH) {
    const st = dglContext();
    if (!st) return false;
    const S = Math.min(2, view.dpr || 1);
    const mode = params.mode;
    const { cellW, cellH } = state.grid;
    const sprite = !!SPRITE_MODES[mode];
    const tiles = sprite ? cloudSprites(mode).tiles : null;
    let plan = introGLPlan;
    const same = plan && plan.mode === mode && plan.sprite === sprite && plan.S === S &&
      plan.cellW === cellW && plan.cellH === cellH && plan.tilesRef === tiles && plan.lutRef === state.lut && plan.count === parts.length;
    if (!same) {
      const built = buildIntroGLPlan(parts, st, mode, sprite, tiles, S, cellW, cellH);
      if (!built) {
        introGLPlan = { mode, sprite, S, cellW, cellH, tilesRef: tiles, lutRef: state.lut, count: parts.length, failed: true };
        return false;
      }
      introGLPlan = plan = built;
    }
    if (plan.failed) return false;
    const tSec = now / 1000;
    const appear = smooth(0, 0.20, u);
    const cacheA = smooth(0.72, 1.0, u);
    const dust = params.dust == null ? 0.6 : params.dust;
    const partMul = appear * (1 - cacheA) * (0.35 + 1.15 * dust);
    const nParts = parts.length;
    const attr = plan.attr, col = plan.col, cxS = plan.cxS, cyS = plan.cyS, isSprite = plan.sprite;
    dglEnsure(st, nParts * DGL_STRIDE);
    const out = st.data;
    let n = 0;
    for (let i = 0; i < nParts; i++) {
      const p = parts[i];
      const raw = (u - p.delay) / p.span;
      const s = raw <= 0 ? 0 : raw >= 1 ? 1 : raw * raw * (3 - 2 * raw);
      const rem = 1 - s;
      const a = p.a * partMul * (0.50 + 0.50 * Math.min(1, s * 1.6 + appear * 0.35));
      if (a < 0.008) continue;
      let x = p.x, y = p.y;
      if (rem > 0.0001) {
        const ang = p.ang + rem * p.spin + tSec * p.angVel;
        const rr = p.rad * rem * Math.sqrt(Math.sqrt(rem)) * (0.55 + 0.9 * dust);
        x = p.x + Math.cos(ang) * rr;
        y = p.y + Math.sin(ang) * rr * p.tilt + Math.sin(tSec * 1.3 + p.k) * p.wob * rem;
      }
      // flying marks grow up to 1.5×; outline/fill tiles keep their half-size flag
      const kk = (1 + 0.5 * rem) * (isSprite && p.small ? 0.5 : 1);
      const b6 = i * 6;
      const sw = attr[b6] * kk, sh = attr[b6 + 1] * kk;
      const px = x * S - cxS * kk, py = y * S - cyS * kk;
      if (px >= BW || py >= BH || px + sw <= 0 || py + sh <= 0) continue;
      const o = n * DGL_STRIDE;
      out[o] = px; out[o + 1] = py; out[o + 2] = a > 1 ? 1 : a;
      out[o + 3] = sw; out[o + 4] = sh;
      out[o + 5] = attr[b6 + 2]; out[o + 6] = attr[b6 + 3]; out[o + 7] = attr[b6 + 4]; out[o + 8] = attr[b6 + 5];
      const b3 = i * 3;
      out[o + 9] = col[b3]; out[o + 10] = col[b3 + 1]; out[o + 11] = col[b3 + 2];
      n++;
    }
    return dglDraw(st, n, BW, BH, st.itex);
  }

  // one completed dense burst between two mark styles, built when the style changes
  function buildDenseBurst(prevMode, oldCells, mode, zoom, focus) {
    const { cellW, cellH } = state.grid;
    const w = view.w, h = view.h, ref = Math.min(w, h);
    const S = Math.min(2, view.dpr || 1);
    const scale = Math.max(1, S * zoom);
    const setOld = denseStampSet(prevMode, cellW, cellH, scale);
    const setNew = denseStampSet(mode, cellW, cellH, scale);
    // heavy washes carry much bigger marks, so the pixel budget gives them fewer
    // particles; the tiny-mark styles fly every cell that is on stage
    const avgPx = Math.max(1, (setOld.w * setOld.h + setNew.w * setNew.h) / 2);
    // the GPU stamping path has no pixel budget: every lit cell of both portraits flies
    const cap = dglContext() ? DENSE_MAX : Math.max(400, Math.min(DENSE_MAX, Math.floor(DENSE_PIX / avgPx)));
    const fx = focus.x, fy = focus.y, z = zoom, mX = 24, mY = 24;
    const onStage = (c) => {
      const x = fx + (c.x - fx) * z, y = fy + (c.y - fy) * z;
      return x > -mX && x < w + mX && y > -mY && y < h + mY;
    };
    const oldLit = [], newLit = [];
    for (let i = 0; i < oldCells.length; i++) { const c = oldCells[i]; if (c && c.a > 0.05 && onStage(c)) oldLit.push(c); }
    const cells = state.cells;
    for (let i = 0; i < cells.length; i++) { const c = cells[i]; if (c.a > 0.05 && onStage(c)) newLit.push(c); }
    if (!oldLit.length || !newLit.length) return null;
    const count = Math.max(1, Math.min(cap, Math.max(oldLit.length, newLit.length)));
    const F32 = len => new Float32Array(len);
    const d = {
      S, zoom, focus: { x: fx, y: fy }, setOld, setNew, count,
      dk: 0.55 + 0.9 * (params.dust == null ? 0.6 : params.dust),
      ox: F32(count), oy: F32(count), nx: F32(count), ny: F32(count),
      oKey: new Uint16Array(count), nKey: new Uint16Array(count),
      oR: F32(count), oG: F32(count), oB: F32(count), oA: F32(count),
      nR: F32(count), nG: F32(count), nB: F32(count), nA: F32(count),
      oFirst: new Uint8Array(count),
      ang: F32(count), rad: F32(count), spin: F32(count), angVel: F32(count),
      delay: F32(count), span: F32(count), tilt: F32(count), wob: F32(count), ph: F32(count),
    };
    const lut = state.lut;
    const rnd = mulberry32((0xC0FFEE ^ Math.imul(state.seed, 2246822519)) | 0);
    const nO = oldLit.length, nN = newLit.length;
    let prevOi = -1;
    for (let i = 0; i < count; i++) {
      const oi = Math.floor(i * nO / count), ni = Math.floor(i * nN / count);
      const O = oldLit[oi], N = newLit[ni];
      d.ox[i] = O.x; d.oy[i] = O.y; d.nx[i] = N.x; d.ny[i] = N.y;
      d.oKey[i] = denseKey(setOld, O); d.nKey[i] = denseKey(setNew, N);
      d.oA[i] = O.a; d.nA[i] = N.a;
      if (!setOld.rgba) { const c = cssRGB(O.color || lut[O.ci]); d.oR[i] = c[0]; d.oG[i] = c[1]; d.oB[i] = c[2]; }
      if (!setNew.rgba) { const c = cssRGB(N.color || lut[N.ci]); d.nR[i] = c[0]; d.nG[i] = c[1]; d.nB[i] = c[2]; }
      d.oFirst[i] = oi !== prevOi ? 1 : 0; prevOi = oi;
      // the intro cloud's own release: random arm, spin and timing per mark
      const r1 = rnd(), r2 = rnd(), r3 = rnd(), r4 = rnd();
      d.rad[i] = ref * (0.06 + 0.62 * Math.pow(r2, 1.35));
      d.spin[i] = (1.4 + r3 * 3.4) * (r1 < 0.5 ? 1 : -1);
      d.angVel[i] = (r4 - 0.5) * 0.9;
      d.delay[i] = 0.06 + 0.36 * clamp(0.55 * (1 - N.x / w) + 0.45 * r1, 0, 1);
      d.span[i] = 0.34 + 0.18 * r2;
      d.tilt[i] = 0.45 + r3 * 0.5;
      d.wob[i] = 10 + r3 * 26;
      d.ph[i] = r4 * 62.8;
      d.ang[i] = rnd() * Math.PI * 2;
    }
    return d;
  }

  // one frame of the dense burst, stamped into the software buffer; returns the
  // canvas to blit, or null when there is nothing visible
  function denseBurstFrame(d, p, show) {
    const count = d.count, S = d.S, z = d.zoom, fx = d.focus.x, fy = d.focus.y;
    const w = view.w, h = view.h;
    const BW = Math.max(2, Math.round(w * S)), BH = Math.max(2, Math.round(h * S));
    // GPU path first: same stamps, same camera, drawn as instanced quads
    const st = dglContext();
    if (st && d._gp !== false) {
      if (!d._gp) d._gp = dglBurstPlan(d, st);
      if (d._gp && d._gp !== true && denseBurstFrameGL(st, d, d._gp, p, show, BW, BH)) return st.cv;
    }
    if (!denseLayer || denseBW !== BW || denseBH !== BH) {
      denseLayer = document.createElement('canvas');
      denseLayer.width = BW; denseLayer.height = BH;
      denseLayerCtx = denseLayer.getContext('2d');
      denseImg = denseLayerCtx.createImageData(BW, BH);
      denseBuf = denseImg.data;
      denseBW = BW; denseBH = BH;
    }
    const buf = denseBuf;
    buf.fill(0);
    const APART = 0.28, HOME = 0.84;
    const tSec = performance.now() / 1000;
    const peel = p < APART;
    const q = peel ? smooth(0, APART, p) : 0;
    const tau = peel ? 0 : clamp((p - APART) / (HOME - APART), 0, 1);
    const dk = d.dk;
    const ox = d.ox, oy = d.oy, nx = d.nx, ny = d.ny;
    const ang0 = d.ang, rad = d.rad, spin = d.spin, angVel = d.angVel;
    const delay = d.delay, span = d.span, tilt = d.tilt, wob = d.wob, ph = d.ph;
    const setOld = d.setOld, setNew = d.setNew, oFirst = d.oFirst;
    const oKey = d.oKey, nKey = d.nKey;
    for (let i = 0; i < count; i++) {
      let x, y, st, k, cr = 0, cg = 0, cb = 0, oldLook;
      if (peel) {
        if (!oFirst[i]) continue;
        oldLook = true;
        const a = ang0[i] + q * spin[i] + tSec * angVel[i];
        const rr = rad[i] * q * Math.sqrt(Math.sqrt(q)) * dk;
        x = ox[i] + Math.cos(a) * rr;
        y = oy[i] + Math.sin(a) * rr * tilt[i] + Math.sin(tSec * 1.3 + ph[i]) * wob[i] * q;
      } else {
        let raw = (tau - delay[i]) / span[i];
        raw = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
        const s = raw * raw * (3 - 2 * raw), rem = 1 - s;
        const a = ang0[i] + rem * spin[i] + tSec * angVel[i];
        const rr = rad[i] * rem * Math.sqrt(Math.sqrt(rem)) * dk;
        x = ox[i] * (1 - s) + nx[i] * s + Math.cos(a) * rr;
        y = oy[i] * (1 - s) + ny[i] * s + Math.sin(a) * rr * tilt[i] + Math.sin(tSec * 1.3 + ph[i]) * wob[i] * rem;
        oldLook = s < 0.5;
      }
      if (oldLook) {
        st = denseStamp(setOld, oKey[i]);
        k = d.oA[i] * show;
        if (!setOld.rgba) { cr = d.oR[i]; cg = d.oG[i]; cb = d.oB[i]; }
      } else {
        st = denseStamp(setNew, nKey[i]);
        k = d.nA[i] * show;
        if (!setNew.rgba) { cr = d.nR[i]; cg = d.nG[i]; cb = d.nB[i]; }
      }
      if (k < 0.004) continue;
      // zoom about the camera focus, then buffer pixels
      const zx = (fx + (x - fx) * z) * S, zy = (fy + (y - fy) * z) * S;
      const sw = st.w, sh = st.h;
      const px0 = Math.round(zx - st.cx * z * S), py0 = Math.round(zy - st.cy * z * S);
      if (px0 >= BW || py0 >= BH || px0 + sw <= 0 || py0 + sh <= 0) continue;
      const x0 = px0 < 0 ? 0 : px0, x1 = px0 + sw > BW ? BW : px0 + sw;
      const y0 = py0 < 0 ? 0 : py0, y1 = py0 + sh > BH ? BH : py0 + sh;
      if (st.mask) {
        const mask = st.mask, kk = k / 255;
        for (let yy = y0; yy < y1; yy++) {
          let di = (yy * BW + x0) * 4, si = (yy - py0) * sw + (x0 - px0);
          for (let xx = x0; xx < x1; xx++, di += 4, si++) {
            const m = mask[si];
            if (m === 0) continue;
            const af = m * kk, inv = 1 - af;
            buf[di] = cr * af + buf[di] * inv;
            buf[di + 1] = cg * af + buf[di + 1] * inv;
            buf[di + 2] = cb * af + buf[di + 2] * inv;
            buf[di + 3] = m * k + buf[di + 3] * inv;
          }
        }
      } else {
        const rgba = st.rgba, kk = k / 255;
        for (let yy = y0; yy < y1; yy++) {
          let di = (yy * BW + x0) * 4, si = ((yy - py0) * sw + (x0 - px0)) * 4;
          for (let xx = x0; xx < x1; xx++, di += 4, si += 4) {
            const sa = rgba[si + 3];
            if (sa === 0) continue;
            const af = sa * kk, inv = 1 - af;
            buf[di] = rgba[si] * k + buf[di] * inv;
            buf[di + 1] = rgba[si + 1] * k + buf[di + 1] * inv;
            buf[di + 2] = rgba[si + 2] * k + buf[di + 2] * inv;
            buf[di + 3] = sa * k + buf[di + 3] * inv;
          }
        }
      }
    }
    // the buffer accumulates premultiplied colour; ImageData wants straight colour,
    // so undo the premultiplication (opaque pixels are already exact and skipped)
    for (let i = 0, n = BW * BH * 4; i < n; i += 4) {
      const al = buf[i + 3];
      if (al === 0 || al === 255) continue;
      const un = 255 / al;
      buf[i] = buf[i] * un;
      buf[i + 1] = buf[i + 1] * un;
      buf[i + 2] = buf[i + 2] * un;
    }
    denseLayerCtx.putImageData(denseImg, 0, 0);
    return denseLayer;
  }

  // the moving cloud (intro, explosion, morph, 3D parallax): stipple keeps the fast
  // GPU point glow because grain has no marks of its own; every other style breaks
  // into its own marks — glyphs stay glyphs, tiles stay tiles, rings stay rings
  // "gather" (optional, 0..1) switches the cloud to the intro's staggered gather:
  // each mark flies home after its own delay + span instead of all moving together.
  // "arc" makes that travel start and end exactly on its mark, which is the morph:
  // every mark lifts off the old portrait and lands on its place in the new one.
  function drawMotion(ctx, from, t, burst, depth, px, py, opacity, mode, gather, arc) {
    const dust = params.dust == null ? 0.6 : params.dust;
    if (mode === 'stipple') {
      MotionFX.draw(ctx, view, state, from, t, burst, depth, px, py, opacity, dust, gather, arc);
      return;
    }
    const cellH = state.grid.cellH;
    const text = isText(mode);
    // a style hand-over can mix two styles in one cloud: the glyph font is also
    // needed when only the previous style's marks are glyphs
    const oldText = !!(from && from.length && from[0].fm && isText(from[0].fm));
    if (text || oldText) markFont(ctx, text ? mode : from[0].fm, cellH);
    MotionFX.marks(ctx, view, state, from, t, burst, depth, px, py, opacity, (p, x, y, z, mul) => {
      // glyph size is set once for the whole cloud, so only shape marks scale with depth
      // a mark that is still on its way out of the previous style keeps that style
      const glyph = p.fm ? isText(p.fm) : text;
      drawCloudMark(ctx, p, x, y, glyph ? 1 : z, Math.min(1, p.a * mul), p.fm);
    }, dust, gather, arc);
  }

  // numeric mark code: a plain number switch in the per-cell hot path instead of
  // string comparisons and property lookups on every mark
  const MARK_CODE = { letters: 1, particles: 2, mosaic: 3, lines: 4, diamonds: 5, stitch: 6, stars: 7, rings: 8 };
  function markCode(mode) {
    return isStudioMode(mode) ? 0 : (MARK_CODE[mode] || 0);
  }

  function drawScatterCell(ctx, cell, x, y, cellW, cellH, mode, lut, alpha, code) {
    if(cell.small) {
      ctx.save();
      ctx.translate(x,y);
      ctx.scale(.5,.5);
      x=y=0;
    }
    ctx.globalAlpha = alpha == null ? cell.a : alpha;
    if (mode === 'rings') ctx.strokeStyle = cell.color || lut[cell.ci];
    else ctx.fillStyle = cell.color || lut[cell.ci];
    if (code === undefined) code = markCode(mode);
    if (code === 0) {
      if (isStudioMode(mode)) {
        if (GLYPH_ALPHABET[mode]) alphabetFont(ctx, cellW, cellH, cell.t);
        Studio.drawMark(ctx,cell,x,y,cellW,cellH,mode,lut,state.ramp);
      }
    } else if (code === 1) {
      // one glyph per cell: single pass, so the cache builds in a few milliseconds
      ctx.fillText(state.ramp[cell.gi], x, y + cellH * 0.035);
    } else if (code === 2) {
      const r = cellW * (0.30 + 0.50 * cell.t);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (code === 3) {
      const sw = cellW * (0.49 + 0.50 * cell.t);
      const sh = cellH * (0.49 + 0.50 * cell.t);
      ctx.fillRect(x - sw / 2, y - sh / 2, sw, sh);
    } else if (code === 4) {
      const lw = cellW * 1.08;
      const lh = Math.max(0.6, cellH * (0.10 + 0.84 * cell.t));
      ctx.fillRect(x - lw / 2, y - lh / 2, lw, lh);
    } else if (code === 5) {
      const rx = cellW * (0.36 + 0.56 * cell.t);
      const ry = cellH * (0.20 + 0.46 * cell.t);
      ctx.beginPath();
      ctx.moveTo(x, y - ry);
      ctx.lineTo(x + rx, y);
      ctx.lineTo(x, y + ry);
      ctx.lineTo(x - rx, y);
      ctx.closePath();
      ctx.fill();
    } else if (code === 6) {
      const rx = cellW * (0.36 + 0.80 * cell.t);
      const ry = cellH * (0.22 + 0.66 * cell.t);
      const th = Math.max(0.7, cellW * (0.26 + 0.40 * cell.t));
      ctx.fillRect(x - rx, y - th / 2, rx * 2, th);
      ctx.fillRect(x - th / 2, y - ry, th, ry * 2);
    } else if (code === 7) {
      const rx = cellW * (0.34 + 1.00 * cell.t);
      const ry = cellH * (0.26 + 1.10 * cell.t);
      const k = 0.24;
      ctx.beginPath();
      ctx.moveTo(x, y - ry);
      ctx.lineTo(x + rx * k, y - ry * k);
      ctx.lineTo(x + rx, y);
      ctx.lineTo(x + rx * k, y + ry * k);
      ctx.lineTo(x, y + ry);
      ctx.lineTo(x - rx * k, y + ry * k);
      ctx.lineTo(x - rx, y);
      ctx.lineTo(x - rx * k, y - ry * k);
      ctx.closePath();
      ctx.fill();
    } else if (code === 8) {
      const rx = cellW * (0.46 + 0.54 * cell.t);
      let ry = cellH * (0.30 + 0.42 * cell.t);
      ctx.lineWidth = Math.max(0.7, cellW * (0.20 + 0.44 * cell.t));
      if (ry < ctx.lineWidth * 0.5 + 0.35) ry = ctx.lineWidth * 0.5 + 0.35;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if(cell.small) ctx.restore();
  }

  /* ============================================================
     main loop
     ============================================================ */
  // Coalesce UI changes and sleep while the portrait is still.
  let framePending = false;
  function requestFrame() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(frame);
  }
  let lastTime = 0;
  function frame(now) {
    framePending = false;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);

    if (state.phase === 'idle') {
      drawDust(now, params.motion ? dt : 0);
      if (params.motion) requestFrame();
      return;
    }

    if (state.phase === 'intro') {
      const u = (now - state.introStart) / state.introDur;
      if (u < 1) {
        if (u > 0) {
          ctx.save();
          drawIntro(u, now);
          ctx.restore();
        }
        requestFrame();
        return;
      }
      state.phase = 'settled';
      state.introOld = null;
      syncUI();
    } else if (state.phase === 'trans') {
      const tr = state.transition;
      const p = tr ? clamp((now - tr.start) / tr.dur, 0, 1) : 1;
      if (p < 1) {
        ctx.save();
        drawTransition(tr, p);
        ctx.restore();
        requestFrame();
        return;
      }
      state.phase = 'settled';
      state.transition = null;
      MotionFX.release();
      syncUI();
    }

    if (state.ripple && (!params.motion || !params.wave || now-state.ripple.start>130000/params.speed)) state.ripple=null;
    // hover scatter: spring cells away from the cursor, then let them settle back
    if (state.phase === 'settled' && state.img) {
      const scatterEnabled = params.scatter && params.motion && params.mode !== 'stipple';
      if (!scatterEnabled) {
        if (state.scatterDirty) resetScatter();
      } else {
        const scatterOn = state.mouse.active && !draggingCompare && !params.compare;
        let any = false, moved = false;
        if (scatterOn || state.scatterDirty) {
          let mv = null;
          if (scatterOn) {
            const F = state.focus;
            const z = params.compare ? 1 : (1 + (state.zoomMax - 1) * easeZoom(state.zoomProg));
            mv = { x: F.x + (state.mouse.x - F.x) / z, y: F.y + (state.mouse.y - F.y) / z };
          }
          const R = 150, strength = 95, k = 11, damp = 0.86;
          // slow frames are split into substeps of a 60fps frame, so the spring
          // behaves the same (and settles instead of ringing) at any frame rate
          const steps = Math.min(4, Math.max(1, Math.ceil(dt / 0.0175)));
          const h = dt / steps, dampN = Math.pow(damp, h * 60);
          const cells = state.cells;
          for (let i = 0; i < cells.length; i++) {
            const c = cells[i];
            let tx = 0, ty = 0;
            if (mv) {
              const dx = c.x - mv.x, dy = c.y - mv.y;
              const dist = Math.abs(dx) < R && Math.abs(dy) < R ? Math.hypot(dx, dy) : R;
              if (dist < R && dist > 0.001) {
                const f = 1 - dist / R;
                const mag = strength * f * f;
                tx = (dx / dist) * mag;
                ty = (dy / dist) * mag;
              }
            }
            if (!tx && !ty && !c.sx && !c.sy && !c.svx && !c.svy) continue;
            for (let st = 0; st < steps; st++) {
              c.svx += (tx - c.sx) * k * h;
              c.svy += (ty - c.sy) * k * h;
              c.svx *= dampN;
              c.svy *= dampN;
              c.sx += c.svx * h;
              c.sy += c.svy * h;
            }
            if (Math.abs(c.sx) > 0.35 || Math.abs(c.sy) > 0.35 || Math.abs(c.svx) > 0.12 || Math.abs(c.svy) > 0.12) any = true;
            if (Math.abs(c.sx) < 0.05 && Math.abs(c.svx) < 0.05) { c.sx = 0; c.svx = 0; }
            if (Math.abs(c.sy) < 0.05 && Math.abs(c.svy) < 0.05) { c.sy = 0; c.svy = 0; }
            // a tenth of a pixel of drift is invisible: below it the composed scatter
            // frame is reused as is instead of repainting thousands of marks
            if (Math.abs(c.sx - c.px) > 0.1 || Math.abs(c.sy - c.py) > 0.1) moved = true;
          }
        }
        state.scatterDirty = any;
        state.scatterMoved = moved;
      }
    }

    // settled: optional slow push-in
    if ((!state.finding || !advanced()) && params.zoom && params.motion && !state.paused && state.zoomProg < 1) {
      const zDur = Math.max(4000, 6000 + (1 - (params.zoomSpeed == null ? 0.58 : params.zoomSpeed)) * 36000);
      state.zoomProg = Math.min(1, state.zoomProg + (dt * 1000) * params.speed / 100 / zDur);
      if (state.zoomProg >= 1) syncUI();
    }
    const beat=controls.beat();
    let z = params.compare ? 1 : (1 + (state.zoomMax - 1) * easeZoom(state.zoomProg))*(1+0.055*beat);
    if(advanced() && state.faces.length && !state.focusLock) z=Math.min(z,state.zoomMax);
    ctx.save();
    if (z !== 1) {
      const F = state.focus;
      ctx.translate(F.x, F.y);
      ctx.scale(z, z);
      ctx.translate(-F.x, -F.y);
    }
    // the grain field has no per-cell marks to push around, so it stays still on hover
    // hover scatter takes over drawing only while cells are actually displaced; at
    // rest (and as soon as they settle) the sharp cache is drawn untouched
    const scatterRender = !!(params.scatter && params.motion && !params.compare && state.img && state.grid && params.mode !== 'stipple' && state.scatterDirty);
    if (state.ripple && !params.compare && state.cache) {
      const r=state.ripple, age=clamp((now-r.start)*params.speed/130000,0,1);
      const radius=age*Math.hypot(view.w,view.h);
      ctx.drawImage(state.cache,0,0,view.w,view.h);
      for (let n=-3;n<=3;n++) {
        const inner=radius+n*9;
        if (inner<0) continue;
        ctx.save();
        ctx.beginPath();
        ctx.arc(r.x,r.y,inner+9,0,2*Math.PI);
        ctx.arc(r.x,r.y,inner,0,2*Math.PI,true);
        ctx.clip();
        ctx.translate(r.x,r.y);
        const scale=1+Math.sin(n*1.15)*(1-age)*0.055;
        ctx.scale(scale,scale);
        ctx.drawImage(state.cache,-r.x,-r.y,view.w,view.h);
        ctx.restore();
      }
    } else if (scatterRender && state.cache) {
      // hover scatter: the sharp portrait is the base; only the region the moving
      // marks touch is cleared and repainted with every mark at its displaced
      // position. Everything outside stays the exact cache, so the picture is the
      // same as a full displaced redraw, at a fraction of the marks.
      const { cellW, cellH } = state.grid;
      const mode = params.mode;
      const cells = state.cells;

      // union of resting and displaced ink boxes over every moving mark
      const padDef = INK_PAD[mode] || [3.6, 1.9];
      const padX = padDef[0] * cellW + 0.75, padY = padDef[1] * cellH + 0.75;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const sx = c.sx, sy = c.sy;
        if (!sx && !sy) continue;
        const ax = c.x + sx, ay = c.y + sy;
        let a = (c.x < ax ? c.x : ax) - padX, b = (c.x < ax ? ax : c.x) + padX;
        if (a < x0) x0 = a;
        if (b > x1) x1 = b;
        a = (c.y < ay ? c.y : ay) - padY; b = (c.y < ay ? ay : c.y) + padY;
        if (a < y0) y0 = a;
        if (b > y1) y1 = b;
      }
      if (x1 > x0) {
        // the same region in device pixels under the current zoom
        const F = state.focus, dpr = view.dpr;
        const dx0 = Math.max(0, Math.floor((F.x + (Math.max(0, x0) - F.x) * z) * dpr));
        const dy0 = Math.max(0, Math.floor((F.y + (Math.max(0, y0) - F.y) * z) * dpr));
        const dx1 = Math.min(canvas.width, Math.ceil((F.x + (Math.min(view.w, x1) - F.x) * z) * dpr));
        const dy1 = Math.min(canvas.height, Math.ceil((F.y + (Math.min(view.h, y1) - F.y) * z) * dpr));
        if (dx1 > dx0 && dy1 > dy0) {
          // while the cursor rests on the portrait the spring settles and the
          // displaced marks stop moving: keep the composed frame from the last
          // real redraw and just blit it back, so a resting hover holds 60fps
          const holdKey = z + ',' + dx0 + ',' + dy0 + ',' + dx1 + ',' + dy1 + ',' + mode + ',' + view.w + ',' + view.h + ',' + canvas.width + ',' + canvas.height + ',' + F.x + ',' + F.y;
          const canHold = !params.depth && !state.ripple && !(params.motion && mode === 'matrix');
          const holdOk = canHold && scatterHold && scatterHold.width === canvas.width && scatterHold.height === canvas.height &&
            scatterSig && scatterSig.key === holdKey && scatterSig.dpr === dpr && scatterSig.cache === state.cache && scatterSig.lut === state.lut;
          if (holdOk && !state.scatterMoved) {
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1;
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(scatterHold, 0, 0);
            ctx.restore();
          } else {
            // pass 1: the marks at their displaced positions, rasterised onto a
            // software-backed scratch canvas and blitted into the region in one
            // drawImage. Drawing thousands of tiny vector paths straight onto the
            // GPU canvas stalled it (~16µs a mark: stars took ~280ms a frame); the
            // software rasteriser draws the very same marks far faster and the
            // blit is a few milliseconds. Marks that spill past the region in the
            // scratch canvas are simply not blitted, so nothing leaks.
            if (!scatterScratch || scatterScratch.width !== canvas.width || scatterScratch.height !== canvas.height) {
              scatterScratch = document.createElement('canvas');
              scatterScratch.width = canvas.width;
              scatterScratch.height = canvas.height;
              scatterCtx = scatterScratch.getContext('2d', { willReadFrequently: true });
            }
            const sg = scatterCtx;
            sg.setTransform(1, 0, 0, 1, 0, 0);
            sg.clearRect(dx0, dy0, dx1 - dx0, dy1 - dy0);
            sg.setTransform(dpr, 0, 0, dpr, 0, 0);
            if (z !== 1) {
              sg.translate(F.x, F.y);
              sg.scale(z, z);
              sg.translate(-F.x, -F.y);
            }
            sg.globalAlpha = 1;
            markFont(sg, mode, cellH);
            const code = markCode(mode);
            for (let i = 0; i < cells.length; i++) {
              const c = cells[i];
              if (c.x + padX < x0 || c.x - padX > x1 || c.y + padY < y0 || c.y - padY > y1) continue;
              drawScatterCell(sg, c, c.x + (c.sx || 0), c.y + (c.sy || 0), cellW, cellH, mode, state.lut, undefined, code);
            }
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1;
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(scatterScratch, dx0, dy0, dx1 - dx0, dy1 - dy0, dx0, dy0, dx1 - dx0, dy1 - dy0);
            ctx.restore();
            // pass 2: the resting cache everywhere outside the region. The big
            // scaled cache image goes on last: painted before a few thousand tiny
            // paths it made the GPU rasteriser stall on every frame (stars, rings
            // and diamonds ran ~6x slower); the marks-first order stays exact.
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1;
            ctx.beginPath();
            ctx.rect(0, 0, canvas.width, canvas.height);
            ctx.rect(dx0, dy0, dx1 - dx0, dy1 - dy0);
            ctx.clip('evenodd');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            if (z !== 1) {
              ctx.translate(F.x, F.y);
              ctx.scale(z, z);
              ctx.translate(-F.x, -F.y);
            }
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(state.cache, 0, 0, view.w, view.h);
            ctx.restore();
          // snapshot of the composed frame for the resting-cursor path
          if (!scatterHold || scatterHold.width !== canvas.width || scatterHold.height !== canvas.height) {
            scatterHold = document.createElement('canvas');
            scatterHold.width = canvas.width;
            scatterHold.height = canvas.height;
            scatterHoldCtx = scatterHold.getContext('2d');
            scatterSig = null;
          }
          if (canHold) {
            scatterHoldCtx.setTransform(1, 0, 0, 1, 0, 0);
            scatterHoldCtx.globalAlpha = 1;
            scatterHoldCtx.imageSmoothingEnabled = false;
            scatterHoldCtx.drawImage(canvas, 0, 0);
            scatterSig = { key: holdKey, dpr, cache: state.cache, lut: state.lut };
          } else scatterSig = null;
          for (let i = 0; i < cells.length; i++) { const c = cells[i]; c.px = c.sx || 0; c.py = c.sy || 0; }
          state.scatterMoved = false;
          }
        }
      }
    } else if (scatterRender) {
      // no cache to patch (not expected once analysis has run): full displaced redraw
      const { cellW, cellH } = state.grid;
      markFont(ctx, params.mode, cellH);
      const code = markCode(params.mode);
      for (let i = 0; i < state.cells.length; i++) {
        const c = state.cells[i];
        drawScatterCell(ctx, c, c.x + (c.sx || 0), c.y + (c.sy || 0), cellW, cellH, params.mode, state.lut, undefined, code);
      }
      ctx.globalAlpha = 1;
    } else if (state.cache) {
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(state.cache, 0, 0, view.w, view.h);
    }
    const animate=params.motion && !params.compare;
    const rain=animate && params.mode==='matrix';
    if (rain) MotionFX.rain(ctx,state,now*params.speed/100);
    if (animate && params.depth) {
      const mx=state.mouse.active?state.mouse.x/view.w-0.5:0;
      const my=state.mouse.active?state.mouse.y/view.h-0.5:0;
      drawMotion(ctx,null,1,0,0.12+beat*0.22,mx*0.34,my*0.34,0.7,params.mode);
    }
    ctx.restore();
    // before/after compare overlay (only over the finished portrait)
    if (params.compare && state.img && state.phase === 'settled') {
      const img = state.img;
      const iw = img.naturalWidth || img.width || 1;
      const ih = img.naturalHeight || img.height || 1;
      const fit = Math.min(view.w / iw, view.h / ih);
      const dw = iw * fit, dh = ih * fit;
      const dx = (view.w - dw) / 2, dy = (view.h - dh) / 2;
      const split = clamp(params.compareX, 0, 1) * view.w;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, split, view.h);
      ctx.clip();
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
      // label sits below the top bar so the brand never covers it
      const ly = (els.vTop ? els.vTop.offsetHeight : 66) + 10;
      ctx.save();
      ctx.fillStyle = 'rgba(7,6,5,.62)';
      ctx.fillRect(16, ly, 76, 22);
      ctx.fillStyle = '#efe4cf';
      ctx.font = '500 10px ' + FONT_STACK;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('ORIGINAL', 23, ly + 11.5);
      ctx.restore();
      // divider line
      ctx.save();
      ctx.strokeStyle = 'rgba(240,196,140,.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(split, 0);
      ctx.lineTo(split, view.h);
      ctx.stroke();
      // handle
      ctx.fillStyle = 'rgba(240,196,140,.95)';
      ctx.beginPath();
      ctx.arc(split, view.h / 2, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#16110b';
      ctx.font = 'bold 10px ' + FONT_STACK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⇔', split, view.h / 2);
      ctx.restore();
    }
    const zooming = !(advanced() && state.finding) && params.zoom && params.motion && !state.paused && state.zoomProg < 1;
    if (recording || rain || controls.playing() || zooming || state.scatterDirty || state.ripple) requestFrame();
  }

  /* ============================================================
     loading a photograph
     ============================================================ */
  let fontsPromise = null;
  // the font stylesheet is loaded without blocking the page, so wait (briefly)
  // for it before asking for the faces
  const fontCss = $('fontCss');
  let fontCssReady = !fontCss || !!fontCss.sheet;
  const fontCssWaiters = [];
  function markFontCssReady() {
    if (fontCssReady) return;
    fontCssReady = true;
    fontCssWaiters.splice(0).forEach((fn) => fn());
  }
  if (fontCss && !fontCssReady) {
    fontCss.addEventListener('load', markFontCssReady);
    fontCss.addEventListener('error', markFontCssReady);
  }
  function waitForFontCss(ms) {
    if (fontCssReady) return Promise.resolve();
    return new Promise((res) => {
      let done = false;
      const finish = () => { if (!done) { done = true; res(); } };
      fontCssWaiters.push(finish);
      setTimeout(finish, ms);
    });
  }
  function ensureFonts() {
    if (!fontsPromise) {
      fontsPromise = waitForFontCss(700).then(() => {
        const loads = [];
        if (document.fonts && document.fonts.load) {
          loads.push(document.fonts.load('500 16px "IBM Plex Mono"').catch(() => {}));
          loads.push(document.fonts.load('400 16px "Instrument Serif"').catch(() => {}));
          loads.push(document.fonts.load('italic 400 16px "Instrument Serif"').catch(() => {}));
        }
        return Promise.race([
          Promise.all(loads),
          new Promise((res) => setTimeout(res, 700)),
        ]);
      });
    }
    return fontsPromise;
  }

  // fonts can also arrive long after the first portrait was drawn: re-measure the
  // glyph ramp and repaint with the real face as soon as they land
  let fontSyncTimer = 0;
  function syncFonts() {
    clearTimeout(fontSyncTimer);
    fontSyncTimer = setTimeout(() => {
      fontSyncTimer = 0;
      measureRamp();
      if (!state.img) return;
      analyze();
      buildParticles();
      renderCache();
      if (state.phase === 'intro') state.introStart = performance.now() + 80;
      syncUI();
    }, 80);
  }
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', syncFonts);
  }
  if (fontCss) fontCss.addEventListener('load', () => { ensureFonts().then(syncFonts, () => {}); });

  // One explosion for every path: Play explosion, the first photo, and a new photo.
  // "from" holds the previous portrait's particles (null when there is none): the
  // marks swirl apart from those positions and then settle onto the new photo.
  // full-density explosion of the current portrait into itself (Replay / Play explosion):
  // the portrait's own marks peel off and the intro's swirl builds it again
  function sameDenseBurst() {
    if (!state.cells || params.mode === 'stipple') return null;
    return buildDenseBurst(params.mode, state.cells, params.mode, 1, { x: view.w / 2, y: view.h / 2 });
  }

  function burstTransition(from, oldSnap, oldZ, oldFocus, dense) {
    return {
      type: 'burst',
      start: performance.now(),
      dur: duration(TRANS_DUR.burst),
      from: from || null,
      old: oldSnap || null,
      oldZ: oldZ || 1,
      oldFocus: oldFocus || { x: view.w / 2, y: view.h / 2 },
      dense: dense || null,
    };
  }

  function beginPortrait(oldSnap, oldZ, oldFocus) {
    // the old portrait's cells (captured before the new photo replaces them) let the
    // photo-change explosion fly at full density, like the style hand-over
    const oldCells = oldSnap ? state.cells : null;
    const oldMode = params.mode;
    // A pending slider update belongs to the previous photo.
    clearTimeout(reprocessTimer);
    reprocessKind = 0;
    resetAnalysis();
    MotionFX.release();
    state.face=null; state.finding=false; state.faceReady=false;
    state.ripple=null;
    const previous = ['morph','burst'].includes(params.transition) ? state.particles : null;
    closePanel();
    state.focusLock = false;   // a new photograph gets a fresh automatic focus point
    if (document.activeElement && els.landing.contains(document.activeElement)) document.activeElement.blur();
    body.classList.add('viewing');
    els.landing.setAttribute('aria-hidden', 'true');
    els.viewer.setAttribute('aria-hidden', 'false');
    els.fileName.textContent = state.name;

    measureView();
    if (!state.ramp.length) measureRamp();
    setupGrid();
    buildLut();
    analyze();
    buildParticles();
    renderCache();

    state.zoomProg = 0;
    state.paused = false;
    state.transition = null;
    state.introOld = null;
    params.compare = false;
    const now = performance.now();
    if (!params.motion) {
      state.phase = 'settled';
    } else if (oldSnap && params.transition === 'burst') {
      // a new photo always blows the old portrait's marks apart first, then gathers
      // them into the new one (the first photo keeps the intro gather). Every lit
      // cell of both photos flies as its own tiny mark; grain keeps the sparse cloud.
      const focusMid = { x: view.w / 2, y: view.h / 2 };
      const dense = oldCells && oldMode !== 'stipple'
        ? buildDenseBurst(oldMode, oldCells, params.mode, 1, focusMid) : null;
      state.phase = 'trans';
      state.transition = burstTransition(previous, oldSnap, oldZ, oldFocus, dense);
    } else if (oldSnap && params.transition !== 'dust') {
      state.phase = 'trans';
      state.transition = {
        type: params.transition,
        start: now + 40,
        dur: duration(TRANS_DUR[params.transition] || 1100),
        from: previous,
        old: oldSnap,
        oldZ: oldZ || 1,
        oldFocus: oldFocus || { x: view.w / 2, y: view.h / 2 },
      };
    } else {
      state.phase = 'intro';
      state.introStart = now + 90;
      if (oldSnap) state.introOld = { snap: oldSnap, z: oldZ || 1, focus: oldFocus || { x: view.w / 2, y: view.h / 2 } };
    }
    syncUI();
    detectFace();
  }

  let loadToken = 0;
  const IMG_NAME_RE = /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i;
  const HEIC_RE = /^image\/hei[cf]/i;
  // Resolve true once the picture is actually paintable. Phone browsers disagree about
  // decode(): some reject it for photos they can still draw, some never settle on very
  // large pictures, so onload/onerror plus a timer guard the wait.
  function waitForImage(img) {
    return new Promise((resolve) => {
      let done = false, timer = 0;
      const usable = () => !!(img.complete && (img.naturalWidth || img.width));
      const finish = (ok) => { if (!done) { done = true; clearTimeout(timer); resolve(ok); } };
      img.onload = () => finish(true);
      img.onerror = () => finish(usable());
      if (img.decode) img.decode().then(() => finish(true), () => finish(usable()));
      else if (img.complete) finish(usable());
      timer = setTimeout(() => finish(usable()), 30000);
    });
  }
  async function loadFile(file) {
    if (!file) return;
    const name = file.name || 'pasted image';
    const type = (file.type || '').toLowerCase();
    const isHeic = HEIC_RE.test(type) || /\.(heic|heif)$/i.test(name);
    // Some phone pickers hand photos over with an empty or generic type; let the
    // decoder decide for those instead of refusing them up front.
    const openType = !type || type === 'application/octet-stream' || type === 'binary/octet-stream';
    const okType = type.indexOf('image/') === 0 || IMG_NAME_RE.test(name) || openType;
    if (!okType) { toast('That file is not an image. Try a JPG, PNG or WEBP.'); return; }

    const token = ++loadToken;
    let url = '';
    try {
      url = URL.createObjectURL(file);
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      const opened = await waitForImage(img);
      if (token !== loadToken) { URL.revokeObjectURL(url); return; }
      if (!opened || !(img.naturalWidth || img.width)) throw new Error('empty image');

      await ensureFonts();
      if (token !== loadToken) { URL.revokeObjectURL(url); return; }

      // keep the current portrait so the change can be animated
      let oldSnap = null, oldZ = 1, oldFocus = null;
      if (params.motion && state.img && state.cache && state.phase !== 'idle') {
        oldSnap = document.createElement('canvas');
        oldSnap.width = state.cache.width;
        oldSnap.height = state.cache.height;
        oldSnap.getContext('2d').drawImage(state.cache, 0, 0);
        oldZ = 1 + (state.zoomMax - 1) * easeZoom(state.zoomProg);
        oldFocus = { x: state.focus.x, y: state.focus.y };
      }

      if (state.url) URL.revokeObjectURL(state.url);
      state.url = url;
      state.img = img;
      state.name = name;
      state.seed = ((Math.imul(state.seed, 1664525) + 1013904223) >>> 0) || 7;
      measureRamp();
      beginPortrait(oldSnap, oldZ, oldFocus);
    } catch (err) {
      if (url && url !== state.url) URL.revokeObjectURL(url);
      if (token === loadToken) toast(isHeic
        ? 'This browser cannot read HEIC photos. Export or screenshot it as JPG, then choose it again.'
        : 'This image could not be opened. Try another JPG, PNG or WEBP file.');
    }
  }

  /* ============================================================
     reprocess after slider changes / resize
     ============================================================ */
  function reprocess(kind) {
    if (!state.img) return;
    if (kind >= 2) setupGrid();
    analyze();
    buildParticles();
    renderCache();
    if (state.phase === 'intro' || state.phase === 'trans') {
      state.phase = 'settled';
      state.introOld = null;
      state.transition = null;
    }
    syncUI();
  }

  let reprocessTimer = 0, reprocessKind = 0;
  function requestReprocess(kind) {
    reprocessKind = Math.max(reprocessKind, kind);
    clearTimeout(reprocessTimer);
    reprocessTimer = setTimeout(() => {
      reprocessTimer = 0;
      const k = reprocessKind;
      reprocessKind = 0;
      reprocess(k);
    }, 110);
  }

  function onResize() {
    requestFrame();
    const pw = view.w, ph = view.h;
    measureView();
    if (!state.img) {
      state.focus.x = view.w / 2;
      state.focus.y = view.h / 2;
      initDust();
      return;
    }
    if (state.focusLock) {
      state.focus.x = clamp(state.focus.x * view.w / pw, view.w * 0.2, view.w * 0.8);
      state.focus.y = clamp(state.focus.y * view.h / ph, view.h * 0.2, view.h * 0.8);
    }
    setupGrid();
    analyze();
    buildParticles();
    renderCache();
    if (state.phase === 'intro') state.introStart = performance.now() + 60;
    syncUI();
  }
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(onResize, 150);
  });

  /* ============================================================
     toast
     ============================================================ */
  let toastTimer = 0;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3200);
  }

  /* ============================================================
     events
     ============================================================ */
  // The photo buttons are <label for="fileInput">: a tap opens the picker natively,
  // with no script in the way (the one thing every phone browser agrees on). openPicker
  // is kept for keyboard users and for any control that is still a plain button.
  function openPicker() {
    try {
      if (els.file && typeof els.file.click === 'function') els.file.click();
    } catch (err) {
      toast('Could not open the photo picker. Use the browser menu to open this page in Safari or Chrome.');
    }
  }
  function wirePicker(el) {
    if (!el) return;
    if (el.tagName === 'LABEL') {
      // the native label opens the picker on tap; only keyboard activation needs help
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker(); }
      });
      return;
    }
    el.addEventListener('click', openPicker);
  }
  wirePicker(els.pick);
  wirePicker(els.newPhoto);
  // Some in-app browsers (Instagram, Facebook, …) block file pickers outright; say so
  // instead of leaving a button that silently does nothing.
  if (/FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Snapchat|Telegram/i.test(navigator.userAgent || '')) {
    const hint = document.querySelector('.landing .hint');
    if (hint) hint.innerHTML = 'Photo picker blocked here?<br>Open this page in your browser: <b>&hellip; → Open in browser</b>';
  }
  els.sample.addEventListener('click', async () => {
    if (sampleBusy) return;
    sampleBusy = true;
    const f = await makeSampleFile();
    sampleBusy = false;
    if (!f) { toast('Could not build the sample portrait.'); return; }
    loadFile(f);
  });
  els.save.addEventListener('click', exportPng);
  if (els.record) els.record.addEventListener('click', exportVideo);
  if (els.compare) els.compare.addEventListener('click', () => {
    params.compare = !params.compare;
    if (params.compare) { params.compareX = 0.5; }
    syncUI();
  });
  els.file.addEventListener('change', () => {
    const f = els.file.files && els.file.files[0];
    els.file.value = '';
    if (f) loadFile(f);
  });

  els.replay.addEventListener('click', () => {
    if (!state.img) return;
    if (params.motion && params.transition === 'burst' && state.cache) {
      // with Explosion chosen, Replay plays the explosion itself
      state.phase = 'trans';
      state.transition = burstTransition(state.particles, state.cache, 1, null, sameDenseBurst());
      state.introOld = null;
      state.zoomProg = 0;
      state.paused = false;
      syncUI();
      return;
    }
    state.phase = 'intro';
    state.introStart = performance.now() + 90;
    state.zoomProg = 0;
    state.paused = false;
    state.transition = null;
    state.introOld = null;
    syncUI();
  });

  els.hold.addEventListener('click', () => {
    if (!state.img || !params.zoom || state.phase !== 'settled' || state.zoomProg >= 1) return;
    state.paused = !state.paused;
    syncUI();
  });

  els.zoom.addEventListener('change', () => {
    params.zoom = els.zoom.checked;
    state.paused = false;
    state.zoomProg = 0;
    syncUI();
  });

  els.detail.addEventListener('input', () => {
    params.detail = (+els.detail.value) / 100;
    els.detailOut.textContent = els.detail.value;
    if (state.img) requestReprocess(2);
  });
  els.contrast.addEventListener('input', () => {
    params.contrast = (+els.contrast.value) / 100;
    els.contrastOut.textContent = els.contrast.value;
    if (state.img) requestReprocess(1);
  });

  if (els.exposure) els.exposure.addEventListener('input', () => {
    params.exposure = (+els.exposure.value) / 100;
    els.exposureOut.textContent = els.exposure.value;
    if (state.img) requestReprocess(1);
  });
  if (els.zoomSpeed) els.zoomSpeed.addEventListener('input', () => {
    params.zoomSpeed = (+els.zoomSpeed.value) / 100;
    els.zoomSpeedOut.textContent = els.zoomSpeed.value;
  });
  if (els.dust) els.dust.addEventListener('input', () => {
    params.dust = (+els.dust.value) / 100;
    els.dustOut.textContent = els.dust.value;
    if (state.img) buildParticles();
  });
  // one switch for all animation, so Motion / Reduce motion / Hover scatter never disagree
  function resetScatter() {
    for (let i = 0; i < state.cells.length; i++) {
      const c = state.cells[i];
      if (c && c.sx !== undefined) { c.sx = 0; c.sy = 0; c.svx = 0; c.svy = 0; c.px = 0; c.py = 0; }
    }
    state.scatterDirty = false;
    state.scatterMoved = false;
  }
  function setMotion(on, restore) {
    params.motion = !!on;
    if (!params.motion) {
      state.ripple=null;
      params.scatter = false;
      resetScatter();
    } else if (restore) {
      // the user turned "Reduce motion" off: bring the push-in and hover scatter back
      params.scatter = true;
      params.zoom = true;
      state.zoomProg = 0;
      state.paused = false;
    }
    if (state.img && !params.motion && (state.phase === 'intro' || state.phase === 'trans')) {
      state.phase = 'settled';
      state.introOld = null;
      state.transition = null;
    }
    syncUI();
  }
  if (els.motion) els.motion.addEventListener('change', () => setMotion(els.motion.checked));
  if (els.scatter) els.scatter.addEventListener('change', () => {
    params.scatter = els.scatter.checked && params.motion;
    if (!params.scatter) resetScatter();
    syncUI();
  });
  if (els.chars) els.chars.addEventListener('change', () => {
    params.text = els.chars.value;
    measureRamp();
    if (state.img) { analyze(); buildParticles(); renderCache(); }
  });
  if (els.reduceMotion) els.reduceMotion.addEventListener('change', () => setMotion(!els.reduceMotion.checked, true));
  if (reduceQuery) {
    const onOsMotionChange = (e) => setMotion(!e.matches, !e.matches);
    if (reduceQuery.addEventListener) reduceQuery.addEventListener('change', onOsMotionChange);
    else if (reduceQuery.addListener) reduceQuery.addListener(onOsMotionChange);
  }

  els.panelToggle.addEventListener('click', () => { if (panelOpen) closePanel(); else openPanel(); });
  els.panelClose.addEventListener('click', () => closePanel(true));
  els.panelTabs.forEach((b) => b.addEventListener('click', () => setPanelTab(b.dataset.panel)));
  els.panelTabs.forEach((b, i) => b.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = e.key === 'ArrowRight' ? (i + 1) % els.panelTabs.length : (i - 1 + els.panelTabs.length) % els.panelTabs.length;
    els.panelTabs[next].focus();
    setPanelTab(els.panelTabs[next].dataset.panel);
  }));
  els.styleBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.style)));
  els.motionBtns.forEach((b) => b.addEventListener('click', () => setTransition(b.dataset.transition)));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (panelOpen) closePanel(true); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    const tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || (t && t.isContentEditable)) return;
    if (!state.img) return;
    const k = (e.key || '').toLowerCase();
    if (k === ' ' || e.code === 'Space') { e.preventDefault(); els.hold.click(); }
    else if (k === 'r') { e.preventDefault(); els.replay.click(); }
    else if (k === 's') { e.preventDefault(); exportPng(); }
    else if (k === 'p') { e.preventDefault(); els.panelToggle.click(); }
    else if (k === 'n') { e.preventDefault(); openPicker(); }
    else if (k === 'c') { e.preventDefault(); if (els.compare && !els.compare.disabled) els.compare.click(); }
  });

  // drag & drop, anywhere
  const IMAGE_RE = /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i;
  const hasFiles = (e) => !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1);
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    body.classList.add('dragging');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    if (dragDepth === 0) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) body.classList.remove('dragging');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    body.classList.remove('dragging');
    const dt = e.dataTransfer;
    if (!dt) return;
    const files = dt.files ? Array.prototype.slice.call(dt.files) : [];
    const img = files.find((f) => (f.type ? f.type.indexOf('image/') === 0 : IMAGE_RE.test(f.name || '')));
    if (img) loadFile(img);
    else if (files.length) toast('That file is not an image. Try a JPG, PNG or WEBP.');
  });

  // paste from clipboard
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.type && it.type.indexOf('image/') === 0) {
        const f = it.getAsFile();
        if (f) { e.preventDefault(); loadFile(f); break; }
      }
    }
  });

  // pointer interactions on the canvas: drag the compare divider, or set the focus point
  let ptrDown = null, draggingCompare = false;
  canvas.addEventListener('pointerdown', (e) => {
    if (!state.img || state.phase !== 'settled') return;
    if (e.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (view.w / rect.width);
    ptrDown = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (params.compare) {
      draggingCompare = true;
      requestFrame();
      params.compareX = clamp(x / view.w, 0, 1);
      canvas.setPointerCapture(e.pointerId);
    }
  });
  window.addEventListener('pointermove', (e) => {
    if (!draggingCompare) return;
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (view.w / rect.width);
    requestFrame();
    params.compareX = clamp(x / view.w, 0, 1);
  });
  // hover tracking for the scatter effect
  function trackHover(e) {
    if (draggingCompare) return;
    const rect = canvas.getBoundingClientRect();
    state.mouse.x = (e.clientX - rect.left) * (view.w / rect.width);
    state.mouse.y = (e.clientY - rect.top) * (view.h / rect.height);
    state.mouse.active = true;
    if (params.motion && (params.depth || (params.scatter && params.mode!=='stipple')) && !params.compare) requestFrame();
  }
  canvas.addEventListener('pointerenter', trackHover);
  canvas.addEventListener('pointermove', trackHover);
  canvas.addEventListener('pointerleave', () => { state.mouse.active = false; if (params.depth) requestFrame(); });
  // a cancelled pointer (system gesture, touch cancel) never sends pointerup
  const endCompareDrag = () => { draggingCompare = false; ptrDown = null; };
  canvas.addEventListener('pointercancel', endCompareDrag);
  canvas.addEventListener('lostpointercapture', endCompareDrag);
  window.addEventListener('pointerup', (e) => {
    if (draggingCompare) {
      endCompareDrag();
      return;
    }
    if (!ptrDown || !state.img || state.phase !== 'settled' || params.compare) { ptrDown = null; return; }
    const dx = e.clientX - ptrDown.x, dy = e.clientY - ptrDown.y;
    if (Math.hypot(dx, dy) > 6) { ptrDown = null; return; }
    if (performance.now() - ptrDown.t > 400) { ptrDown = null; return; }
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (view.w / rect.width);
    const y = (e.clientY - rect.top) * (view.h / rect.height);
    if (params.wave && params.motion) {
      const z=1+(state.zoomMax-1)*easeZoom(state.zoomProg);
      state.ripple={x:state.focus.x+(x-state.focus.x)/z,y:state.focus.y+(y-state.focus.y)/z,start:performance.now()};
      ptrDown=null;
      requestFrame();
      return;
    }
    state.focus.x = clamp(x, view.w * 0.2, view.w * 0.8);
    state.focus.y = clamp(y, view.h * 0.2, view.h * 0.8);
    state.focusLock = true;
    if(advanced()) {
      state.zoomMax=2.35;
      for(const b of $('faceList').children) b.setAttribute('aria-pressed','false');
    }
    requestFrame();
    toast('Focus set');
    ptrDown = null;
  });

  /* ============================================================
     built-in sample portrait (drawn once, no upload needed)
     ============================================================ */
  let sampleBusy = false;
  function paintSample(c) {
    const W = 640, H = 800;
    const ell = (x, y, rx, ry, rot) => { c.beginPath(); c.ellipse(x, y, rx, ry, rot || 0, 0, Math.PI * 2); };

    // backdrop: umber night with a warm halo behind the head
    let g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#130d09');
    g.addColorStop(0.5, '#2c1d13');
    g.addColorStop(1, '#0c0806');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    g = c.createRadialGradient(320, 320, 30, 320, 340, 380);
    g.addColorStop(0, 'rgba(242, 192, 128, 0.58)');
    g.addColorStop(0.5, 'rgba(196, 138, 84, 0.22)');
    g.addColorStop(1, 'rgba(20, 12, 8, 0)');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // hair: large dark mass with a warm sheen
    c.fillStyle = '#20140d';
    ell(320, 372, 206, 252); c.fill();
    c.beginPath();
    c.moveTo(132, 470);
    c.bezierCurveTo(96, 560, 108, 640, 156, 690);
    c.lineTo(262, 640);
    c.bezierCurveTo(196, 590, 174, 530, 180, 470);
    c.closePath();
    c.fill();
    c.beginPath();
    c.moveTo(508, 470);
    c.bezierCurveTo(544, 560, 532, 640, 484, 690);
    c.lineTo(378, 640);
    c.bezierCurveTo(444, 590, 466, 530, 460, 470);
    c.closePath();
    c.fill();
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(164, 110, 64, 0.55)';
    c.lineWidth = 16;
    c.beginPath();
    c.arc(320, 372, 196, Math.PI * 1.06, Math.PI * 1.48);
    c.stroke();
    c.strokeStyle = 'rgba(222, 166, 108, 0.45)';
    c.lineWidth = 8;
    c.beginPath();
    c.arc(320, 372, 168, Math.PI * 1.10, Math.PI * 1.40);
    c.stroke();

    // neck, then the dark garment over its base
    c.fillStyle = '#a9764f';
    c.beginPath();
    c.moveTo(282, 470);
    c.lineTo(358, 470);
    c.bezierCurveTo(360, 540, 372, 580, 392, 606);
    c.bezierCurveTo(352, 630, 288, 630, 248, 606);
    c.bezierCurveTo(268, 580, 280, 540, 282, 470);
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(84, 50, 30, 0.6)';
    ell(320, 502, 58, 30); c.fill();
    c.fillStyle = '#24170f';
    c.beginPath();
    c.moveTo(30, H);
    c.bezierCurveTo(80, 660, 200, 610, 282, 596);
    c.lineTo(358, 596);
    c.bezierCurveTo(440, 610, 560, 660, 610, H);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(226, 172, 108, 0.6)';
    c.lineWidth = 10;
    c.beginPath();
    c.moveTo(150, 700);
    c.bezierCurveTo(200, 646, 252, 616, 292, 604);
    c.stroke();
    c.strokeStyle = 'rgba(226, 172, 108, 0.3)';
    c.beginPath();
    c.moveTo(490, 700);
    c.bezierCurveTo(440, 646, 388, 616, 348, 604);
    c.stroke();

    // ears
    c.fillStyle = '#c08a5c';
    ell(200, 376, 14, 30, -0.1); c.fill();
    ell(440, 376, 14, 30, 0.1); c.fill();

    // face, lit from the upper left
    g = c.createRadialGradient(278, 300, 20, 320, 368, 205);
    g.addColorStop(0, '#f6d7ab');
    g.addColorStop(0.45, '#d9a673');
    g.addColorStop(0.8, '#a9754b');
    g.addColorStop(1, '#7c5233');
    c.fillStyle = g;
    ell(320, 360, 124, 158); c.fill();
    g = c.createLinearGradient(320, 0, 448, 0);
    g.addColorStop(0, 'rgba(70, 40, 22, 0)');
    g.addColorStop(1, 'rgba(70, 40, 22, 0.5)');
    c.fillStyle = g;
    ell(320, 360, 124, 158); c.fill();

    // hairline: the hair sweeps over the top of the forehead
    c.fillStyle = '#20140d';
    c.beginPath();
    c.moveTo(196, 330);
    c.bezierCurveTo(212, 236, 282, 190, 340, 192);
    c.bezierCurveTo(410, 194, 446, 260, 444, 330);
    c.bezierCurveTo(420, 268, 378, 232, 320, 230);
    c.bezierCurveTo(262, 228, 220, 268, 196, 330);
    c.closePath();
    c.fill();

    // brows
    c.strokeStyle = 'rgba(52, 30, 16, 0.9)';
    c.lineWidth = 9;
    c.beginPath();
    c.moveTo(244, 322);
    c.quadraticCurveTo(272, 304, 300, 314);
    c.stroke();
    c.beginPath();
    c.moveTo(340, 314);
    c.quadraticCurveTo(368, 304, 396, 322);
    c.stroke();

    // eye sockets and eyes
    c.fillStyle = 'rgba(96, 58, 34, 0.4)';
    ell(272, 352, 34, 15); c.fill();
    ell(368, 352, 34, 15); c.fill();
    c.fillStyle = '#23140c';
    ell(272, 354, 21, 10); c.fill();
    ell(368, 354, 21, 10); c.fill();
    c.fillStyle = '#fbe9c9';
    ell(266, 351, 5, 4); c.fill();
    ell(362, 351, 5, 4); c.fill();

    // nose: side shadow, tip and a soft highlight
    c.fillStyle = 'rgba(104, 62, 36, 0.42)';
    c.beginPath();
    c.moveTo(330, 356);
    c.bezierCurveTo(342, 398, 344, 424, 332, 438);
    c.bezierCurveTo(326, 444, 314, 446, 304, 440);
    c.bezierCurveTo(320, 432, 326, 404, 322, 360);
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(70, 40, 22, 0.55)';
    ell(310, 440, 9, 5); c.fill();
    ell(330, 440, 8, 5); c.fill();
    c.fillStyle = 'rgba(255, 232, 196, 0.5)';
    ell(308, 398, 6, 26, 0.12); c.fill();

    // lips
    c.fillStyle = '#8f4434';
    c.beginPath();
    c.moveTo(278, 482);
    c.quadraticCurveTo(300, 468, 320, 474);
    c.quadraticCurveTo(340, 468, 362, 482);
    c.quadraticCurveTo(320, 496, 278, 482);
    c.closePath();
    c.fill();
    c.fillStyle = '#b45f49';
    c.beginPath();
    c.moveTo(284, 488);
    c.quadraticCurveTo(320, 510, 356, 488);
    c.quadraticCurveTo(320, 498, 284, 488);
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(250, 210, 170, 0.45)';
    ell(314, 494, 16, 4, 0.05); c.fill();

    // cheek light
    c.fillStyle = 'rgba(255, 226, 186, 0.28)';
    ell(258, 400, 30, 22, -0.3); c.fill();
    ell(388, 400, 26, 20, 0.3); c.fill();
  }

  function makeSampleFile() {
    return new Promise((resolve) => {
      const cv = document.createElement('canvas');
      cv.width = 640; cv.height = 800;
      const c = cv.getContext('2d');
      try { paintSample(c); } catch (e) { resolve(null); return; }
      const pack = (blob) => {
        if (blob) { resolve(new File([blob], 'sample-portrait.jpg', { type: 'image/jpeg' })); return; }
        try {
          const bin = atob(cv.toDataURL('image/jpeg', 0.9).split(',')[1]);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          resolve(new File([arr], 'sample-portrait.jpg', { type: 'image/jpeg' }));
        } catch (e) { resolve(null); }
      };
      if (cv.toBlob) cv.toBlob(pack, 'image/jpeg', 0.92); else pack(null);
    });
  }

  /* ============================================================
     init
     ============================================================ */
  function lightDevice() {
    return params.quality === 'eco' || (params.quality === 'auto' &&
      (navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 2));
  }
  const cacheBudget = () => lightDevice() ? 3200000 : 9000000;
  const isText = mode => ['letters','matrix','binary','persian','custom'].includes(mode);
  const duration = base => (params.duration ? params.duration*100 : base)*100/params.speed;
  let previewJob = 0;
  function previews() {
    const job=++previewJob;
    if (!panelOpen || els.panelSecs[0].hidden || !state.img) return;
    const {grid}=state;
    const sample=grid.sample;
    if (!sample) {
      els.styleBtns.forEach(function (b) { const cv = b.querySelector('canvas'); if (cv) cv.remove(); });
      return;
    }
    const {dx,dy,dw,dh}=sample;
    const scale=Math.min(216/dw,148/dh);
    const w=dw*scale,h=dh*scale;
    const cellH=Math.max(4,Math.min(w,h)/22),cellW=cellH*0.65;
    const marks=[];
    // Downsample the actual tone field once for all material thumbnails.
    const tones=new Float32Array(grid.cols*grid.rows);
    for (const c of state.cells) tones[c.gy*grid.cols+c.gx]=c.t;
    for (let gy=0; gy<h/cellH; gy++) for (let gx=0; gx<w/cellW; gx++) {
      const x=(gx+0.5)*cellW, y=(gy+0.5)*cellH;
      const col=Math.floor((dx+x/scale)/grid.cellW),row=Math.floor((dy+y/scale)/grid.cellH);
      const t=tones[row*grid.cols+col];
      if (!t) continue;
      const mark={x,y,gx,gy,t,a:1,ci:Math.round(255*t),gi:Math.floor(t*(state.ramp.length-1))};
      if(advanced() && params.blend) {
        mark.color=Advanced.shade({gx:col,gy:row},sample,grid.cols,state.lutRGB[mark.ci],params.blend/100);
      }
      marks.push(mark);
    }
    let index=0;
    function next() {
      if (job!==previewJob || !panelOpen) return;
      const btn=els.styleBtns[index++];
      const mode=btn.dataset.style;
      let cv=btn.querySelector('canvas');
      if (!cv) {
        cv=document.createElement('canvas');
        cv.setAttribute('aria-hidden','true');
        btn.prepend(cv);
      }
      cv.width=224; cv.height=156;
      const g=cv.getContext('2d');
      g.translate((224-w)/2,(156-h)/2);
      g.font='500 '+cellH*1.1+'px '+FONT_STACK;
      g.textAlign='center'; g.textBaseline='middle';
      for (const c of marks) {
        if (mode==='stipple') {
          g.fillStyle=c.color||state.lut[c.ci];
          for (let n=0;n<7;n++) g.fillRect(c.x+cellW*(hash2(c.gx+n,c.gy)-0.5),c.y+cellH*(hash2(c.gy+n,c.gx)-0.5),1.25,1.25);
        } else {
          drawScatterCell(g,c,c.x,c.y,cellW,cellH,mode,state.lut);
        }
      }
      if (index<els.styleBtns.length) requestAnimationFrame(next);
    }
    requestAnimationFrame(next);
  }

  const advanced=()=>params.engine==='advanced';
  let cancelAnalysis=null, selectedFace=-1, blendFrame=0;
  function resetAnalysis() {
    Portrait.cancel();
    if (cancelAnalysis) cancelAnalysis();
    cancelAnalysis=null;
    state.faces=[];
    state.face=null;
    state.faceReady=state.finding=state.focusLock=false;
    state.zoomMax=2.35;
    state.zoomProg=0;
    selectedFace=-1;
    $('faceList').replaceChildren();
  }

  function listFaces() {
    const list=$('faceList');
    list.replaceChildren();
    if (!state.faces.length) return;
    for(let i=-1;i<state.faces.length;i++) {
      const button=document.createElement('button');
      button.textContent=i<0?'Auto':String(i+1);
      button.setAttribute('aria-pressed',String(i===selectedFace));
      if(i>=0) {
        const f=state.faces[i], img=state.img;
        const cv=document.createElement('canvas');
        cv.width=cv.height=84;
        cv.getContext('2d').drawImage(img,(f.x-f.w/2)*img.width,(f.y-f.h/2)*img.height,
          f.w*img.width,f.h*img.height,0,0,84,84);
        button.prepend(cv);
        button.setAttribute('aria-label','Focus on face '+(i+1));
      }
      button.onclick=()=>{
        selectedFace=i;
        state.focusLock=false;
        state.zoomProg=0;
        state.paused=false;
        Advanced.frame(state,view,i);
        for(const b of list.children) b.setAttribute('aria-pressed',String(b===button));
        syncUI();
      };
      list.append(button);
    }
  }

  function detectAdvanced() {
    if(state.finding || state.faceReady || !state.img) return;
    const img=state.img, status=$('faceStatus');
    state.finding=true;
    status.textContent='Mapping faces on this device…';
    const finish=({faces=[],error})=>{
      if(img!==state.img || !advanced()) return;
      state.finding=false;
      state.faceReady=true;
      state.faces=faces;
      requestFrame();
      cancelAnalysis=null;
      status.textContent=error?'Face analysis unavailable. Use Classic or continue without face detail.':
        faces.length?faces.length+' detected · Auto keeps all faces in view':'No faces found. Tap to focus.';
      if(error) console.warn(error);
      listFaces();
      if(faces.length) {
        analyze(); buildParticles(); renderCache(); syncUI();
      }
    };
    try { cancelAnalysis=Advanced.find(img,finish); }
    catch(error) { finish({error}); }
  }

  function recolor() {
    if (!advanced() || !state.grid || !state.grid.sample) return;
    const {cols,sample}=state.grid;
    for(const cell of state.cells) {
      cell.color=params.blend?Advanced.shade(cell,cell.small?state.grid.fine:sample,cols,state.lutRGB[cell.ci],params.blend/100):null;
    }
  }


  function detectFace() {
    if(advanced()) return detectAdvanced();
    const needed=params.faceFocus || params.smart || params.background!=='keep';
    const status=$('faceStatus');
    if (!needed) { status.textContent=''; return; }
    if (state.faceReady) {
      status.textContent=state.face?'Face detected locally':'No face detected. Using the centre for effects.';
      return;
    }
    if (state.finding || !state.img) return;
    state.finding=true;
    status.textContent='Finding a face…';
    const img=state.img;
    Portrait.find(img,face=>{
      if (img!==state.img) return;
      state.finding=false;
      state.faceReady=true;
      state.face=face;
      detectFace();
      if (face && (params.faceFocus || params.smart || params.background!=='keep')) {
        analyze(); buildParticles(); renderCache(); syncUI();
      }
    });
  }

  function refresh(key) {
    if(key==='engine') {
      resetAnalysis();
      restore({...params});
      return;
    }
    if(key==='blend') {
      if(!blendFrame) blendFrame=requestAnimationFrame(()=>{
        blendFrame=0;
        if(advanced()) { recolor(); renderCache(); }
      });
      return;
    }
    if (key==='pinch') { ptrDown=null; syncUI(); return; }
    state.introDur=duration(3400);
    if (state.transition) state.transition.dur=duration(TRANS_DUR[state.transition.type]);
    if (key==='faceFocus') state.focusLock=false;
    if (key==='quality') { onResize(); return; }
    if (['speed','duration','depth','wave'].includes(key)) { requestFrame(); return; }
    detectFace();
    requestReprocess(1);
  }

  function restore(settings) {
    clearTimeout(reprocessTimer);
    reprocessKind=0;
    if(settings.engine!==params.engine) resetAnalysis();
    Object.assign(params,settings);
    state.focusLock=false;
    state.zoomProg=0; state.paused=false;
    state.introDur=duration(3400);
    for (const b of els.styleBtns) {
      const on = b.dataset.style === params.mode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    setTransition(params.transition);
    measureView(); measureRamp(); buildLut(); reprocess(2);
    detectFace();
  }

  function explode() {
    if (!state.cache) return;
    if (!params.motion) return toast('Turn on Motion in Tune first.');
    // the very same transition a first photo (or a new photo) plays with Explosion chosen
    state.phase='trans';
    state.transition=burstTransition(state.particles, state.cache, 1, null, sameDenseBurst());
    state.introOld=null;
    state.zoomProg=0;
    closePanel();
    syncUI();
  }
  const controls=setupControls({params,state,els,canvas,toast,openPanel,refresh,restore,requestFrame,explode});


  (async function init() {
    measureView();
    state.focus.x = view.w / 2;
    state.focus.y = view.h / 2;
    initDust();
    measureRamp();
    syncUI();
    requestFrame();

    // when the web fonts arrive, re-measure the ramp and repaint with the real face
    ensureFonts().then(syncFonts, () => {});
  })();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
})();
