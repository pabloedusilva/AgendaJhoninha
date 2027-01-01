/**
 * Testes da limpeza automática de notificações antigas.
 *
 * Não dependem de banco real: um cliente fake registra o SQL, os
 * parâmetros e simula trava, lotes, restantes e falhas. A política
 * fica provada no SQL parametrizado e a migration é conferida como
 * texto idempotente, no mesmo padrão dos demais testes do backend.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  limparNotificacoesAntigas,
  proximaExecucaoLimpezaNotificacoes,
} from '../src/modulos/notificacoes/limpeza-notificacoes.servico.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

const AGORA = new Date('2027-01-02T06:17:00.000Z')

function clienteFake({
  trava = true,
  lotesNotificacoes = [{ lidas: 2, ocultadas: 3 }],
  lotesLembretes = [4],
  restantes = { notificacoes: 10, lembretes_push: 5 },
  falharEm = null,
} = {}) {
  const consultas = []
  let indiceNotificacoes = 0
  let indiceLembretes = 0
  let liberado = false
  const cliente = {
    async query(sql, parametros = []) {
      consultas.push({ sql, parametros })
      if (falharEm && sql.includes(falharEm)) throw new Error('falha simulada no banco')
      if (sql.includes('INSERT INTO configuracoes')) {
        return { rows: trava ? [{ chave: parametros[0] }] : [] }
      }
      if (sql.includes('DELETE FROM configuracoes')) return { rows: [], rowCount: 1 }
      if (sql.includes('DELETE FROM notificacoes')) {
        const lote = lotesNotificacoes[indiceNotificacoes] ?? { lidas: 0, ocultadas: 0 }
        indiceNotificacoes += 1
        return { rows: [lote], rowCount: lote.lidas + lote.ocultadas }
      }
      if (sql.includes('DELETE FROM lembretes_push_agendamento')) {
        const excluidos = lotesLembretes[indiceLembretes] ?? 0
        indiceLembretes += 1
        return { rows: [], rowCount: excluidos }
      }
      if (sql.includes('AS notificacoes')) return { rows: [restantes] }
      throw new Error(`Consulta inesperada no teste: ${sql}`)
    },
    release() {
      liberado = true
    },
  }
  return { cliente, consultas, liberado: () => liberado }
}

describe('limpeza automática de notificações antigas', () => {
  it('aplica retenção sem tocar não lidas, recentes ou lembretes ativos', async () => {
    const { cliente, consultas, liberado } = clienteFake()
    const resumo = await limparNotificacoesAntigas({
      agora: AGORA,
      obterCliente: async () => cliente,
      pausar: async () => {},
    })

    assert.equal(resumo.executado, true)
    assert.equal(resumo.excluidas, 9)
    assert.equal(resumo.notificacoesLidasExcluidas, 2)
    assert.equal(resumo.notificacoesOcultadasExcluidas, 3)
    assert.equal(resumo.lembretesPushExcluidos, 4)
    assert.deepEqual(resumo.restantes, { notificacoes: 10, lembretesPush: 5 })
    assert.equal(resumo.iniciadoEm, AGORA.toISOString())
    assert.equal(typeof resumo.duracaoMs, 'number')
    assert.equal(liberado(), true)

    const sqlNotificacoes = consultas.find((c) => c.sql.includes('DELETE FROM notificacoes'))
    assert.match(sqlNotificacoes.sql, /lida = TRUE/)
    assert.match(sqlNotificacoes.sql, /ocultada_em <= \$1::timestamptz - INTERVAL '7 days'/)
    assert.match(sqlNotificacoes.sql, /lida_em <= \$1::timestamptz - INTERVAL '30 days'/)
    assert.match(sqlNotificacoes.sql, /FOR UPDATE SKIP LOCKED/)
    assert.deepEqual(sqlNotificacoes.parametros, [AGORA.toISOString(), 500])
    assert.doesNotMatch(sqlNotificacoes.sql, /lida = FALSE/)

    const sqlLembretes = consultas.find((c) =>
      c.sql.includes('DELETE FROM lembretes_push_agendamento'),
    )
    assert.match(sqlLembretes.sql, /status IN \('enviada', 'ignorada', 'cancelada', 'falhou'\)/)
    assert.match(sqlLembretes.sql, /inicio_agendamento <= \$1::timestamptz - INTERVAL '7 days'/)
    assert.match(sqlLembretes.sql, /atualizado_em <= \$1::timestamptz - INTERVAL '7 days'/)
    assert.doesNotMatch(sqlLembretes.sql, /'pendente'|'processando'/)

    // Nenhum conteúdo ou dado pessoal é selecionado para log.
    const todoSql = consultas.map((c) => c.sql).join('\n')
    assert.doesNotMatch(todoSql, /titulo|mensagem|telefone|nome/)
    assert.ok(consultas.some((c) => c.sql.includes('DELETE FROM configuracoes')))
  })

  it('outra execução com a trava faz esta terminar sem apagar nada', async () => {
    const { cliente, consultas, liberado } = clienteFake({ trava: false })
    const resumo = await limparNotificacoesAntigas({
      agora: AGORA,
      obterCliente: async () => cliente,
      pausar: async () => {},
    })

    assert.equal(resumo.executado, false)
    assert.equal(resumo.motivo, 'outra_execucao_em_andamento')
    assert.equal(resumo.excluidas, 0)
    assert.equal(consultas.some((c) => /DELETE FROM (notificacoes|lembretes_push_agendamento)/.test(c.sql)), false)
    assert.equal(liberado(), true)
  })

  it('volume grande é apagado em lotes de 500 com teto por execução', async () => {
    const lotesNotificacoes = Array.from({ length: 25 }, () => ({ lidas: 500, ocultadas: 0 }))
    const lotesLembretes = Array.from({ length: 25 }, () => 500)
    const { cliente, consultas } = clienteFake({ lotesNotificacoes, lotesLembretes })
    let pausas = 0

    const resumo = await limparNotificacoesAntigas({
      agora: AGORA,
      limite: 10_000,
      maxLotes: 100,
      obterCliente: async () => cliente,
      pausar: async () => {
        pausas += 1
      },
    })

    // Mesmo pedindo valores maiores, os tetos internos prevalecem:
    // 20 lotes de 500 por tabela, no máximo 20 mil linhas por rodada.
    assert.equal(resumo.notificacoesLidasExcluidas, 10_000)
    assert.equal(resumo.lembretesPushExcluidos, 10_000)
    assert.equal(resumo.lotes, 40)
    assert.equal(resumo.temMais, true)
    assert.equal(pausas, 38)
    for (const consulta of consultas.filter((c) => /DELETE FROM (notificacoes|lembretes_push_agendamento)/.test(c.sql))) {
      assert.equal(consulta.parametros[1], 500)
    }
  })

  it('falha libera trava e conexão para a próxima execução tentar de novo', async () => {
    const { cliente, consultas, liberado } = clienteFake({
      falharEm: 'DELETE FROM lembretes_push_agendamento',
    })

    await assert.rejects(
      () =>
        limparNotificacoesAntigas({
          agora: AGORA,
          obterCliente: async () => cliente,
          pausar: async () => {},
        }),
      /falha simulada/,
    )
    assert.ok(consultas.some((c) => c.sql.includes('DELETE FROM configuracoes')))
    assert.equal(liberado(), true)
  })

  it('relógio interno agenda 03:17 no fuso da barbearia', () => {
    // 02:00 em São Paulo (UTC-3): ainda hoje, às 03:17 locais.
    assert.equal(
      proximaExecucaoLimpezaNotificacoes(
        new Date('2027-01-02T05:00:00.000Z'),
        'America/Sao_Paulo',
      ).toISOString(),
      '2027-01-02T06:17:00.000Z',
    )
    // 04:00 em São Paulo: o horário de hoje já passou, vai para amanhã.
    assert.equal(
      proximaExecucaoLimpezaNotificacoes(
        new Date('2027-01-02T07:00:00.000Z'),
        'America/Sao_Paulo',
      ).toISOString(),
      '2027-01-03T06:17:00.000Z',
    )
  })

  it('migration 013 é idempotente, conservadora e cria índices parciais', () => {
    const sql = readFileSync(
      new URL(
        '../src/database/migrations/013_limpeza_notificacoes_antigas.sql',
        import.meta.url,
      ),
      'utf8',
    )
    assert.match(sql, /ADD COLUMN IF NOT EXISTS lida_em/)
    assert.match(sql, /COALESCE\(ocultada_em, now\(\)\)/)
    assert.match(sql, /idx_notificacoes_limpeza_lidas/)
    assert.match(sql, /idx_notificacoes_limpeza_ocultadas/)
    assert.match(sql, /idx_lembretes_push_limpeza_terminais/)
    const comandos = sql.replace(/--.*$/gm, '')
    assert.doesNotMatch(comandos, /DELETE|DROP|TRUNCATE|VACUUM/i)
  })

  it('endpoint, segredo e relógio estão ligados sem expor política ao usuário', () => {
    const rotas = readFileSync(new URL('../src/rotas/internas.js', import.meta.url), 'utf8')
    const ambiente = readFileSync(new URL('../src/config/ambiente.js', import.meta.url), 'utf8')
    const servidor = readFileSync(new URL('../src/servidor.js', import.meta.url), 'utf8')
    const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8')
    assert.match(rotas, /\/notificacoes\/limpar-antigas/)
    assert.match(rotas, /SEGREDO_CRON_LIMPEZA_NOTIFICACOES/)
    assert.match(ambiente, /SEGREDO_CRON_LIMPEZA_NOTIFICACOES/)
    assert.match(servidor, /iniciarLimpezaNotificacoesAntigas/)
    assert.match(app, /\/api\/interno\/notificacoes\/limpar-antigas/)
  })
})
