/**
 * Autor do cancelamento exibido ao cliente e no painel:
 * - profissional e cliente vêm do registro gravado pelo servidor;
 * - cancelamento antigo, sem autor, continua sem autor (a tela
 *   não inventa quem cancelou);
 * - agendamento não cancelado nunca expõe autor, mesmo se uma
 *   linha inconsistente trouxer os campos preenchidos;
 * - a migration 008 é idempotente e não destrói dado nenhum.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { formatarAgendamento } from '../src/modulos/agendamentos/agendamentos.servico.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

function linha(parcial = {}) {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    barbeiro_id: '22222222-2222-2222-2222-222222222222',
    barbeiro_nome: 'Jhoninha',
    servico_id: '33333333-3333-3333-3333-333333333333',
    servico_nome: 'Corte',
    cliente_nome: 'Maria Silva',
    cliente_telefone: '31999990000',
    inicio: '2026-12-20T13:00:00.000Z',
    fim: '2026-12-20T13:45:00.000Z',
    preco_centavos: 5000,
    status: 'confirmado',
    observacoes: null,
    criado_em: '2026-12-17T12:00:00.000Z',
    cancelado_por: null,
    cancelado_por_nome: null,
    cancelado_em: null,
    ...parcial,
  }
}

describe('autor do cancelamento na resposta da API', () => {
  it('cancelado pelo profissional expõe o autor sem nome de cliente', () => {
    const agendamento = formatarAgendamento(linha({
      status: 'cancelado',
      cancelado_por: 'profissional',
      cancelado_em: '2026-12-17T15:00:00.000Z',
    }))
    assert.equal(agendamento.canceladoPor, 'profissional')
    assert.equal(agendamento.canceladoPorNome, null)
    assert.equal(agendamento.canceladoEm, '2026-12-17T15:00:00.000Z')
  })

  it('cancelado pelo cliente expõe o nome gravado no ato', () => {
    const agendamento = formatarAgendamento(linha({
      status: 'cancelado',
      cancelado_por: 'cliente',
      cancelado_por_nome: 'Maria Silva',
      cancelado_em: '2026-12-17T15:00:00.000Z',
    }))
    assert.equal(agendamento.canceladoPor, 'cliente')
    assert.equal(agendamento.canceladoPorNome, 'Maria Silva')
  })

  it('cancelamento antigo sem autor continua sem autor', () => {
    const agendamento = formatarAgendamento(linha({ status: 'cancelado' }))
    assert.equal(agendamento.canceladoPor, null)
    assert.equal(agendamento.canceladoPorNome, null)
    assert.equal(agendamento.canceladoEm, null)
  })

  it('agendamento não cancelado nunca expõe autor', () => {
    const agendamento = formatarAgendamento(linha({
      status: 'confirmado',
      cancelado_por: 'cliente',
      cancelado_por_nome: 'Maria Silva',
      cancelado_em: '2026-12-17T15:00:00.000Z',
    }))
    assert.equal(agendamento.canceladoPor, null)
    assert.equal(agendamento.canceladoPorNome, null)
    assert.equal(agendamento.canceladoEm, null)
  })

  it('migration 008 é idempotente e sem comando destrutivo', () => {
    const sql = readFileSync(
      new URL('../src/database/migrations/008_autor_cancelamento.sql', import.meta.url),
      'utf8',
    )
    assert.match(sql, /ADD COLUMN IF NOT EXISTS cancelado_por TEXT/)
    assert.match(sql, /ADD COLUMN IF NOT EXISTS cancelado_por_nome TEXT/)
    assert.match(sql, /ADD COLUMN IF NOT EXISTS cancelado_em TIMESTAMPTZ/)
    assert.match(sql, /cancelado_por IN \('profissional', 'cliente'\)/)
    const comandos = sql.replace(/--.*$/gm, '')
    assert.doesNotMatch(comandos, /DELETE|DROP TABLE|TRUNCATE/i)
  })
})
