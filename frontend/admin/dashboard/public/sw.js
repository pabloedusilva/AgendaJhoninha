// Service worker da dashboard.
// HTML sempre tenta a rede primeiro; bundles com hash ficam
// cache-first; imagens de nome fixo revalidam em segundo plano.
// API, outra origem e escrita nunca entram no cache.
const CACHE_ESTRUTURA = 'agenda-dashboard-estrutura-v3'
const CACHE_ARQUIVOS = 'agenda-dashboard-arquivos-v3'
const ARQUIVOS_ESSENCIAIS = ['/', '/index.html', '/manifest.json', '/favicon/icon-192.png?v=3', '/assets/images/logos/logo-320w.webp?v=3']
const LIMITE_ARQUIVOS = 180

async function limitarCache(nome, limite) {
  const cache = await caches.open(nome)
  const chaves = await cache.keys()
  await Promise.all(chaves.slice(0, Math.max(0, chaves.length - limite)).map((chave) => cache.delete(chave)))
}

function arquivoComHash(caminho) {
  return /^\/assets\/(?:chunks\/[^/]+|index)-[A-Za-z0-9_-]+\.(?:js|css)$/.test(caminho)
}

async function guardarResposta(nome, requisicao, resposta) {
  if (resposta.status !== 200) return
  const cache = await caches.open(nome)
  await cache.put(requisicao, resposta.clone())
  await limitarCache(nome, LIMITE_ARQUIVOS)
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_ESTRUTURA)
      .then((cache) => cache.addAll(ARQUIVOS_ESSENCIAIS.map((url) => new Request(url, { cache: 'reload' }))))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes
        .filter((nome) => (nome.startsWith('barber-app-') || nome.startsWith('agenda-dashboard-estrutura-')) && nome !== CACHE_ESTRUTURA)
        .map((nome) => caches.delete(nome))))
      .then(() => limitarCache(CACHE_ARQUIVOS, LIMITE_ARQUIVOS))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((resposta) => {
          event.waitUntil(guardarResposta(CACHE_ESTRUTURA, '/index.html', resposta).catch(() => {}))
          return resposta
        })
        .catch(async () => (await caches.match('/index.html')) || Response.error()),
    )
    return
  }

  if (arquivoComHash(url.pathname)) {
    event.respondWith(
      caches.match(request).then(async (guardado) => {
        if (guardado) return guardado
        const resposta = await fetch(request)
        event.waitUntil(guardarResposta(CACHE_ARQUIVOS, request, resposta).catch(() => {}))
        return resposta
      }),
    )
    return
  }

  const revalidavel =
    url.pathname === '/manifest.json' ||
    url.pathname.startsWith('/assets/images/') ||
    url.pathname.startsWith('/favicon/')
  if (!revalidavel) return

  event.respondWith(
    caches.match(request).then((guardado) => {
      const rede = fetch(request)
        .then((resposta) => {
          event.waitUntil(guardarResposta(CACHE_ARQUIVOS, request, resposta).catch(() => {}))
          return resposta
        })
        .catch(() => guardado || Response.error())
      return guardado || rede
    }),
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
  if (event.data?.type === 'CLEAR_CACHE') {
    event.waitUntil(caches.keys().then((nomes) => Promise.all(nomes.map((nome) => caches.delete(nome)))))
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
