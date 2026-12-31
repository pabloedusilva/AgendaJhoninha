/**
 * Testes da conclusão automática de agendamentos vencidos.
 * Não dependem do banco: o executor SQL é injetado e as regras de
 * transição são conferidas no SQL atômico gerado pelo serviço.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pool } from '../src/database/conexao.js'
import { concluirAgendamentosVencidos } from '../src/modulos/agendamentos/conclusao-automatica.servico.js'
import { segredoCronValido } from '../src/rotas/internas.js'

after(async () => {
  await pool.end()
})

// 13:30 em São Paulo: fim do exemplo 13:00 + 30 minutos.
const AGORA = new Date('2026-12-31T16:30:00.000Z')

describe('conclusão automática de vencidos', () => {
  it('conclui só confirmado vencido, sem sobrescrever marcação manual', async () => {
    const consultas = []
    let invalidacoes = 0
    const resumo = await concluirAgendamentosVencidos({
      agora: AGORA,
      executor: async (sql, parametros) => {
        consultas.push({ sql, parametros })
        return { rows: [{ concluidos: 1, lembretes_cancelados: 0 }], rowCount: 1 }
      },
      invalidarCache: () => { invalidacoes += 1 },
    })

    assert.deepEqual(resumo, {
      concluidos: 1,
      lembretesCancelados: 0,
      lotes: 1,
      temMais: false,
    })
    assert.equal(invalidacoes, 1)
    assert.deepEqual(consultas[0].parametros, [AGORA.toISOString(), 100])
    // Futuro/em andamento não entra: o fim precisa ter passado.
    assert.match(consultas[0].sql, /status = 'confirmado'\s+AND fim <= \$1::timestamptz/)
    // Manual simultâneo vence: seleção travada sem espera e UPDATE
    // conferindo status/fim de novo antes de gravar.
    assert.match(consultas[0].sql, /FOR UPDATE SKIP LOCKED/)
    assert.match(consultas[0].sql, /AND a\.status = 'confirmado'\s+AND a\.fim <= \$1::timestamptz/)
    assert.doesNotMatch(consultas[0].sql, /status IN \('confirmado', 'concluido', 'cancelado', 'faltou'\)/)
    assert.match(consultas[0].sql, /concluido_automaticamente_em = \$1::timestamptz/)
  })

  it('cancela lembretes pendentes na mesma instrução', async () => {
    let sqlExecutado = ''
    const resumo = await concluirAgendamentosVencidos({
      agora: AGORA,
      executor: async (sql) => {
        sqlExecutado = sql
        return { rows: [{ concluidos: 2, lembretes_cancelados: 3 }], rowCount: 1 }
      },
      invalidarCache: () => {},
    })

    assert.equal(resumo.concluidos, 2)
    assert.equal(resumo.lembretesCancelados, 3)
    assert.match(sqlExecutado, /UPDATE lembretes_push_agendamento/)
    assert.match(sqlExecutado, /motivo = 'agendamento_concluido_automaticamente'/)
    assert.match(sqlExecutado, /l\.status IN \('pendente', 'processando'\)/)
  })

  it('sem vencidos não invalida cache nem gera erro', async () => {
    let invalidacoes = 0
    const resumo = await concluirAgendamentosVencidos({
      agora: AGORA,
      executor: async () => ({ rows: [{ concluidos: 0, lembretes_cancelados: 0 }] }),
      invalidarCache: () => { invalidacoes += 1 },
    })
    assert.deepEqual(resumo, {
      concluidos: 0,
      lembretesCancelados: 0,
      lotes: 1,
      temMais: false,
    })
    assert.equal(invalidacoes, 0)
  })

  it('processa acúmulo em lotes curtos com teto por execução', async () => {
    let chamadas = 0
    const resumo = await concluirAgendamentosVencidos({
      agora: AGORA,
      limite: 2,
      executor: async () => {
        chamadas += 1
        return {
          rows: [{
            concluidos: chamadas < 3 ? 2 : 1,
            lembretes_cancelados: 0,
          }],
        }
      },
      invalidarCache: () => {},
    })
    assert.equal(chamadas, 3)
    assert.equal(resumo.concluidos, 5)
    assert.equal(resumo.lotes, 3)
    assert.equal(resumo.temMais, false)
  })

  it('limite inválido ou exagerado nunca vira consulta sem teto', async () => {
    const limites = []
    for (const limite of [undefined, 0, -1, 999_999]) {
      await concluirAgendamentosVencidos({
        agora: AGORA,
        limite,
        executor: async (_sql, parametros) => {
          limites.push(parametros[1])
          return { rows: [{ concluidos: 0, lembretes_cancelados: 0 }] }
        },
        invalidarCache: () => {},
      })
    }
    assert.deepEqual(limites, [100, 1, 1, 500])
  })

  it('migration 012 é idempotente e cria índice parcial dos confirmados', () => {
    const sql = readFileSync(
      new URL('../src/database/migrations/012_conclusao_automatica_agendamentos.sql', import.meta.url),
      'utf8',
    )
    assert.match(sql, /ADD COLUMN IF NOT EXISTS concluido_automaticamente_em/)
    assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_agendamentos_confirmados_fim/)
    assert.match(sql, /WHERE status = 'confirmado'/)
    const comandos = sql.replace(/--.*$/gm, '')
    assert.doesNotMatch(comandos, /DROP TABLE|TRUNCATE|DELETE FROM/i)
  })
})

describe('endpoint interno da conclusão automática', () => {
  it('usa segredo próprio e só aceita o valor exato no Bearer', () => {
    const segredo = 'segredo-conclusao-com-mais-de-32-caracteres'
    assert.equal(segredoCronValido(`Bearer ${segredo}`, segredo), true)
    assert.equal(segredoCronValido('Bearer segredo-dos-lembretes', segredo), false)
    assert.equal(segredoCronValido(segredo, segredo), false)
    assert.equal(segredoCronValido(`Bearer ${segredo}`, undefined), false)
  })

  it('rota e variável estão ligadas sem segredo no código', () => {
    const rotas = readFileSync(new URL('../src/rotas/internas.js', import.meta.url), 'utf8')
    const ambiente = readFileSync(new URL('../src/config/ambiente.js', import.meta.url), 'utf8')
    assert.match(rotas, /\/agendamentos\/concluir-vencidos/)
    assert.match(rotas, /SEGREDO_CRON_CONCLUSAO_AUTOMATICA/)
    assert.match(ambiente, /SEGREDO_CRON_CONCLUSAO_AUTOMATICA/)
  })
})
