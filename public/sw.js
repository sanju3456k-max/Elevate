// Service Worker for Elevate Math Practice PWA (WebAPK Compliant)
const CACHE_NAME = 'elevate-pwa-v21';
const THUMB_CACHE_NAME = 'elevate-thumb-cache-v1';
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/manifest.json',
  '/favicon.ico?v=17',
  '/favicon.svg?v=17',
  '/icon-192.png?v=17',
  '/icon-512.png?v=17',
  '/icon-maskable-192.png?v=17',
  '/icon-maskable-512.png?v=17',
  '/apple-touch-icon.png?v=17',
  '/assets/preplens-icon.png?v=17',
  '/assets/preplens-icon.svg?v=17',
  '/assets/elevate-watermark.svg?v=17'
];

// Install: Cache critical shell assets safely without failing if one asset is missing
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ASSETS.map((url) =>
          fetch(url, { cache: 'no-cache' })
            .then((response) => {
              if (response.ok) {
                return cache.put(url, response);
              }
            })
            .catch((err) => {
              console.warn('[SW] Could not precache:', url, err);
            })
        )
      );
    }).then(() => self.skipWaiting())
  );
});

// Activate: Clean up previous cache versions (preserve immutable thumbnail store) & claim all clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== THUMB_CACHE_NAME) {
            return caches.delete(key);
          }
        })
      )
    ).then(() => self.clients.claim())
  );
});

// Fetch: Stale-while-revalidate for static assets, network-first with offline fallback for navigation
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Skip non-GET and cross-origin extension requests
  if (request.method !== 'GET' || !request.url.startsWith('http')) {
    return;
  }

  // Persistent Cache-First for immutable lecture thumbnails (/api/live/thumb?t=...)
  if (request.url.includes('/api/live/thumb')) {
    event.respondWith(
      caches.open(THUMB_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkResponse = await fetch(request);
        if (networkResponse && networkResponse.ok) {
          cache.put(request, networkResponse.clone()).catch(() => {});
        }
        return networkResponse;
      })
    );
    return;
  }

  // Bypass backend API calls, Firebase API, telemetry, or binary APK downloads
  if (
    request.url.includes('/api/') ||
    request.url.includes('firestore.googleapis.com') || 
    request.url.includes('identitytoolkit.googleapis.com') ||
    request.url.endsWith('.apk') ||
    request.url.includes('.apk?')
  ) {
    return;
  }

  // Handle SPA Navigation requests
  if (request.mode === 'navigate' || (request.headers.get('accept') && request.headers.get('accept').includes('text/html'))) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cachedIndex = await cache.match('/index.html') || await cache.match('/');
          if (cachedIndex) return cachedIndex;
          return new Response('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' }
          });
        })
    );
    return;
  }

  // Handle static assets & scripts with 0ms cache-first strategy + graceful offline fallback
  event.respondWith(
    caches.match(request).then(async (cachedResponse) => {
      if (cachedResponse) {
        // Return cached version immediately for 0ms offline launch
        // Background revalidate if online
        fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const copy = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
          })
          .catch(() => {});
        return cachedResponse;
      }

      // Not in cache: fetch from network and store copy in cache
      try {
        const networkResponse = await fetch(request);
        if (networkResponse && networkResponse.status === 200) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return networkResponse;
      } catch (err) {
        console.warn('[SW] Offline asset fetch failed:', request.url);
        // Safe fallbacks so script/style tags don't throw uncaught network errors that block React
        if (request.destination === 'script' || request.url.endsWith('.js') || request.url.endsWith('.tsx')) {
          return new Response('/* Offline JS fallback */', {
            status: 200,
            headers: { 'Content-Type': 'application/javascript' }
          });
        }
        if (request.destination === 'style' || request.url.endsWith('.css')) {
          return new Response('/* Offline CSS fallback */', {
            status: 200,
            headers: { 'Content-Type': 'text/css' }
          });
        }
        return new Response('', { status: 204, statusText: 'Offline Asset Unavailable' });
      }
    })
  );
});

// Listen for skip waiting message from app
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Handle notification click on Web / PWA (works both when tab is open and when app was closed)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const params = new URLSearchParams();
  if (notifData.actionTab) params.set('notifTab', String(notifData.actionTab));
  if (notifData.liveClassId) params.set('liveClassId', String(notifData.liveClassId));
  if (notifData.batchId) params.set('batchId', String(notifData.batchId));
  if (notifData.targetBatchId && !notifData.batchId) params.set('batchId', String(notifData.targetBatchId));
  if (notifData.testId) params.set('testId', String(notifData.testId));
  if (notifData.targetTestId && !notifData.testId) params.set('testId', String(notifData.targetTestId));
  const query = params.toString();
  const baseTargetUrl = notifData.url || '/';
  const targetUrl = query
    ? (baseTargetUrl.includes('?') ? `${baseTargetUrl}&${query}` : `${baseTargetUrl}?${query}`)
    : baseTargetUrl;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          client.postMessage({
            type: 'NAVIGATE_NOTIFICATION',
            payload: notifData,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// Handle push notification when Web Push / FCM WebPush payload arrives (including when app is closed)
self.addEventListener('push', (event) => {
  if (!event.data) return;
  try {
    let raw = {};
    try {
      raw = event.data.json();
    } catch {
      raw = { title: 'Elevate Updates', body: event.data.text() };
    }
    const fcmNotif = raw.notification || {};
    const customData = raw.data || {};

    // Silent retraction: dismiss deleted announcement/update from OS tray & open tabs
    if (customData.action === 'retract_notification' && customData.tagId) {
      const targetTag = `elevate-${customData.tagId}`;
      event.waitUntil(
        Promise.all([
          self.registration.getNotifications({ tag: targetTag }).then((list) => {
            list.forEach((n) => n.close());
          }),
          self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
              try {
                client.postMessage({
                  type: 'ELEVATE_PUSH_RETRACT',
                  payload: {
                    tagId: String(customData.tagId),
                    announcementId: customData.announcementId ? String(customData.announcementId) : undefined,
                  },
                });
              } catch {}
            }
          }),
        ])
      );
      return;
    }

    const title = fcmNotif.title || raw.title || customData.title || 'Elevate Updates';
    const body = fcmNotif.body || raw.body || customData.body || '';
    const link = (raw.fcmOptions && raw.fcmOptions.link) || fcmNotif.click_action || customData.url || '/';
    const mergedData = { ...customData, url: link };
    const stableTag = customData.tagId
      ? `elevate-${customData.tagId}`
      : (fcmNotif.tag || raw.fcmMessageId || raw.tag || `elevate-${Date.now()}`);

    const options = {
      body,
      icon: fcmNotif.icon || raw.icon || '/icon-192.png',
      badge: fcmNotif.badge || raw.badge || '/icon-192.png',
      tag: stableTag,
      renotify: false,
      data: mergedData,
      vibrate: [200, 100, 200],
    };

    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        // Inform open windows so client-side watcher skips showing a second duplicate notification
        // and immediately refreshes live classes / updates state in real time
        for (const client of clientList) {
          try {
            if (customData.tagId) {
              client.postMessage({
                type: 'ELEVATE_PUSH_SEEN',
                payload: { tagId: String(customData.tagId), tag: stableTag },
              });
            }
            client.postMessage({
              type: 'ELEVATE_PUSH_RECEIVED',
              payload: { title, body, data: mergedData },
            });
          } catch {}
        }
        return self.registration.showNotification(title, options);
      })
    );
  } catch (err) {
    console.warn('[SW] Push parse error:', err);
  }
});

