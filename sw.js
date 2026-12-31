/* Notifications : affiche le message reçu et ouvre le lobby au clic. Ne garde aucune page en mémoire. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data.json(); } catch (x) { /* message vide */ }
  e.waitUntil(self.registration.showNotification(d.t || 'Sans Oreillette Fantasy', {
    body: d.m || '', tag: 'lobby-' + (d.c || ''), renotify: true, icon: 'icone-192.png', data: { url: '#/rejoindre/' + String(d.c || '').replace(/\W/g, '') }
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = new URL((e.notification.data || {}).url || '#/', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    var c = list.filter(function (x) { return x.url.indexOf(self.registration.scope) === 0; })[0];
    return c ? c.focus().then(function (w) { w.postMessage({ go: url }); }) : self.clients.openWindow(url);
  }));
});
