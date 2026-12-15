/**
 * Regra do agendamento "em andamento" exibido no painel.
 *
 * Um agendamento confirmado fica em andamento somente durante o
 * tempo aproximado do atendimento: do horário de início até o fim
 * programado do serviço (início + duração). Exemplo: o atendimento
 * das 13:00 com serviço de 45 minutos fica em andamento até as
 * 13:45; depois disso o status sai, mesmo que o próximo atendimento
 * seja só as 15:30. O próximo entra em andamento apenas quando
 * chegar o horário dele, as 15:30.
 *
 * Casos de borda:
 * - Antes do início, o agendamento continua apenas agendado.
 * - Depois do fim programado, volta ao estado normal (agendado),
 *   sem status de em andamento e sem inventar status novo.
 * - Se o próximo agendamento válido do mesmo barbeiro começar
 *   antes do fim programado (sobreposição), o andamento encerra
 *   no início dele e quem passa a estar em andamento é o próximo.
 * - Próximo cancelado ou com falta é ignorado: não encerra nem
 *   estende o andamento de ninguém.
 * - Agendamentos de barbeiros diferentes não interferem entre si.
 * - Status manuais (concluído, cancelado, faltou) têm prioridade:
 *   nunca são exibidos como em andamento.
 * - Sem fim programado válido (ausente, inválido ou anterior ao
 *   início), não exibe em andamento: sem duração conhecida, o
 *   seguro é não manter o status além do atendimento.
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
 * Até quando o agendamento fica em andamento: o fim programado do
 * serviço, limitado ao início do próximo agendamento válido do
 * mesmo barbeiro quando ele começa antes desse fim.
 */
function emAndamentoAteEmMs(
  agendamento: AgendamentoParaStatus,
  agendamentos: AgendamentoParaStatus[],
): number {
  const inicio = inicioEmMs(agendamento)
  const fim = fimProgramadoEmMs(agendamento)

  // Sem duração válida não há janela de andamento conhecida.
  if (!Number.isFinite(inicio) || !Number.isFinite(fim) || fim <= inicio) {
    return NaN
  }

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

  if (proximoInicio !== undefined && proximoInicio < fim) return proximoInicio
  return fim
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
