// Minimal service worker so the phone treats this page as an installable app.
// It does not cache anything, so you always get the latest page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
