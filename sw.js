'use strict';

/*
 * North Pole Reporting Center - the offline page keeper.
 *
 * Relative paths everywhere: it must work at a GitHub Pages project subpath
 * (/elf-command/) exactly as it works at http://localhost:PORT/.
 *
 * - Navigation and the app shell are network-first: a new index.html is
 *   fetched when there is a connection, and only the cached copy answers
 *   offline. The app never runs stale code silently.
 * - Static assets are cache-first, inside a versioned cache that is thrown
 *   away whole when VERSION changes.
 */

const VERSION = 'npc-v6-1';
const SHELL_CACHE = 'npc-shell-' + VERSION;
const ASSET_CACHE = 'npc-assets-' + VERSION;
/* This app may share its origin (GitHub Pages serves every project under
   *.github.io). Only caches carrying one of our prefixes are ours to delete. */
const OWNED_CACHE_PREFIXES = ['npc-shell-', 'npc-assets-'];

function isOwnedCache(key) {
  return OWNED_CACHE_PREFIXES.some((prefix) => String(key).indexOf(prefix) === 0);
}

const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'favicon.svg',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => isOwnedCache(key) && key !== SHELL_CACHE && key !== ASSET_CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

function isShell(request, url) {
  return request.mode === 'navigate' || url.pathname.slice(-1) === '/' || url.pathname.slice(-11) === '/index.html';
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return; /* never another origin */

  if (isShell(request, url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match('index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      });
    })
  );
});
