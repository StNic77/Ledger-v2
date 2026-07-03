/* Ledger service worker — bump VERSION on every release to force phones
   to drop the old cache and pull fresh files. This is the one lever that
   prevents the stale-cache problem after a git push. */
const VERSION='55';
const CACHE='ledger-v'+VERSION;
const ASSETS=['./','index.html','styles.css','core.js','calendar.js','spend.js','period.js','runway.js','debt.js','analytics.js','sync.js','app.js','manifest.webmanifest','icon.svg'];

self.addEventListener('install',e=>{
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).catch(()=>{}));
});

self.addEventListener('activate',e=>{
  e.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener('message',e=>{ if(e.data==='skipWaiting') self.skipWaiting(); });

/* Network-first for the app shell so a new deploy is picked up immediately;
   fall back to cache when offline. Other assets stay cache-first for speed. */
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(url.origin!==location.origin)return;
  const isShell=/\/(index\.html)?$|app\.js|styles\.css|manifest\.webmanifest/.test(url.pathname);
  if(isShell){
    e.respondWith(
      fetch(e.request).then(res=>{
        const copy=res.clone();
        caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
        return res;
      }).catch(()=>caches.match(e.request).then(h=>h||caches.match('index.html')))
    );
  } else {
    e.respondWith(
      caches.match(e.request).then(hit=>hit||fetch(e.request).then(res=>{
        const copy=res.clone();
        caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
        return res;
      }).catch(()=>caches.match('index.html')))
    );
  }
});
