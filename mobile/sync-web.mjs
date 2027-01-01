// Copies the web app (the folder above) into mobile/www and makes it
// self-contained for Android: local fonts instead of Google Fonts, and no
// service worker (an APK update must always show its own files).
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const www = join(here, 'www');

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });

// everything the page needs at runtime (tests, docs and the web manifest's SW stay out)
const files = ['index.html', 'studio.css', 'app.js', 'advanced.js', 'controls.js', 'motion.js', 'portrait.js', 'studio.js', 'icon.svg'];
for (const f of files) cpSync(join(root, f), join(www, f));
cpSync(join(root, 'vendor'), join(www, 'vendor'), { recursive: true });
cpSync(join(here, 'fonts'), join(www, 'fonts'), { recursive: true });

// index.html: local fonts, same id so app.js waits for them as before
let html = readFileSync(join(www, 'index.html'), 'utf8');
html = html.replace(/^<link rel="preconnect"[^>]*>\r?\n/gm, '');
html = html.replace(/<link id="fontCss"[^>]*>/, '<link id="fontCss" rel="stylesheet" href="fonts/fonts.css">');
if (!html.includes('href="fonts/fonts.css"')) throw new Error('font link swap failed');
writeFileSync(join(www, 'index.html'), html);

// app.js: no service worker inside the app shell
let app = readFileSync(join(www, 'app.js'), 'utf8');
const swBlock = /\n\s*if \('serviceWorker' in navigator\) \{\s*\n\s*window\.addEventListener\('load', \(\) => \{\s*\n\s*navigator\.serviceWorker\.register\('sw\.js'\)\.catch\(\(\) => \{\}\);\s*\n\s*\}\);\s*\n\s*\}\n/;
if (!swBlock.test(app)) throw new Error('service worker block not found in app.js');
app = app.replace(swBlock, '\n');
writeFileSync(join(www, 'app.js'), app);

console.log('mobile/www synced:', files.length + 2, 'files + vendor + fonts');
