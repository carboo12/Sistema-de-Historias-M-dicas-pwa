import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkOnly } from 'workbox-strategies';

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      client.postMessage({ type: 'SW_ACTIVATED' });
    }
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Data Connect responses are clinical records: never read or write them via
// Cache Storage. Queries go to the server on every execution.
registerRoute(
  ({ url }) => url.hostname === 'firebasedataconnect.googleapis.com'
    || ((url.hostname === 'localhost' || url.hostname === '127.0.0.1') && /execute(Query|Mutation)$/.test(url.pathname)),
  new NetworkOnly(),
  'POST'
);

// Navigation requests: network-first (no-store) so users always get the latest
// index.html when online, falling back to precache only when offline.
registerRoute(new NavigationRoute(async ({ request }) => {
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response && response.ok) {
      return response;
    }
  } catch {
    // Offline: fall back to precached shell
  }
  const cached = await matchPrecache('/index.html');
  return cached || Response.error();
}, {
  denylist: [/^\/api\//, /^\/assets\//]
}));

self.addEventListener('sync', (event) => {
  if (event.tag !== 'sync-offline-consultations') return;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = clients.find((entry) => entry.visibilityState === 'visible') ?? clients[0];
    if (!client) throw new Error('Abre ORTHO SPINE CENTER para completar la sincronización pendiente.');

    const channel = new MessageChannel();
    const acknowledged = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('La sincronización sigue pendiente.')), 25_000);
      channel.port1.onmessage = (message) => {
        clearTimeout(timeout);
        if (message.data?.ok) resolve();
        else reject(new Error(message.data?.message ?? 'No se pudo sincronizar.'));
      };
    });
    client.postMessage({ type: 'SYNC_OFFLINE_CONSULTATIONS' }, [channel.port2]);
    await acknowledged;
  })());
});
