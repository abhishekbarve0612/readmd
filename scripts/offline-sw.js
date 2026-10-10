const VERSION='__CACHE_VERSION__';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const response=await fetch('/offline-assets.json',{cache:'no-store'});
  if(!response.ok)throw new Error('Offline asset list is unavailable');
  const assets=await response.json(),cache=await caches.open(VERSION);
  await cache.addAll(assets);
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('readmd-next-')&&name!==VERSION)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.startsWith('/legacy/'))return;
  event.respondWith((async()=>{
    const cache=await caches.open(VERSION);
    try{
      const response=await fetch(req);
      if(response.ok&&(req.mode==='navigate'||url.pathname.startsWith('/_next/static/')))await cache.put(req,response.clone());
      return response;
    }catch{
      const match=await cache.match(req);if(match)return match;
      if(req.mode==='navigate')return (await cache.match(url.pathname==='/reader'?'/reader':'/'))||Response.error();
      return Response.error();
    }
  })());
});
