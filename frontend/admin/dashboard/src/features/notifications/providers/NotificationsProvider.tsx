import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { AppNotification } from '../types'
import {
  buscarNotificacoes,
  marcarComoLida,
  marcarTodasComoLidas,
  removerNotificacao,
  removerTodasNotificacoes,
} from '../services/notifications.api'
import { mensagemDeErro } from '@barber/lib/api'
import { useAuth } from '@barber/app/providers/AuthProvider'

type NotificationsContextValue = {
  notifications: AppNotification[]
  /** Quantidade de notificações não lidas (badge do sino). */
  count: number
  isLoading: boolean
  error: string | null
  refresh: () => Promise<void>
  markRead: (id: string) => Promise<void>
  markAllRead: () => Promise<void>
  /** Remove uma do modal (arrastar para o lado), sem apagar do banco. */
  remove: (id: string) => Promise<void>
  /** Remove todas do modal de uma vez, sem apagar do banco. */
  removeAll: () => Promise<void>
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null)

const INTERVALO_ATUALIZACAO_MS = 60_000

/**
 * Notificações reais da API. Busca ao entrar no painel, atualiza a cada
 * minuto e quando o painel de notificações é aberto (refresh).
 * Nada é gravado em localStorage.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { administrador } = useAuth()
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const buscando = useRef(false)
  const ultimaBusca = useRef(0)

  const refresh = useCallback(async () => {
    if (buscando.current) return
    buscando.current = true
    ultimaBusca.current = Date.now()
    setIsLoading(true)
    try {
      setNotifications(await buscarNotificacoes())
      setError(null)
    } catch (erro) {
      setError(mensagemDeErro(erro, 'Não foi possível carregar as notificações.'))
    } finally {
      buscando.current = false
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!administrador) {
      setNotifications([])
      setError(null)
      return
    }
    refresh()
    
    const intervalo = setInterval(() => {
      if (!document.hidden) refresh()
    }, INTERVALO_ATUALIZACAO_MS)
    
    const aoVoltar = () => {
      if (!document.hidden && Date.now() - ultimaBusca.current >= INTERVALO_ATUALIZACAO_MS) {
        refresh()
      }
    }
    document.addEventListener('visibilitychange', aoVoltar)
    
    const aoReceberPush = (event: MessageEvent) => {
      if (event.data?.tipo === 'nova-notificacao') {
        refresh()
      }
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', aoReceberPush)
    }
    
    return () => {
      clearInterval(intervalo)
      document.removeEventListener('visibilitychange', aoVoltar)
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', aoReceberPush)
      }
    }
  }, [administrador, refresh])

  const markRead = useCallback(async (id: string) => {
    // Atualização otimista; se a API falhar, recarrega a lista real.
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? Date.now() } : n)),
    )
    try {
      await marcarComoLida(id)
    } catch {
      refresh()
    }
  }, [refresh])

  const markAllRead = useCallback(async () => {
    const naoLidas = notifications.filter((n) => !n.readAt)
    if (naoLidas.length === 0) return
    const agora = Date.now()
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? agora })))
    try {
      // Uma única chamada marca todas no servidor.
      await marcarTodasComoLidas()
    } catch {
      refresh()
    }
  }, [notifications, refresh])

  const remove = useCallback(
    async (id: string) => {
      // Some do modal na hora (badge junto); se a API falhar, volta.
      setNotifications((prev) => prev.filter((n) => n.id !== id))
      try {
        await removerNotificacao(id)
      } catch {
        refresh()
      }
    },
    [refresh],
  )

  const removeAll = useCallback(async () => {
    if (notifications.length === 0) return
    setNotifications([])
    try {
      // Uma única chamada limpa o modal no servidor.
      await removerTodasNotificacoes()
    } catch {
      refresh()
    }
  }, [notifications, refresh])

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications,
      count: notifications.filter((n) => !n.readAt).length,
      isLoading,
      error,
      refresh,
      markRead,
      markAllRead,
      remove,
      removeAll,
    }),
    [notifications, isLoading, error, refresh, markRead, markAllRead, remove, removeAll],
  )

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
}

export function useNotificationsContext(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext)
  if (!ctx) {
    throw new Error('useNotifications must be used within NotificationsProvider')
  }
  return ctx
}
