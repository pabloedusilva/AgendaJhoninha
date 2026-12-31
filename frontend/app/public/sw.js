/**
 * Service worker do app do cliente.
 *
 * Cache somente da estrutura pública do aplicativo:
 * - navegação e HTML sempre tentam a rede primeiro, para enxergar
 *   uma versão nova sem prender o cliente no deploy anterior;
 * - JavaScript/CSS com hash são imutáveis e ficam cache-first;
 * - imagens de nome fixo usam cópia imediata com revalidação;
 * - API, outra origem e métodos de escrita nunca entram no cache.
 *
 * Também recebe notificações push, abre o destino interno ao tocar
 * e reinscreve o aparelho se a inscrição rotacionar.
 */

const CACHE_ESTRUTURA = 'agenda-cliente-estrutura-v3'
const CACHE_ARQUIVOS = 'agenda-cliente-arquivos-v3'
const ARQUIVOS_ESSENCIAIS = ['/', '/index.html', '/manifest.json', '/favicon/icon-192.png?v=3', '/assets/images/logos/logo-320w.webp?v=3']
const LIMITE_ARQUIVOS = 160

async function limitarCache(nome, limite) {
  const cache = await caches.open(nome)
  const chaves = await cache.keys()
  // Remove os mais antigos sem apagar a estrutura atual inteira:
  // uma aba aberta pode ainda precisar de um chunk preguiçoso.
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
        .filter((nome) => nome.startsWith('agenda-cliente-estrutura-') && nome !== CACHE_ESTRUTURA)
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
})

const ICONE_PADRAO = '/favicon/icon-192.png?v=3'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let dados = {}
  try {
    dados = event.data ? event.data.json() : {}
  } catch {
    dados = { corpo: event.data ? event.data.text() : '' }
  }

  // A API envia title/body/icon; titulo/corpo/icone ficam aceitos
  // para payloads antigos não caírem no texto genérico.
  const titulo = dados.title || dados.titulo || 'Jhoninha do Corte'
  const opcoes = {
    body: dados.body || dados.corpo || 'Você tem uma novidade no seu agendamento.',
    icon: dados.icon || dados.icone || ICONE_PADRAO,
    badge: dados.badge || ICONE_PADRAO,
    tag: dados.tag || 'agenda-jhoninha',
    renotify: true,
    requireInteraction: dados.requireInteraction === true,
    vibrate: [80, 40, 80],
    data: {
      // Só destinos internos são aceitos (sem open redirect).
      url: typeof dados.url === 'string' && dados.url.startsWith('/#/')
        ? dados.url
        : '/#/agendamentos',
      agendamentoId: dados.agendamentoId,
      evento: dados.evento,
    },
  }

  event.waitUntil(self.registration.showNotification(titulo, opcoes))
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
  // A inscrição antiga expirou/rotacionou: reinscreve com a mesma
  // chave do servidor e avisa as páginas abertas para sincronizarem.
  // Se nenhuma estiver aberta, a sincronização acontece na próxima
  // abertura do app (o hook confere a inscrição atual).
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
