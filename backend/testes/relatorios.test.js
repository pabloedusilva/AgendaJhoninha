/**
 * Testes dos relatórios administrativos: período local, comparação,
 * agregados, ocupação, clientes e proteção da rota.
 * O executor SQL é injetado; nenhum banco real é acessado.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  calcularPeriodoRelatorio,
  gerarRelatorio,
} from '../src/modulos/relatorios/relatorios.servico.js'
import { esquemaRelatorio } from '../src/rotas/validacoes.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

const linhaRelatorio = {
  resumo: {
    total: 20,
    confirmados: 2,
    concluidos: 12,
    cancelados: 3,
    faltas: 3,
    receita_estimada_centavos: 54_000,
    minutos_ocupados: 630,
  },
  anterior: {
    total: 16,
    confirmados: 1,
    concluidos: 10,
    cancelados: 4,
    faltas: 2,
    receita_estimada_centavos: 40_000,
    minutos_ocupados: 500,
  },
  ocupacao: {
    minutos_funcionamento: 3_600,
    minutos_bloqueados: 360,
    minutos_ocupados: 1_620,
  },
  por_dia: [
    {
      data: '2027-01-01',
      total: 8,
      concluidos: 5,
      cancelados: 1,
      faltas: 1,
      receita_estimada_centavos: 22_500,
    },
  ],
  servicos: [
    {
      id: '11111111-1111-1111-1111-111111111111',
      nome: 'Corte',
      quantidade: 9,
      receita_estimada_centavos: 36_000,
      minutos: 405,
    },
  ],
  horarios: [{ hora: 9, agendamentos: 6, concluidos: 5, faltas: 1 }],
  dias_semana: [
    {
      dia_semana: 6,
      agendamentos: 10,
      concluidos: 8,
      faltas: 1,
      receita_estimada_centavos: 36_000,
    },
  ],
  clientes: {
    novos: 4,
    voltaram: 7,
    mais_agendam: [
      {
        nome: 'Cliente Frequente',
        agendamentos: 4,
        concluidos: 3,
        faltas: 1,
        receita_estimada_centavos: 13_500,
        ultima_data: '2027-01-02',
      },
    ],
    mais_faltam: [
      {
        nome: 'Cliente Faltoso',
        faltas: 2,
        concluidos: 1,
        ultima_falta: '2027-01-01',
      },
    ],
    sumidos: {
      apos_30_dias: 8,
      apos_45_dias: 5,
      apos_60_dias: 3,
      lista: [
        {
          nome: 'Cliente Sumido',
          ultima_visita: '2026-10-20T15:00:00.000Z',
          concluidos: 6,
          dias_sem_voltar: 74,
        },
      ],
    },
  },
}

describe('relatórios administrativos', () => {
  it('calcula período local fechado e janela anterior do mesmo tamanho', () => {
    const periodo = calcularPeriodoRelatorio({
      dataInicio: '2027-01-01',
      dataFim: '2027-01-31',
    })

    assert.equal(periodo.dias, 31)
    assert.deepEqual(periodo.anterior, {
      dataInicio: '2026-12-01',
      dataFim: '2026-12-31',
      dias: 31,
    })
    assert.equal(periodo.inicioUtc.toISOString(), '2027-01-01T03:00:00.000Z')
    assert.equal(periodo.fimUtc.toISOString(), '2027-02-01T03:00:00.000Z')
  })

  it('recusa período invertido, inválido ou maior que um ano', () => {
    assert.equal(
      esquemaRelatorio.safeParse({ dataInicio: '2027-01-31', dataFim: '2027-01-01' }).success,
      false,
    )
    assert.equal(
      esquemaRelatorio.safeParse({ dataInicio: '2027-02-30', dataFim: '2027-03-01' }).success,
      false,
    )
    assert.equal(
      esquemaRelatorio.safeParse({ dataInicio: '2026-01-01', dataFim: '2027-01-02' }).success,
      false,
    )
    assert.throws(
      () => calcularPeriodoRelatorio({ dataInicio: '2026-01-01', dataFim: '2027-01-02' }),
      /366 dias/,
    )
  })

  it('agrega resumo, comparação, ocupação, serviços, horários e clientes', async () => {
    const consultas = []
    const executor = async (sql, parametros) => {
      consultas.push({ sql, parametros })
      return { rows: [linhaRelatorio] }
    }

    const relatorio = await gerarRelatorio(
      { dataInicio: '2027-01-01', dataFim: '2027-01-02' },
      executor,
      new Date('2027-01-02T15:00:00.000Z'),
    )

    assert.equal(consultas.length, 1)
    assert.equal(relatorio.resumo.ticketMedioCentavos, 4_500)
    assert.equal(relatorio.resumo.taxaFalta, 0.2)
    assert.equal(relatorio.resumo.taxaCancelamento, 0.15)
    assert.equal(relatorio.resumo.comparacao.receitaEstimadaCentavos, 35)
    assert.equal(relatorio.ocupacao.minutosDisponiveis, 3_240)
    assert.equal(relatorio.ocupacao.minutosLivres, 1_620)
    assert.equal(relatorio.ocupacao.taxa, 0.5)
    assert.equal(relatorio.servicos[0].participacaoReceita, 0.6667)
    assert.equal(relatorio.horarios.length, 24)
    assert.equal(relatorio.horarios[9].agendamentos, 6)
    assert.equal(relatorio.diasSemana.length, 7)
    assert.equal(relatorio.diasSemana[6].concluidos, 8)
    assert.equal(relatorio.clientes.novos, 4)
    assert.equal(relatorio.clientes.voltaram, 7)
    assert.equal(relatorio.clientes.sumidos.lista[0].ultimaVisita, '2026-10-20')
    assert.equal(JSON.stringify(relatorio).includes('telefone'), false)
  })

  it('consulta é parametrizada e não seleciona telefone nem comissão', async () => {
    let sqlRecebido = ''
    let parametrosRecebidos = []
    const executor = async (sql, parametros) => {
      sqlRecebido = sql
      parametrosRecebidos = parametros
      return { rows: [linhaRelatorio] }
    }

    await gerarRelatorio(
      { dataInicio: '2027-01-01', dataFim: '2027-01-31' },
      executor,
      new Date('2027-01-31T15:00:00.000Z'),
    )

    assert.match(sqlRecebido, /a\.inicio >= \$1 AND a\.inicio < \$2/)
    assert.match(sqlRecebido, /range_agg\(tstzrange\(inicio, fim\)\)/)
    assert.match(sqlRecebido, /status = 'concluido'/)
    assert.doesNotMatch(sqlRecebido, /telefone|comissao|comissão/i)
    assert.equal(parametrosRecebidos.length, 7)
    assert.equal(parametrosRecebidos[3], '2027-01-01')
    assert.equal(parametrosRecebidos[4], '2027-01-31')
    assert.equal(parametrosRecebidos[5], 'America/Sao_Paulo')
  })

  it('rota fica atrás do admin e migration 014 só cria índices', () => {
    const rotas = readFileSync(new URL('../src/rotas/admin.js', import.meta.url), 'utf8')
    const posicaoAdmin = rotas.indexOf('rotasAdmin.use(exigirAdmin)')
    const posicaoRelatorio = rotas.indexOf("'/relatorios'")
    assert.ok(posicaoAdmin >= 0)
    assert.ok(posicaoRelatorio > posicaoAdmin)
    assert.match(rotas, /esquemaRelatorio\.parse\(requisicao\.query\)/)

    const migration = readFileSync(
      new URL('../src/database/migrations/014_indices_relatorios.sql', import.meta.url),
      'utf8',
    )
    assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_agendamentos_relatorio_periodo/)
    assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_agendamentos_relatorio_concluidos_cliente/)
    const comandos = migration.replace(/--.*$/gm, '')
    assert.doesNotMatch(comandos, /DROP|DELETE|TRUNCATE|ALTER TABLE/i)
  })
})
