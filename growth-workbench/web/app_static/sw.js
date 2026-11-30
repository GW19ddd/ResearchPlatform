/* 研流演示层 · 媒体请求拦截（<img> 不经过 fetch 垫片，这里按 path 参数回放随包 SVG） */
'use strict';

self.addEventListener('install', function () {
  self.skipWaiting();
});
self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

var ASSET_ROOT = '/demo-assets/gallery/';

self.addEventListener('fetch', function (event) {
  var url;
  try { url = new URL(event.request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname !== '/api/figure-gallery/media') return;

  var path = url.searchParams.get('path') || '';
  var base = path.split(/[\\/]/).pop().replace(/\.svg$/i, '');
  if (!/^[A-Za-z0-9_.-]+$/.test(base)) {
    event.respondWith(new Response('bad path', { status: 400 }));
    return;
  }

  event.respondWith((async function () {
    var cache = await caches.open('demo-media-v2');
    var target = ASSET_ROOT + base + '.svg';
    var hit = await cache.match(target);
    if (!hit) {
      hit = await fetch(target);
      if (hit.ok) cache.put(target, hit.clone());
    }
    if (!hit || !hit.ok) return new Response('', { status: 404 });
    return new Response(hit.body, {
      status: 200,
      headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' },
    });
  })());
});
