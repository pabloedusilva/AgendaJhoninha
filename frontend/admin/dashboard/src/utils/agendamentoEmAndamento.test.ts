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
): AgendamentoParaStatus {
  const [hora, minuto] = parcial.time.split(':').map(Number)
  const fim = new Date(Date.UTC(2026, 11, 14, hora + 3, minuto + 30))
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

describe('agendamento em andamento até o próximo', () => {
  const meioDia = agendamento({ id: 'a', time: '12:00' })
  const treze = agendamento({ id: 'b', time: '13:00' })
  const agenda = [meioDia, treze]

  it('antes do início continua apenas agendado', () => {
    assert.equal(estaEmAndamento(meioDia, agenda, as('11:59')), false)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('11:59')), null)
  })

  it('no horário de início entra em andamento', () => {
    assert.equal(estaEmAndamento(meioDia, agenda, as('12:00')), true)
  })

  it('continua em andamento após o fim do serviço, até o próximo começar', () => {
    // Serviço de 30 min termina 12:30, mas o próximo só é as 13:00.
    assert.equal(estaEmAndamento(meioDia, agenda, as('12:45')), true)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('12:45'))?.id, 'a')
  })

  it('exatamente no horário do próximo, quem está em andamento é o próximo', () => {
    assert.equal(estaEmAndamento(meioDia, agenda, as('13:00')), false)
    assert.equal(estaEmAndamento(treze, agenda, as('13:00')), true)
    assert.equal(selecionarAgendamentoEmAndamento(agenda, as('13:00'))?.id, 'b')
  })

  it('sem próximo agendamento, fica em andamento até o fim programado', () => {
    const unico = [meioDia]
    assert.equal(estaEmAndamento(meioDia, unico, as('12:29')), true)
    assert.equal(estaEmAndamento(meioDia, unico, as('12:30')), false)
  })

  it('próximo cancelado ou com falta é ignorado', () => {
    const cancelado = agendamento({ id: 'c', time: '13:00', status: 'cancelled' })
    const faltou = agendamento({ id: 'd', time: '14:00', status: 'no_show' })
    const quinze = agendamento({ id: 'e', time: '15:00' })
    const comIgnorados = [meioDia, cancelado, faltou, quinze]
    assert.equal(estaEmAndamento(meioDia, comIgnorados, as('14:30')), true)
    assert.equal(estaEmAndamento(meioDia, comIgnorados, as('15:00')), false)
  })

  it('agendamento de outro barbeiro não encerra o andamento', () => {
    const outroBarbeiro = agendamento({
      id: 'f',
      time: '12:30',
      professionalId: 'barbeiro-2',
    })
    const doisBarbeiros = [meioDia, outroBarbeiro, treze]
    assert.equal(estaEmAndamento(meioDia, doisBarbeiros, as('12:45')), true)
    assert.equal(estaEmAndamento(outroBarbeiro, doisBarbeiros, as('12:45')), true)
  })

  it('status manual tem prioridade e nunca vira em andamento', () => {
    for (const status of ['completed', 'cancelled', 'no_show'] as const) {
      const manual = agendamento({ id: `manual-${status}`, time: '12:00', status })
      assert.equal(estaEmAndamento(manual, [manual, treze], as('12:15')), false)
    }
  })

  it('próximo já concluído encerra o andamento no horário dele', () => {
    const concluido = agendamento({ id: 'g', time: '13:00', status: 'completed' })
    assert.equal(estaEmAndamento(meioDia, [meioDia, concluido], as('12:45')), true)
    assert.equal(estaEmAndamento(meioDia, [meioDia, concluido], as('13:00')), false)
  })
})
