/**
 * Tipos e rótulos da tela "Meus Agendamentos".
 * Os dados vêm da API (src/servicos/api.ts); aqui ficam só o filtro
 * da interface e a tradução dos status para os rótulos exibidos.
 */
import type { StatusAgendamento } from '@/servicos/api'

export interface FiltroAgendamentos {
  status: StatusAgendamento | 'all'
}

/** Rótulo exibido na interface para cada status vindo da API. */
export const ROTULOS_STATUS: Record<StatusAgendamento, string> = {
  confirmado: 'Agendado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
  faltou: 'Faltou',
}
