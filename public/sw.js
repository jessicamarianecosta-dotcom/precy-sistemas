const CACHE_NAME = 'precy-shell-v2'
const OFFLINE_URL = '/'

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll([OFFLINE_URL]))
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  )
})

// Web Push: avisa fora do app (celular/desktop) quando o cliente aprova
// ou pede alteração numa arte — ver app/api/public/aprovacao-arte/[token]
// (que chama lib/push/sendPush.ts) para quem dispara isso.
self.addEventListener('push', (event) => {
  let payload = {}
  try { payload = event.data ? event.data.json() : {} } catch {
    payload = { title: 'Precy+', body: event.data ? event.data.text() : '' }
  }
  const title = payload.title || 'Precy+'
  const options = {
    body: payload.body || '',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-96x96.png',
    data: { url: payload.url || '/dashboard' },
    tag: payload.tag || 'precy-aviso',
    renotify: true,
    // Mantém a notificação na tela até a Jessica interagir (não some sozinha
    // em poucos segundos) e vibra no celular — pedido dela de "algo pra
    // chamar minha atenção na hora". O som é o som padrão do sistema: a
    // Web Notification API não permite trocar o som, mas toca sozinho
    // sempre que `silent` não é `true` (o caso aqui).
    requireInteraction: true,
    vibrate: [200, 100, 200],
    actions: [{ action: 'fechar', title: 'Fechar' }],
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // Botão "Fechar": só dispensa a notificação, sem abrir nada.
  if (event.action === 'fechar') return

  const targetUrl = event.notification.data?.url || '/dashboard'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(targetUrl).catch(() => {})
          return client.focus()
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl)
    })
  )
})
