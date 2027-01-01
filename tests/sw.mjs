import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const scope = 'https://example.org/app/';
const prefix = 'digit-face:' + scope + ':v';
const events = {}, deleted = [], entries = new Map();
const cache = {
  addAll: async requests => requests.forEach(r => entries.set(r.url, 'initial')),
  match: async key => entries.get(key),
  put: async (key,value) => entries.set(key,value)
};
let offline = false;
const self = {
  registration: {scope}, location: new URL(scope),
  addEventListener: (type,fn) => events[type] = fn,
  skipWaiting() {}, clients: {claim() {}}
};
vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url),'utf8'),{
  self, URL, Request,
  caches: {
    open: async () => cache,
    keys: async () => ['unrelated', prefix+'2', prefix+'5', 'digit-face:https://example.org/other/:v3'],
    delete: async key => deleted.push(key)
  },
  fetch: async () => {
    if (offline) throw Error('offline');
    return {ok:true,type:'basic',clone:()=>'updated'};
  }
});
async function dispatch(type,request) {
  const tasks = [];
  let response;
  events[type]({request,waitUntil:p=>tasks.push(p),respondWith:p=>response=p});
  await Promise.all(tasks);
  return response;
}
const get = path => dispatch('fetch',{method:'GET',url:scope+path});
await dispatch('install');
await dispatch('activate');
assert.deepEqual(deleted,[prefix+'2', prefix+'5']);
assert.equal(entries.size,13);
await get('index.html?fresh');
assert.equal(await get('icon.svg?v=3'),'initial');
offline = true;
assert.equal(await get(''),'updated');
assert.equal(await get('index.html'),'updated');
assert.equal(await get('icon.svg'),'updated');
assert.equal(await get('manifest.webmanifest'),'initial');
assert.equal(await get('advanced.js'),'initial');
assert.equal(await get('vendor/landmarks.js'),'initial');
assert.equal(await get('other'),undefined);
console.log('Service worker checks passed');
