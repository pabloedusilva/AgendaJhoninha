/**
 * Testes do fluxo unificado de notificações do painel:
 * - remover do modal oculta sem apagar do banco na hora (sem DELETE);
 * - listagem só enxerga as visíveis;
 * - push do administrador nasce da notificação interna, sem duplicar
 *   com os eventos de agendamento (que ficam só com o cliente).
 * Não dependem do banco: o executor SQL é injetado.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  listarNotificacoes,
  marcarTodasNotificacoesLidas,
  ocultarNotificacao,
  ocultarTodasNotificacoes,
} from '../src/modulos/notificacoes/notificacoes.servico.js'
import { notificacoesDoEvento } from '../src/modulos/notificacoes-push/eventos.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

/** Executor fake que registra as consultas e responde o combinado. */
function executorFake(resposta) {
  const consultas = []
  const executor = async (sql, parametros) => {
    consultas.push({ sql, parametros })
    return resposta
  }
  return { executor, consultas }
}

describe('remover notificações do modal sem apagar do banco na hora', () => {
  it('ocultar uma marca ocultada_em e nunca usa DELETE', async () => {
    const { executor, consultas } = executorFake({ rows: [{ id: 'abc' }], rowCount: 1 })
    const resultado = await ocultarNotificacao('abc', executor)
    assert.equal(resultado.ocultada, true)
    assert.match(consultas[0].sql, /UPDATE notificacoes/)
    assert.match(consultas[0].sql, /ocultada_em = COALESCE\(ocultada_em, now\(\)\)/)
    assert.match(consultas[0].sql, /lida_em = COALESCE\(lida_em, now\(\)\)/)
    assert.doesNotMatch(consultas[0].sql, /DELETE/i)
    assert.deepEqual(consultas[0].parametros, ['abc'])
  })

  it('ocultar id inexistente responde não encontrado', async () => {
    const { executor } = executorFake({ rows: [], rowCount: 0 })
    await assert.rejects(() => ocultarNotificacao('nada', executor), /não encontrad/i)
  })

  it('remover todas limpa o modal numa consulta só, sem DELETE', async () => {
    const { executor, consultas } = executorFake({ rows: [], rowCount: 7 })
    const removidas = await ocultarTodasNotificacoes(executor)
    assert.equal(removidas, 7)
    assert.equal(consultas.length, 1)
    assert.match(consultas[0].sql, /WHERE ocultada_em IS NULL/)
    assert.match(consultas[0].sql, /lida_em = COALESCE\(lida_em, now\(\)\)/)
    assert.doesNotMatch(consultas[0].sql, /DELETE/i)
  })

  it('listagem exclui as ocultadas', async () => {
    const { executor, consultas } = executorFake({ rows: [], rowCount: 0 })
    await listarNotificacoes(50, executor)
    assert.match(consultas[0].sql, /WHERE ocultada_em IS NULL/)
  })

  it('marcar todas como lidas só mexe nas visíveis', async () => {
    const { executor, consultas } = executorFake({ rows: [], rowCount: 3 })
    assert.equal(await marcarTodasNotificacoesLidas(executor), 3)
    assert.match(consultas[0].sql, /ocultada_em IS NULL/)
    assert.match(consultas[0].sql, /lida_em = COALESCE\(lida_em, now\(\)\)/)
  })

  it('migration 005 é idempotente e cria o índice das visíveis', () => {
    const sql = readFileSync(
      new URL('../src/database/migrations/005_notificacoes_ocultadas.sql', import.meta.url),
      'utf8',
    )
    assert.match(sql, /ADD COLUMN IF NOT EXISTS ocultada_em/)
    assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_notificacoes_visiveis_criado/)
    // Fora dos comentários, nenhum comando destrutivo.
    const comandos = sql.replace(/--.*$/gm, '')
    assert.doesNotMatch(comandos, /DELETE|DROP/i)
  })
})

describe('push unificado, sem duplicar', () => {
  const agendamento = {
    id: '11111111-1111-1111-1111-111111111111',
    data: '2026-12-15',
    hora: '10:00',
    servicoNome: 'Corte',
    barbeiroNome: 'Jhoninha',
    clienteNome: 'Cliente',
  }

  it('agendamento criado: evento só avisa o cliente; admin vem da notificação interna', () => {
    const notificacoes = notificacoesDoEvento('agendamento_criado', agendamento)
    assert.equal(notificacoes.length, 1)
    assert.equal(notificacoes[0].destino, 'cliente')
  })

  it('cancelamento pelo cliente: sem push de evento duplicado para o admin', () => {
    assert.deepEqual(notificacoesDoEvento('agendamento_cancelado_pelo_cliente', agendamento), [])
  })

  it('cancelamento pela barbearia e falta continuam avisando o cliente', () => {
    for (const evento of ['agendamento_cancelado_pela_barbearia', 'cliente_faltou', 'agendamento_reativado']) {
      const notificacoes = notificacoesDoEvento(evento, agendamento)
      assert.equal(notificacoes.length, 1, evento)
      assert.equal(notificacoes[0].destino, 'cliente', evento)
    }
  })
})
