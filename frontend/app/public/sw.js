/**
 * Service worker do app do cliente.
 *
 * Responsabilidades:
 * - receber notificações push (Web Push) e exibir com a logo do app;
 * - ao tocar na notificação, focar a aba já aberta ou abrir o destino;
 * - se a inscrição push rotacionar, reinscrever e avisar a página
 *   para sincronizar a nova inscrição com o backend.
 *
 * Sem cache de páginas/API aqui: o app do cliente sempre busca dados
 * atuais da API, então nada de resposta velha ou autenticada em cache.
 */

const ICONE_PADRAO = '/assets/images/logos/logo.png'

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

  const titulo = dados.titulo || 'Jhoninha do Corte'
  const opcoes = {
    body: dados.corpo || 'Você tem uma novidade no seu agendamento.',
    icon: dados.icone || ICONE_PADRAO,
    badge: dados.badge || ICONE_PADRAO,
    tag: dados.tag || 'agenda-jhoninha',
    renotify: true,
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
