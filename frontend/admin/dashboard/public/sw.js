// Service Worker - Barber App
// v8: limpa o cache anterior (imagens otimizadas com variantes
// responsivas e URLs na versão anti-cache v3).
const CACHE_NAME = 'barber-app-v10'

const ESSENTIAL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  // Só o ícone leve entra no precache; os 512 são buscados pelo
  // sistema quando o PWA é instalado, sem pesar a primeira visita.
  '/favicon/icon-192.png?v=3'
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ESSENTIAL_ASSETS.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
      .catch((error) => console.error('[SW] Install failed:', error))
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.map((n) => (n !== CACHE_NAME ? caches.delete(n) : undefined))
      ))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith('http')) return

  const url = new URL(request.url)
  // Nunca cachear API, outra origem nem arquivo fora da lista:
  // Cache Storage sem limite guardando foto/fonte externa só
  // enche o aparelho e pode prender resposta velha.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  const caminhoCacheavel =
    request.mode === 'navigate' ||
    url.pathname === '/manifest.json' ||
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/favicon/')
  if (!caminhoCacheavel) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {})
          return response
        })
        .catch(() => caches.match(request).then((r) => r || caches.match('/index.html')))
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        fetch(request)
          .then((response) => {
            if (response.status === 200) {
              caches.open(CACHE_NAME).then((cache) => cache.put(request, response)).catch(() => {})
            }
          })
          .catch(() => {})
        return cached
      }
      return fetch(request).then((response) => {
        if (response.status === 200) {
          const copy = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {})
        }
        return response
      })
    })
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
  if (event.data?.type === 'CLEAR_CACHE') {
    caches.keys().then((names) => 
      Promise.all(names.map((name) => caches.delete(name)))
    )
  }
})

// ---------------------------------------------------------------------
// Notificações push (Web Push) do administrador
// ---------------------------------------------------------------------

const ICONE_PADRAO = '/favicon/icon-192.png?v=3'

self.addEventListener('push', (event) => {
  let dados = {}
  try {
    dados = event.data ? event.data.json() : {}
  } catch {
    dados = { body: event.data ? event.data.text() : '' }
  }

  const titulo = dados.title || 'Agenda Jhoninha'
  const opcoes = {
    body: dados.body || 'Você tem uma novidade na agenda.',
    icon: dados.icon || ICONE_PADRAO,
    badge: dados.badge || ICONE_PADRAO,
    tag: dados.tag || 'agenda-jhoninha',
    renotify: true,
    vibrate: [80, 40, 80],
    requireInteraction: dados.requireInteraction || false,
    data: {
      url: typeof dados.url === 'string' && dados.url.startsWith('/#/')
        ? dados.url
        : '/#/agendamentos',
      agendamentoId: dados.agendamentoId,
      evento: dados.evento,
      tipo: dados.tipo,
    },
  }

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(titulo, opcoes),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((abas) =>
          abas.forEach((aba) => aba.postMessage({ tipo: 'nova-notificacao' })),
        ),
    ]),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const destino = event.notification.data?.url || '/#/agendamentos'
  const urlDestino = new URL(destino, self.location.origin).href

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((abas) => {
        for (const aba of abas) {
          if (new URL(aba.url).origin === self.location.origin && 'focus' in aba) {
            aba.navigate(urlDestino).catch(() => {})
            return aba.focus()
          }
        }
        return self.clients.openWindow(urlDestino)
      }),
  )
})

self.addEventListener('pushsubscriptionchange', (event) => {
  // Inscrição rotacionou: reinscreve com a mesma chave e avisa as
  // páginas abertas; sem página aberta, sincroniza no próximo login.
  const chaveServidor = event.oldSubscription?.options?.applicationServerKey
  if (!chaveServidor) return
  event.waitUntil(
    self.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: chaveServidor })
      .then(() =>
        self.clients
          .matchAll({ type: 'window', includeUncontrolled: true })
          .then((abas) =>
            abas.forEach((aba) => aba.postMessage({ tipo: 'push-inscricao-mudou' })),
          ),
      )
      .catch(() => {}),
  )
})
