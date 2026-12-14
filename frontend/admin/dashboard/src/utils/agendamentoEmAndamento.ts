/**
 * Regra do agendamento "em andamento" exibido no painel.
 *
 * Um agendamento confirmado entra em andamento no seu horário de
 * início e continua assim até o horário de início do próximo
 * agendamento válido do mesmo barbeiro — mesmo que a duração do
 * serviço termine antes. Exemplo: o corte das 12:00 fica em
 * andamento até as 13:00 quando o próximo atendimento é as 13:00;
 * as 13:00 em ponto, quem passa a estar em andamento é o próximo.
 *
 * Casos de borda:
 * - Antes do início, o agendamento continua apenas agendado.
 * - Sem próximo agendamento válido, fica em andamento até o fim
 *   programado do serviço.
 * - Próximo cancelado ou com falta é ignorado: vale o próximo
 *   agendamento válido depois dele (confirmado ou já concluído).
 * - Agendamentos de barbeiros diferentes não interferem entre si.
 * - Status manuais (concluído, cancelado, faltou) têm prioridade:
 *   nunca são exibidos como em andamento.
 *
 * Os instantes vêm em ISO (inicio/fim da API), então a comparação
 * é feita em milissegundos e não depende do fuso do navegador.
 */

export interface AgendamentoParaStatus {
  id: string
  professionalId: string
  date: string // AAAA-MM-DD
  time: string // HH:MM
  startsAt?: string // ISO, início do atendimento
  endsAt?: string // ISO, fim programado do serviço
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show'
}

/** Instante de início em ms; sem o ISO da API, usa data + hora locais. */
function inicioEmMs(agendamento: AgendamentoParaStatus): number {
  const doIso = agendamento.startsAt ? Date.parse(agendamento.startsAt) : NaN
  if (Number.isFinite(doIso)) return doIso
  return new Date(`${agendamento.date}T${agendamento.time}`).getTime()
}

/** Fim programado do serviço em ms (NaN quando a API não informou). */
function fimProgramadoEmMs(agendamento: AgendamentoParaStatus): number {
  return agendamento.endsAt ? Date.parse(agendamento.endsAt) : NaN
}

/**
 * Até quando o agendamento fica em andamento: o início do próximo
 * agendamento válido do mesmo barbeiro ou, sem próximo, o fim
 * programado do serviço.
 */
function emAndamentoAteEmMs(
  agendamento: AgendamentoParaStatus,
  agendamentos: AgendamentoParaStatus[],
): number {
  const inicio = inicioEmMs(agendamento)
  const proximoInicio = agendamentos
    .filter(
      (outro) =>
        outro.id !== agendamento.id &&
        outro.professionalId === agendamento.professionalId &&
        outro.status !== 'cancelled' &&
        outro.status !== 'no_show',
    )
    .map(inicioEmMs)
    .filter((outroInicio) => Number.isFinite(outroInicio) && outroInicio > inicio)
    .sort((a, b) => a - b)[0]

  if (proximoInicio !== undefined) return proximoInicio
  return fimProgramadoEmMs(agendamento)
}

/** Verdadeiro quando o agendamento está em andamento no instante dado. */
export function estaEmAndamento(
  agendamento: AgendamentoParaStatus,
  agendamentos: AgendamentoParaStatus[],
  agora: Date = new Date(),
): boolean {
  // Status manual tem prioridade sobre a regra automática.
  if (agendamento.status !== 'scheduled') return false

  const inicio = inicioEmMs(agendamento)
  const ate = emAndamentoAteEmMs(agendamento, agendamentos)
  const agoraMs = agora.getTime()

  if (!Number.isFinite(inicio) || !Number.isFinite(ate)) return false
  return agoraMs >= inicio && agoraMs < ate
}

/**
 * Agendamento em andamento para o destaque único do painel.
 * Com barbeiros diferentes em atendimento ao mesmo tempo, destaca
 * o que termina primeiro (o próximo a sair de andamento).
 */
export function selecionarAgendamentoEmAndamento<T extends AgendamentoParaStatus>(
  agendamentos: T[],
  agora: Date = new Date(),
): T | null {
  const emAndamento = agendamentos
    .filter((agendamento) => estaEmAndamento(agendamento, agendamentos, agora))
    .sort((a, b) => {
      const diferenca =
        emAndamentoAteEmMs(a, agendamentos) - emAndamentoAteEmMs(b, agendamentos)
      if (diferenca !== 0) return diferenca
      return inicioEmMs(a) - inicioEmMs(b)
    })

  return emAndamento[0] ?? null
}
