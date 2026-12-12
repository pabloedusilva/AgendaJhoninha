/**
 * Notificação no formato usado pelas telas do painel.
 * Vem da API (GET /api/admin/notificacoes); a conversão fica em
 * services/notifications.api.ts.
 */
export interface AppNotification {
  id: string
  /** Tipo vindo da API (ex.: novo agendamento, cancelamento). */
  kind: string
  title: string
  message: string
  createdAt: number
  readAt?: number
  data?: {
    bookingId?: string
  }
}
