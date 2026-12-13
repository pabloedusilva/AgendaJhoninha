import {
  listarNotificacoes,
  marcarNotificacaoLida,
  marcarTodasNotificacoesLidas,
  type NotificacaoApi,
} from '@barber/lib/api'
import type { AppNotification } from '../types'

function paraNotificacaoUi(notificacao: NotificacaoApi): AppNotification {
  return {
    id: notificacao.id,
    kind: notificacao.tipo,
    title: notificacao.titulo,
    message: notificacao.mensagem,
    createdAt: new Date(notificacao.criadoEm).getTime(),
    readAt: notificacao.lida ? new Date(notificacao.criadoEm).getTime() : undefined,
    data: notificacao.agendamentoId ? { bookingId: notificacao.agendamentoId } : undefined,
  }
}

export async function buscarNotificacoes(): Promise<AppNotification[]> {
  const notificacoes = await listarNotificacoes()
  return notificacoes.map(paraNotificacaoUi)
}

export async function marcarComoLida(id: string): Promise<void> {
  await marcarNotificacaoLida(id)
}

export async function marcarTodasComoLidas(): Promise<void> {
  await marcarTodasNotificacoesLidas()
}
