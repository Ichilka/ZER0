// Shows phone alerts. It keeps nothing offline, so a phone never shows an old ZER0.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('push', e => {
  let m = {}
  try { m = e.data.json() } catch { /* shown without details */ }
  e.waitUntil(self.registration.showNotification(m.title || 'ZER0', { body: m.body || '', tag: m.tag || 'zer0', icon: '/icon-192.png' }))
})
self.addEventListener('notificationclick', e => {
  e.notification.close()
  e.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!page) return self.clients.openWindow('/#need')
    page.postMessage('need')
    return page.focus()
  })())
})
