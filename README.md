# Digit Face

**Digit Face** is a web app (PWA) that turns any portrait photograph into artwork built from letters, marks, and particles. Everything runs inside the user's browser — no photo ever leaves the device.

**Live demo (GitHub Pages):** <https://milad-del.github.io/digit-face/>

![Overview of all 17 styles on the built-in sample portrait](samples/overview.jpg)

> All images on this page were rendered with the app's own sample portrait (the *Try a sample portrait* button) and these settings: engine Advanced, detail 100, contrast 72.

## Samples

| | | |
|:---:|:---:|:---:|
| ![Letters](samples/letters.webp) **Letters** — glyphs chosen by darkness and edge direction | ![Stipple](samples/stipple.webp) **Stipple** — soft, continuous grain | ![Mosaic](samples/mosaic.webp) **Mosaic** — tiled squares |
| ![Lines](samples/lines.webp) **Lines** — horizontal strokes weighted by tone | ![Halftone](samples/halftone.webp) **Halftone** — print-style dots | ![Stars](samples/stars.webp) **Stars** — tonal stars |
| ![Matrix](samples/matrix.webp) **Matrix** — a rain of characters | ![Persian](samples/persian.webp) **Persian** — Persian letters | ![Cyber](samples/cyber.webp) **Cyber** — neon blocks |
| ![Glitch](samples/glitch.webp) **Glitch** — split colour channels | ![Watercolor](samples/watercolor.webp) **Watercolor** — pigment washes | ![Rings](samples/rings.webp) **Rings** — concentric rings |

All 17 styles: `letters`, `stipple`, `particles`, `mosaic`, `lines`, `diamonds`, `stitch`, `stars`, `rings`, `matrix`, `glitch`, `cyber`, `watercolor`, `halftone`, `binary`, `persian`, and `custom` (your own text).

## Features

- **17 rendering styles** with live previews. Text styles (Letters, Custom) pick each glyph by darkness and edge direction; Matrix, Binary, and Persian use a fixed alphabet whose glyph size and stroke weight grow with the tone.
- **Two rendering engines:** `Classic` (light and fast) and `Advanced` (on-device face detection and 68-point landmarks via pico.js and face-api.js bundled in `vendor/` — no internet or server needed).
- **Face management:** multi-face detection, focus on one person, auto zoom, extra detail around eyes and lips, and soft background cutout.
- **Tone calibration:** for every non-stipple style the ink response curve is measured empirically, so brightness stays soft and continuous across all tone steps — highlights no longer clip to the brightest step and eyes/lips no longer turn harsh.
- **WebGL2 renderer** (`dgl`) for dense scenes with a software fallback, a full-density particle explosion on style change, particle morph between two photos, and a touch ripple.
- **Music response:** play a local audio file and the portrait moves with the bass.
- **Export:** save as PNG, record a silent WebM video, before/after compare, presets, and undo/redo.
- **PWA & offline:** a service worker caches the app, so it keeps working after the first visit without a connection.
- **Android app:** the same web app packaged with Capacitor; the signed APK is in the repository root: [DigitFace-1.0.apk](DigitFace-1.0.apk).

## Run locally

Serve the folder with any static web server; `index.html` needs `vendor/` and the JS/CSS files next to it. Offline caching and PWA install require HTTPS or `localhost`.

```bash
# with Node
npx serve .
# or any other static server, e.g. Python
python3 -m http.server 8080
```

Web fonts are loaded from Google Fonts when available; the Android build ships local fonts.

## Project layout

```
index.html            main page, panels and templates
app.js                core: grid, tone calibration, rendering, animations, export
studio.js             marks for Glitch/Cyber/Halftone/Watercolor and other studio styles
advanced.js           Advanced engine, face and lighting analysis
portrait.js           face mask, blur and soft cutout
motion.js             animations and particle morph
controls.js           UI control wiring
studio.css            styles
sw.js                 service worker (offline cache)
vendor/               pico.js, face-api.js (landmarks) and models — MIT
samples/              sample renders with the built-in sample portrait (used in this README)
tests/                automated tests (browser / Playwright)
mobile/               Capacitor Android project (icons, splash, build script)
```

## Tests

```bash
node tests/sw.mjs          # service worker and cache checks
node tests/render.mjs      # renders every style (needs Chrome; CHROME_PATH optional)
```

The interaction tests need `playwright-core`; install it in a separate folder and point `NODE_PATH` at its `node_modules`:

```bash
node tests/browser.cjs     # UI interaction
node tests/advanced.cjs    # Advanced engine, performance and WebGL
node tests/offline.cjs     # offline cache, legacy preset, exports
```

The app has no npm runtime dependencies.

## Android build

Inside `mobile/`:

```bash
node sync-web.mjs            # copy the web app into mobile/www with local fonts
npx cap sync android
node build-apk.mjs assembleRelease
```

A signed release build needs `mobile/keystore.properties` and the signing key, which (like in any Android project) are not committed. The APK is written to `mobile/android/app/build/outputs/apk/release/`.

## iOS

The project is built with Capacitor and an iOS platform can be added, but building a signed `.ipa` requires macOS with Xcode (or a cloud Mac CI runner) plus an Apple Developer account; it cannot be done on Windows.

## Credits

- [pico.js](https://github.com/tehnokv/picojs) and the Pico facefinder cascade by Nenad Markus — MIT licence (`vendor/facefinder-LICENSE`).
- [face-api.js](https://github.com/justadudewhohacks/face-api.js) and its 68-point weights — MIT licence (`vendor/face-api-LICENSE`).

Test results are documented in [QA.md](QA.md).
