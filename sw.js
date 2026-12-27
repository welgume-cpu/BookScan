const CACHE='bookscan-v5-1-edges';
const ASSETS=['./','./index.html','./styles.css','./app.js','./crop.js','./edges.js',
 './edge-worker.js','./turn.js','./layout.js','./pages.js','./pdf.js',
 './manifest.webmanifest','./icon.svg','./icon.png'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 await cache.addAll(ASSETS.map(path=>new Request(new URL(path,self.location.href),{cache:'reload'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(k=>k.startsWith('bookscan-')&&k!==CACHE).map(k=>caches.delete(k)));
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET'||!event.request.url.startsWith(self.registration.scope))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  return await cache.match(event.request,{ignoreSearch:true})||fetch(event.request);
 })());
});
