/* AQRAP BANK — Service Worker */
importScripts('core.js');

const VERSION = 'aqrap-v2.1.1';
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'qr.js', 'shop.js', 'core.js', 'icons.js', 'theme.js', 'manifest.json',
  'icons/logo.svg', 'icons/emblem.svg', 'icons/wordmark.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/maskable-512.png', 'icons/icon-96.png', 'icons/apple-touch-icon.png', 'icons/favicon.png', 'apps-script/Code.gs'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'aqrap-fonts').map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // never cache the Apps Script API
  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('googleusercontent.com')) return;

  // Google Fonts: stale-while-revalidate
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) {
    e.respondWith(caches.open('aqrap-fonts').then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }

  if (url.origin !== location.origin) return;

  // app shell: cache-first, update in background
  e.respondWith(
    caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then(hit => {
      const net = fetch(req).then(r => {
        if (r.ok) caches.open(VERSION).then(c => c.put(req, r.clone()));
        return r;
      }).catch(() => hit || caches.match('index.html'));
      return hit || net;
    })
  );
});

/* ---------- background sync & notifications ---------- */
const ICON_OPTS = { icon: 'icons/icon-192.png', badge: 'icons/icon-96.png', dir: 'rtl', lang: 'ar', data: { url: './' } };

async function visibleClient() {
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  list.forEach(c => c.postMessage({ type: 'synced' }));
  return list.some(c => c.visibilityState === 'visible');
}
async function notifyFromSW(events, s) {
  if (await visibleClient()) return false;
  const { title, body } = AQ.describeEvents(events, s);
  await self.registration.showNotification(title, Object.assign({ body, tag: 'aqrap-sync', renotify: true }, ICON_OPTS));
  return true;
}
async function remindCredits(fallbackOverdue) {
  if (await visibleClient()) return false;                 // the app shows its own banner
  const s = await AQ.getSettings();
  let list = await AQ.dueReminders();
  if (!list.length && fallbackOverdue) list = await AQ.overdueCredits();
  if (!list.length) return false;
  await AQ.markReminded(list);
  const { title, body } = AQ.describeReminders(list, s);
  await self.registration.showNotification(title, Object.assign({ body, tag: 'aqrap-credit', renotify: true, requireInteraction: true }, ICON_OPTS, { data: { url: './?view=credits' } }));
  return true;
}
async function bgSync() {
  let shown = false;
  try { await AQ.sync({ notify: true, notifier: async (ev, s) => { shown = await notifyFromSW(ev, s); } }); } catch (e) {}
  try { if (await remindCredits(!shown)) shown = true; } catch (e) {}
  return shown;
}

// Real Web Push from the Apps Script (payload-less: wake up → sync → show details)
self.addEventListener('push', e => e.waitUntil((async () => {
  if (await AQ.get('pendingTest', false)) {
    await AQ.set('pendingTest', false);
    return self.registration.showNotification('AQRAP BANK', Object.assign({ body: 'الإشعارات تعمل على هذا الهاتف', tag: 'aqrap-test' }, ICON_OPTS));
  }
  const shown = await bgSync();
  // the browser requires a visible notification for every push when the app is not on screen
  if (!shown && !(await visibleClient())) {
    await self.registration.showNotification('AQRAP BANK', Object.assign({ body: 'تم تحديث الحساب من هاتف آخر', tag: 'aqrap-sync' }, ICON_OPTS));
  }
})()));

// the browser rotated the push subscription → register the new one with the script
self.addEventListener('pushsubscriptionchange', e => e.waitUntil((async () => {
  try {
    const key = await AQ.get('vapidKey', null); if (!key) return;
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((key.length + 3) % 4)), c => c.charCodeAt(0));
    const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await AQ.api({ action: 'subscribe', sub: sub.toJSON() });
  } catch (err) {}
})()));

self.addEventListener('periodicsync', e => { if (e.tag === 'aqrap-periodic') e.waitUntil(bgSync()); });
self.addEventListener('sync', e => { if (e.tag === 'aqrap-push') e.waitUntil(bgSync()); });
self.addEventListener('message', e => { if (e.data && e.data.type === 'sync-now') e.waitUntil(bgSync()); });

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { if (url !== './') c.postMessage({ type: 'open', url }); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
