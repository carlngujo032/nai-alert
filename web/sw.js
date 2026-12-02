// Service worker: makes the page installable AND shows push notifications on teachers' phones.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', e => {
  let d = { title: 'School Alert', body: '', tag: 'alert' };
  try { d = Object.assign(d, e.data.json()); } catch (_) {}
  e.waitUntil(self.registration.showNotification(d.title, {
    body: d.body, tag: 'school-alert', renotify: true, requireInteraction: d.tag !== 'clear' && d.tag !== 'test',
    vibrate: [600, 200, 600, 200, 600, 200, 900], icon: 'icon-192.png', badge: 'icon-192.png', data: { url: '/teacher.html' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || '/');
  }));
});
