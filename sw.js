"use strict";
self.addEventListener("fetch", event=>{
  if(event.request.mode!=="navigate" || new URL(event.request.url).origin!==self.location.origin)return;
  event.respondWith(fetch(event.request).catch(()=>new Response(
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><h1>Путевые листы</h1><p>Проверьте интернет и обновите страницу.</p><a href="./">Открыть снова</a></html>',
    {status:503,headers:{"Content-Type":"text/html; charset=utf-8"}}
  )));
});
