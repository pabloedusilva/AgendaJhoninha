/**
 * Testes dos avisos aos clientes: vigência por período e por dias
 * específicos, validação das datas e migration idempotente.
 * Não dependem do banco: o executor SQL é injetado.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  atualizarAviso,
  criarAviso,
  formatarAviso,
  listarAvisosVigentes,
  removerAviso,
} from '../src/modulos/avisos/avisos.servico.js'
import { esquemaAviso } from '../src/rotas/validacoes.js'
import { cacheAplicacao } from '../src/utilitarios/cache.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

const linha = {
  id: '11111111-1111-1111-1111-111111111111',
  titulo: 'Aviso importante',
  descricao: 'Hoje fecharemos mais cedo.',
  modo_exibicao: 'periodo',
  data_inicio: '2026-12-24',
  data_fim: '2026-12-24',
  datas_especificas: [],
  ativo: true,
  criado_em: '2026-12-24T12:00:00.000Z',
  atualizado_em: '2026-12-24T12:00:00.000Z',
}

function executorFake(resposta) {
  const consultas = []
  const executor = async (sql, parametros) => {
    consultas.push({ sql, parametros })
    return resposta
  }
  return { executor, consultas }
}

describe('avisos aos clientes', () => {
  it('formata datas locais sem deslocar o dia', () => {
    const aviso = formatarAviso(linha)
    assert.equal(aviso.dataInicio, '2026-12-24')
    assert.equal(aviso.dataFim, '2026-12-24')
    assert.equal(aviso.modoExibicao, 'periodo')
  })

  it('público só busca ativos vigentes por período ou dia específico', async () => {
    cacheAplicacao.limpar()
    const { executor, consultas } = executorFake({ rows: [linha] })
    const avisos = await listarAvisosVigentes(executor)
    assert.equal(avisos.length, 1)
    assert.match(consultas[0].sql, /ativo = TRUE/)
    assert.match(consultas[0].sql, /BETWEEN data_inicio AND data_fim/)
    assert.match(consultas[0].sql, /= ANY\(datas_especificas\)/)
    assert.match(consultas[0].parametros[0], /^\d{4}-\d{2}-\d{2}$/)
  })

  it('criar período limpa dias específicos e atualizar deduplica dias', async () => {
    const criado = executorFake({ rows: [linha] })
    await criarAviso(
      {
        titulo: linha.titulo,
        descricao: linha.descricao,
        modoExibicao: 'periodo',
        dataInicio: '2026-12-24',
        dataFim: '2026-12-26',
        datasEspecificas: ['2026-12-31'],
        ativo: true,
      },
      criado.executor,
    )
    assert.deepEqual(criado.consultas[0].parametros.slice(3, 6), [
      '2026-12-24',
      '2026-12-26',
      [],
    ])

    const atualizado = executorFake({ rows: [linha] })
    await atualizarAviso(
      linha.id,
      {
        titulo: linha.titulo,
        descricao: linha.descricao,
        modoExibicao: 'dias_especificos',
        datasEspecificas: ['2026-12-31', '2026-12-24', '2026-12-31'],
        ativo: false,
      },
      atualizado.executor,
    )
    assert.deepEqual(atualizado.consultas[0].parametros.slice(4, 7), [
      null,
      null,
      ['2026-12-24', '2026-12-31'],
    ])
  })

  it('remover inexistente responde não encontrado', async () => {
    const { executor } = executorFake({ rows: [] })
    await assert.rejects(() => removerAviso(linha.id, executor), /não encontrad/i)
  })

  it('validação recusa período invertido e dias específicos vazios', () => {
    assert.equal(
      esquemaAviso.safeParse({
        titulo: 'Aviso',
        descricao: 'Descrição',
        modoExibicao: 'periodo',
        dataInicio: '2026-12-26',
        dataFim: '2026-12-24',
      }).success,
      false,
    )
    assert.equal(
      esquemaAviso.safeParse({
        titulo: 'Aviso',
        descricao: 'Descrição',
        modoExibicao: 'dias_especificos',
        datasEspecificas: [],
      }).success,
      false,
    )
    assert.equal(
      esquemaAviso.safeParse({
        titulo: 'Aviso',
        descricao: 'Descrição',
        modoExibicao: 'periodo',
        dataInicio: '2026-12-24',
        dataFim: '2026-12-24',
      }).success,
      true,
    )
  })

  it('migration 010 é idempotente, fecha RLS e não destrói dados', () => {
    const sql = readFileSync(
      new URL('../src/database/migrations/010_avisos_clientes.sql', import.meta.url),
      'utf8',
    )
    assert.match(sql, /CREATE TABLE IF NOT EXISTS avisos_clientes/)
    assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_avisos_clientes_vigencia/)
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
    const comandos = sql.replace(/--.*$/gm, '')
    assert.doesNotMatch(comandos, /DROP|DELETE|TRUNCATE/i)
  })
})
