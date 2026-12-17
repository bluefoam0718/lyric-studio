// Increment this revision whenever the shipped app or fonts change.
const prefix = "paizi-" + self.registration.scope + "-";
const cacheName = prefix + "3.3.1-pages.1";
const assets = ["index.html","studio.css","edit.js","app.js","controls.js","timing.js","offline.js","renderer.js","exporter.js","vendor/mediabunny.min.js","frames.js",
  "manifest.webmanifest","icons/icon-192.png","icons/icon-512.png","vendor/mp4-muxer.min.js",
  "vendor/s2t.js","fonts/MaShanZheng.ttf","fonts/NotoSerifCJKsc-SemiBold.otf",
  "fonts/TsangerZhoukeZhengdabangshu.ttf","fonts/ZhiMangXing.ttf"];
const urls = assets.map(file=>new URL(file,self.registration.scope).href);
self.addEventListener("install",e=>{
  e.waitUntil(caches.open(cacheName).then(c=>c.addAll(urls.map(url=>new Request(url,{cache:"reload"})))));
});
self.addEventListener("activate",e=>{
  e.waitUntil((async()=>{
    for (const key of await caches.keys()) if(key.startsWith(prefix) && key!==cacheName) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener("message",e=>{
  if(e.data!=="check")return;
  e.waitUntil((async()=>{
    const cache=await caches.open(cacheName);
    const stored=new Set((await cache.keys()).map(r=>r.url));
    const missing=urls.filter(url=>!stored.has(url));
    try {
      if(missing.length)await cache.addAll(missing);
      e.ports[0].postMessage(true);
    } catch {e.ports[0].postMessage(false);}
  })());
});
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET")return;
  const url=new URL(e.request.url);
  url.search="";
  if(url.href===self.registration.scope) url.pathname+="index.html";
  if(!urls.includes(url.href))return; // Never cache lyrics APIs, user files or unrelated pages.
  e.respondWith((async()=>{
    const cache=await caches.open(cacheName);
    const saved=await cache.match(url.href);
    if(saved)return saved;
    const response=await fetch(e.request);
    if(response.ok)await cache.put(url.href,response.clone());
    return response;
  })());
});
