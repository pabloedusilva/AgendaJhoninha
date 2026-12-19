import {
  listarNotificacoes,
  marcarNotificacaoLida,
  marcarTodasNotificacoesLidas,
  ocultarNotificacao,
  ocultarTodasNotificacoes,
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

/** Remove uma do modal: sai da exibição, continua no banco. */
export async function removerNotificacao(id: string): Promise<void> {
  await ocultarNotificacao(id)
}

/** Remove todas do modal de uma vez, sem apagar do banco. */
export async function removerTodasNotificacoes(): Promise<void> {
  await ocultarTodasNotificacoes()
}
