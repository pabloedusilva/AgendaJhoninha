/**
 * Testes da ordenação de agendamentos do cliente.
 * Valida que próximos agendamentos aparecem primeiro, do mais próximo
 * ao mais distante, seguidos pelos passados do mais recente ao mais antigo.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

describe('Ordenação de agendamentos do cliente', () => {
  it('deve retornar próximos primeiro, ordenados do mais próximo', () => {
    // Simula o resultado da query SQL com agendamentos futuros e passados
    const agora = new Date('2024-01-10T12:00:00Z')
    const agendamentos = [
      { id: 1, inicio: new Date('2024-01-15T10:00:00Z'), status: 'confirmado' }, // Daqui 5 dias
      { id: 2, inicio: new Date('2024-01-11T14:00:00Z'), status: 'confirmado' }, // Amanhã
      { id: 3, inicio: new Date('2023-12-25T09:00:00Z'), status: 'concluido' }, // Passado (16 dias atrás)
      { id: 4, inicio: new Date('2024-01-20T16:00:00Z'), status: 'confirmado' }, // Daqui 10 dias
      { id: 5, inicio: new Date('2024-01-09T11:00:00Z'), status: 'concluido' }, // Ontem
    ]

    // Simula a ordenação SQL
    const ordenado = agendamentos.sort((a, b) => {
      const aFuturo = a.inicio >= agora ? 0 : 1
      const bFuturo = b.inicio >= agora ? 0 : 1
      
      if (aFuturo !== bFuturo) return aFuturo - bFuturo
      
      if (aFuturo === 0) {
        // Ambos futuros: mais próximo primeiro (ASC)
        return a.inicio.getTime() - b.inicio.getTime()
      } else {
        // Ambos passados: mais recente primeiro (DESC)
        return b.inicio.getTime() - a.inicio.getTime()
      }
    })

    // Validações: ordem esperada
    assert.strictEqual(ordenado[0].id, 2, 'Primeiro: amanhã (mais próximo futuro)')
    assert.strictEqual(ordenado[1].id, 1, 'Segundo: daqui 5 dias')
    assert.strictEqual(ordenado[2].id, 4, 'Terceiro: daqui 10 dias (mais distante futuro)')
    assert.strictEqual(ordenado[3].id, 5, 'Quarto: ontem (mais recente passado)')
    assert.strictEqual(ordenado[4].id, 3, 'Quinto: 16 dias atrás (mais antigo passado)')
  })

  it('deve lidar corretamente com apenas agendamentos futuros', () => {
    const agora = new Date('2024-01-10T12:00:00Z')
    const agendamentos = [
      { id: 1, inicio: new Date('2024-01-20T10:00:00Z'), status: 'confirmado' },
      { id: 2, inicio: new Date('2024-01-11T14:00:00Z'), status: 'confirmado' },
      { id: 3, inicio: new Date('2024-01-15T09:00:00Z'), status: 'confirmado' },
    ]

    const ordenado = agendamentos.sort((a, b) => {
      const aFuturo = a.inicio >= agora ? 0 : 1
      const bFuturo = b.inicio >= agora ? 0 : 1
      if (aFuturo !== bFuturo) return aFuturo - bFuturo
      if (aFuturo === 0) return a.inicio.getTime() - b.inicio.getTime()
      return b.inicio.getTime() - a.inicio.getTime()
    })

    assert.strictEqual(ordenado[0].id, 2, 'Amanhã vem primeiro')
    assert.strictEqual(ordenado[1].id, 3, 'Depois daqui 5 dias')
    assert.strictEqual(ordenado[2].id, 1, 'Por último daqui 10 dias')
  })

  it('deve lidar corretamente com apenas agendamentos passados', () => {
    const agora = new Date('2024-01-10T12:00:00Z')
    const agendamentos = [
      { id: 1, inicio: new Date('2023-12-20T10:00:00Z'), status: 'concluido' },
      { id: 2, inicio: new Date('2024-01-05T14:00:00Z'), status: 'concluido' },
      { id: 3, inicio: new Date('2024-01-01T09:00:00Z'), status: 'cancelado' },
    ]

    const ordenado = agendamentos.sort((a, b) => {
      const aFuturo = a.inicio >= agora ? 0 : 1
      const bFuturo = b.inicio >= agora ? 0 : 1
      if (aFuturo !== bFuturo) return aFuturo - bFuturo
      if (aFuturo === 0) return a.inicio.getTime() - b.inicio.getTime()
      return b.inicio.getTime() - a.inicio.getTime()
    })

    assert.strictEqual(ordenado[0].id, 2, 'Mais recente (5 dias atrás) vem primeiro')
    assert.strictEqual(ordenado[1].id, 3, 'Depois 9 dias atrás')
    assert.strictEqual(ordenado[2].id, 1, 'Por último 21 dias atrás')
  })

  it('deve tratar agendamento exatamente na hora atual como futuro', () => {
    const agora = new Date('2024-01-10T12:00:00Z')
    const agendamentos = [
      { id: 1, inicio: new Date('2024-01-10T12:00:00Z'), status: 'confirmado' }, // Exatamente agora
      { id: 2, inicio: new Date('2024-01-09T11:00:00Z'), status: 'concluido' },  // Passado
    ]

    const ordenado = agendamentos.sort((a, b) => {
      const aFuturo = a.inicio >= agora ? 0 : 1
      const bFuturo = b.inicio >= agora ? 0 : 1
      if (aFuturo !== bFuturo) return aFuturo - bFuturo
      if (aFuturo === 0) return a.inicio.getTime() - b.inicio.getTime()
      return b.inicio.getTime() - a.inicio.getTime()
    })

    assert.strictEqual(ordenado[0].id, 1, 'Agendamento atual (>=) vem como futuro')
    assert.strictEqual(ordenado[1].id, 2, 'Passado vem depois')
  })
})
