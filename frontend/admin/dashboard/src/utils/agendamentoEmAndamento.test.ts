import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  estaEmAndamento,
  selecionarAgendamentoEmAndamento,
  type AgendamentoParaStatus,
} from './agendamentoEmAndamento.ts'

// Horários em America/Sao_Paulo (UTC-3), como a API devolve em ISO.
function agendamento(
  parcial: Partial<AgendamentoParaStatus> & Pick<AgendamentoParaStatus, 'id' | 'time'>,
  duracaoMinutos = 30,
): AgendamentoParaStatus {
  const [hora, minuto] = parcial.time.split(':').map(Number)
  const fim = new Date(Date.UTC(2026, 11, 14, hora + 3, minuto + duracaoMinutos))
  return {
    professionalId: 'barbeiro-1',
    date: '2026-12-14',
    startsAt: `2026-12-14T${parcial.time}:00-03:00`,
    endsAt: fim.toISOString(),
    status: 'scheduled',
    ...parcial,
  }
}

function as(hora: string): Date {
  return new Date(`2026-12-14T${hora}:00-03:00`)
}

describe('agendamento em andamento somente durante a duração do serviço', () => {
  // Exemplo do Pablo: atendimento as 13:00, serviço de 45 minutos
  // (termina 13:45) e próximo atendimento só as 15:30.
  const treze = agendamento({ id: 'a', time: '13:00' }, 45)
  const quinzeTrinta = agendamento({ id: 'b', time: '15:30' }, 45)
  const agenda = [treze, quinzeTrinta]

  it('antes do início continua apenas agendado', () => {
    assert.equal(estaEmAndamento(treze, agenda, as('12:59')), false)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('12:59')), null)
  })

  it('no horário de início entra em andamento', () => {
    assert.equal(estaEmAndamento(treze, agenda, as('13:00')), true)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('13:00'))?.id, 'a')
  })

  it('continua em andamento durante a duração do serviço', () => {
    assert.equal(estaEmAndamento(treze, agenda, as('13:44')), true)
  })

  it('ao acabar a duração, sai de em andamento mesmo com próximo distante', () => {
    assert.equal(estaEmAndamento(treze, agenda, as('13:45')), false)
    assert.equal(estaEmAndamento(treze, agenda, as('14:30')), false)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('13:45')), null)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('15:29')), null)
  })

  it('o próximo só entra em andamento no horário dele', () => {
    assert.equal(estaEmAndamento(quinzeTrinta, agenda, as('15:29')), false)
    assert.equal(estaEmAndamento(quinzeTrinta, agenda, as('15:30')), true)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('15:30'))?.id, 'b')
    // E também sai ao fim da duração dele (15:30 + 45 min = 16:15).
    assert.equal(estaEmAndamento(quinzeTrinta, agenda, as('16:15')), false)
  })

  it('sem próximo agendamento, fica em andamento até o fim programado', () => {
    const unico = [treze]
    assert.equal(estaEmAndamento(treze, unico, as('13:44')), true)
    assert.equal(estaEmAndamento(treze, unico, as('13:45')), false)
  })

  it('próximo começando antes do fim encerra o andamento e assume', () => {
    const longo = agendamento({ id: 'c', time: '13:00' }, 90)
    const seguinte = agendamento({ id: 'd', time: '14:00' }, 30)
    const comSobreposicao = [longo, seguinte]
    assert.equal(estaEmAndamento(longo, comSobreposicao, as('13:59')), true)
    assert.equal(estaEmAndamento(longo, comSobreposicao, as('14:00')), false)
    assert.equal(estaEmAndamento(seguinte, comSobreposicao, as('14:00')), true)
    assert.equal(
      selecionarAgendamentoEmAndamento(comSobreposicao, as('14:00'))?.id,
      'd',
    )
  })

  it('próximo cancelado ou com falta não encerra nem estende o andamento', () => {
    const cancelado = agendamento({ id: 'e', time: '13:20', status: 'cancelled' })
    const faltou = agendamento({ id: 'f', time: '14:00', status: 'no_show' })
    const comIgnorados = [treze, cancelado, faltou, quinzeTrinta]
    assert.equal(estaEmAndamento(treze, comIgnorados, as('13:30')), true)
    assert.equal(estaEmAndamento(treze, comIgnorados, as('13:45')), false)
    assert.equal(estaEmAndamento(treze, comIgnorados, as('14:30')), false)
  })

  it('agendamento de outro barbeiro não interfere no andamento', () => {
    const outroBarbeiro = agendamento(
      { id: 'g', time: '13:15', professionalId: 'barbeiro-2' },
      45,
    )
    const doisBarbeiros = [treze, outroBarbeiro, quinzeTrinta]
    assert.equal(estaEmAndamento(treze, doisBarbeiros, as('13:30')), true)
    assert.equal(estaEmAndamento(outroBarbeiro, doisBarbeiros, as('13:30')), true)
    assert.equal(estaEmAndamento(treze, doisBarbeiros, as('13:45')), false)
    assert.equal(estaEmAndamento(outroBarbeiro, doisBarbeiros, as('13:45')), true)
  })

  it('status manual tem prioridade e nunca vira em andamento', () => {
    for (const status of ['completed', 'cancelled', 'no_show'] as const) {
      const manual = agendamento({ id: `manual-${status}`, time: '13:00', status }, 45)
      assert.equal(estaEmAndamento(manual, [manual, quinzeTrinta], as('13:15')), false)
    }
  })

  it('sem fim programado válido, não exibe em andamento', () => {
    const semFim = agendamento({ id: 'h', time: '13:00', endsAt: undefined }, 45)
    const fimInvalido = agendamento({ id: 'i', time: '13:00', endsAt: 'invalido' }, 45)
    const fimAntesDoInicio = agendamento(
      { id: 'j', time: '13:00', endsAt: '2026-12-14T12:00:00-03:00' },
      45,
    )
    for (const invalido of [semFim, fimInvalido, fimAntesDoInicio]) {
      assert.equal(estaEmAndamento(invalido, [invalido, quinzeTrinta], as('13:15')), false)
    }
  })
})
