/**
 * Testes do bloqueio de agenda de um dia e de período contínuo.
 * A transação é injetada; nenhum banco real é acessado.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  calcularIntervaloBloqueio,
  criarBloqueio,
  formatarBloqueio,
} from '../src/modulos/catalogo/catalogo.servico.js'
import { esquemaBloqueio } from '../src/rotas/validacoes.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

const BARBEIRO_ID = '11111111-1111-1111-1111-111111111111'
const AGORA = new Date('2027-01-02T15:00:00.000Z')

const linhaBloqueio = {
  id: '22222222-2222-2222-2222-222222222222',
  barbeiro_id: BARBEIRO_ID,
  barbeiro_nome: 'Jhoninha',
  inicio: '2027-01-10T03:00:00.000Z',
  fim: '2027-01-16T03:00:00.000Z',
  motivo: 'Férias',
}

function transacaoFalsa(responder) {
  const consultas = []
  const transacao = async (funcao) =>
    funcao({
      query: async (sql, parametros = []) => {
        consultas.push({ sql, parametros })
        return responder(sql, parametros)
      },
    })
  return { consultas, transacao }
}

describe('bloqueio de agenda por período', () => {
  it('aceita um dia no formato antigo e período contínuo no formato novo', () => {
    assert.equal(
      esquemaBloqueio.safeParse({
        data: '2027-01-10',
        horaInicio: '08:00',
        horaFim: '12:00',
      }).success,
      true,
    )
    const periodo = esquemaBloqueio.parse({
      dataInicio: '2027-01-10',
      dataFim: '2027-01-16',
      horaInicio: '00:00',
      horaFim: '00:00',
      motivo: 'Férias',
    })
    assert.equal(periodo.confirmarConflitos, false)
  })

  it('recusa formato ambíguo, período invertido, excesso e campo extra', () => {
    assert.equal(
      esquemaBloqueio.safeParse({
        data: '2027-01-10',
        dataInicio: '2027-01-10',
        dataFim: '2027-01-12',
        horaInicio: '08:00',
        horaFim: '12:00',
      }).success,
      false,
    )
    assert.equal(
      esquemaBloqueio.safeParse({
        dataInicio: '2027-01-12',
        dataFim: '2027-01-10',
        horaInicio: '08:00',
        horaFim: '12:00',
      }).success,
      false,
    )
    assert.equal(
      esquemaBloqueio.safeParse({
        dataInicio: '2027-01-01',
        dataFim: '2028-01-03',
        horaInicio: '00:00',
        horaFim: '00:00',
      }).success,
      false,
    )
    assert.equal(
      esquemaBloqueio.safeParse({
        dataInicio: '2027-01-10',
        dataFim: '2027-01-10',
        horaInicio: '12:00',
        horaFim: '08:00',
      }).success,
      false,
    )
    assert.equal(
      esquemaBloqueio.safeParse({
        data: '2027-01-10',
        horaInicio: '08:00',
        horaFim: '12:00',
        cancelarAgendamentos: true,
      }).success,
      false,
    )
  })

  it('converte dias inteiros no fuso da barbearia e recusa período encerrado', () => {
    const intervalo = calcularIntervaloBloqueio(
      {
        dataInicio: '2027-01-10',
        dataFim: '2027-01-16',
        horaInicio: '00:00',
        horaFim: '00:00',
      },
      AGORA,
    )
    assert.equal(intervalo.inicio.toISOString(), '2027-01-10T03:00:00.000Z')
    assert.equal(intervalo.fim.toISOString(), '2027-01-16T03:00:00.000Z')
    assert.throws(
      () =>
        calcularIntervaloBloqueio(
          {
            dataInicio: '2026-12-20',
            dataFim: '2026-12-25',
            horaInicio: '00:00',
            horaFim: '00:00',
          },
          AGORA,
        ),
      /já terminou/,
    )
  })

  it('formata período de dias inteiros sem mostrar o dia seguinte como bloqueado', () => {
    const bloqueio = formatarBloqueio(linhaBloqueio)
    assert.equal(bloqueio.data, '2027-01-10')
    assert.equal(bloqueio.dataInicio, '2027-01-10')
    assert.equal(bloqueio.dataFim, '2027-01-16')
    assert.equal(bloqueio.ultimoDiaBloqueado, '2027-01-15')
    assert.equal(bloqueio.periodo, true)
    assert.equal(bloqueio.diaInteiro, true)
    assert.equal(bloqueio.quantidadeDias, 6)
  })

  it('não cria sobre agendamento confirmado sem confirmação explícita', async () => {
    const { consultas, transacao } = transacaoFalsa((sql) => {
      if (sql.includes('FROM barbeiros')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('IS NOT DISTINCT FROM')) return { rows: [] }
      if (sql.includes('count(*)')) return { rows: [{ total: 2 }] }
      return { rows: [] }
    })

    await assert.rejects(
      criarBloqueio(
        {
          barbeiroId: BARBEIRO_ID,
          dataInicio: '2027-01-10',
          dataFim: '2027-01-16',
          horaInicio: '00:00',
          horaFim: '00:00',
          motivo: 'Férias',
        },
        { agora: AGORA, transacao },
      ),
      (erro) =>
        erro.status === 409 &&
        erro.codigo === 'bloqueio_com_agendamentos' &&
        /2 agendamentos confirmados/.test(erro.message) &&
        /não serão cancelados/.test(erro.message),
    )
    assert.equal(consultas.some(({ sql }) => sql.includes('INSERT INTO bloqueios')), false)
    assert.equal(consultas[0].parametros[0], `agenda:barbeiro:${BARBEIRO_ID}`)
  })

  it('com confirmação cria um único registro e não cancela agendamentos', async () => {
    const { consultas, transacao } = transacaoFalsa((sql) => {
      if (sql.includes('FROM barbeiros')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('IS NOT DISTINCT FROM')) return { rows: [] }
      if (sql.includes('INSERT INTO bloqueios')) return { rows: [linhaBloqueio] }
      return { rows: [] }
    })

    const bloqueio = await criarBloqueio(
      {
        barbeiroId: BARBEIRO_ID,
        dataInicio: '2027-01-10',
        dataFim: '2027-01-16',
        horaInicio: '00:00',
        horaFim: '00:00',
        motivo: 'Férias',
        confirmarConflitos: true,
      },
      { agora: AGORA, transacao },
    )

    assert.equal(bloqueio.periodo, true)
    assert.equal(consultas.some(({ sql }) => sql.includes('count(*)')), false)
    assert.equal(consultas.some(({ sql }) => /UPDATE agendamentos|DELETE FROM agendamentos/.test(sql)), false)
    const insercao = consultas.find(({ sql }) => sql.includes('INSERT INTO bloqueios'))
    assert.equal(insercao.parametros[1].toISOString(), '2027-01-10T03:00:00.000Z')
    assert.equal(insercao.parametros[2].toISOString(), '2027-01-16T03:00:00.000Z')
  })

  it('bloqueio global confere conflitos de todos e repetição exata é idempotente', async () => {
    const global = transacaoFalsa((sql) => {
      if (sql.includes('IS NOT DISTINCT FROM')) return { rows: [] }
      if (sql.includes('count(*)')) return { rows: [{ total: 0 }] }
      if (sql.includes('INSERT INTO bloqueios')) {
        return { rows: [{ ...linhaBloqueio, barbeiro_id: null, barbeiro_nome: null }] }
      }
      return { rows: [] }
    })
    await criarBloqueio(
      {
        dataInicio: '2027-01-10',
        dataFim: '2027-01-16',
        horaInicio: '00:00',
        horaFim: '00:00',
      },
      { agora: AGORA, transacao: global.transacao },
    )
    assert.equal(global.consultas[0].parametros[0], 'agenda:global')
    const contagem = global.consultas.find(({ sql }) => sql.includes('count(*)'))
    assert.equal(contagem.parametros[2], null)
    assert.match(contagem.sql, /\$3::uuid IS NULL OR barbeiro_id = \$3/)

    const repetido = transacaoFalsa((sql) => {
      if (sql.includes('FROM barbeiros')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('IS NOT DISTINCT FROM')) return { rows: [linhaBloqueio] }
      return { rows: [] }
    })
    const bloqueio = await criarBloqueio(
      {
        barbeiroId: BARBEIRO_ID,
        dataInicio: '2027-01-10',
        dataFim: '2027-01-16',
        horaInicio: '00:00',
        horaFim: '00:00',
      },
      { agora: AGORA, transacao: repetido.transacao },
    )
    assert.equal(bloqueio.id, linhaBloqueio.id)
    assert.equal(
      repetido.consultas.some(({ sql }) => sql.includes('INSERT INTO bloqueios')),
      false,
    )
  })

  it('rota continua administrativa e criação de agendamento usa travas compartilhadas', () => {
    const admin = readFileSync(new URL('../src/rotas/admin.js', import.meta.url), 'utf8')
    const disponibilidade = readFileSync(
      new URL('../src/modulos/disponibilidade/disponibilidade.servico.js', import.meta.url),
      'utf8',
    )
    assert.ok(admin.indexOf('rotasAdmin.use(exigirAdmin)') < admin.indexOf("'/bloqueios'"))
    assert.match(admin, /esquemaBloqueio\.parse\(requisicao\.body\)/)
    assert.match(disponibilidade, /pg_advisory_xact_lock_shared/)
    assert.match(disponibilidade, /agenda:global/)
    assert.match(disponibilidade, /agenda:barbeiro:/)
  })
})
