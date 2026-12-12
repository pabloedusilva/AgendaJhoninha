/**
 * Testes de data/hora e timezone.
 * O Brasil não tem mais horário de verão, mas a conversão precisa
 * continuar exata em qualquer data, incluindo virada de dia/mês/ano.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  dataLocalDe,
  dataValida,
  diaDaSemanaLocal,
  horaLocalDe,
  localParaUtc,
  somarMinutosHora,
} from '../src/utilitarios/datas.js'

describe('conversão de fuso America/Sao_Paulo', () => {
  it('08:00 local corresponde a 11:00 UTC', () => {
    assert.equal(localParaUtc('2026-12-14', '08:00').toISOString(), '2026-12-14T11:00:00.000Z')
  })

  it('ida e volta preservam data e hora, inclusive na virada do dia', () => {
    for (const [data, hora] of [
      ['2026-12-14', '08:00'],
      ['2026-12-31', '19:15'],
      ['2027-01-01', '00:30'],
      ['2026-02-28', '23:45'],
    ]) {
      const instante = localParaUtc(data, hora)
      assert.equal(dataLocalDe(instante), data)
      assert.equal(horaLocalDe(instante), hora)
    }
  })

  it('dia da semana local: 2026-12-13 é domingo e 2026-12-14 é segunda', () => {
    assert.equal(diaDaSemanaLocal('2026-12-13'), 0)
    assert.equal(diaDaSemanaLocal('2026-12-14'), 1)
    assert.equal(diaDaSemanaLocal('2026-12-19'), 6)
  })

  it('somar minutos respeita a grade do serviço', () => {
    assert.equal(somarMinutosHora('08:00', 45), '08:45')
    assert.equal(somarMinutosHora('11:15', 45), '12:00')
    assert.equal(somarMinutosHora('19:15', 45), '20:00')
  })

  it('datas inexistentes são recusadas', () => {
    assert.equal(dataValida('2026-02-30'), false)
    assert.equal(dataValida('14/12/2026'), false)
    assert.equal(dataValida('2026-12-14'), true)
  })
})
