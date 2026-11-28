/* Spearo Diary service worker: keeps the page and its scripts so the diary opens without network.
   Pages are network-first (always newest when online); libraries and icons are cache-first.
   Data calls (Supabase, forecast) are never cached here. */
const C='sd-v3';
const CORE=['/','/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png','/icons/apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);
  if(u.hostname.endsWith('supabase.co')||u.hostname.includes('open-meteo'))return;
  if(u.origin===location.origin&&r.mode==='navigate'&&!/^\/(free\/?)?$/.test(u.pathname))return;
  if(r.mode==='navigate'||(u.origin===location.origin&&/^\/(free\/?)?$/.test(u.pathname))){
    const k=/^\/free(\/|$)/.test(u.pathname)?'/free/':'/';e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(C).then(c=>c.put(k,cp));return res}).catch(()=>caches.match(k).then(m=>m||caches.match('/')))));return}
  if(u.origin===location.origin||/cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|fonts\.(googleapis|gstatic)\.com/.test(u.hostname)){
    e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{if(res.ok||res.type==='opaque'){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp))}return res})))}
});
