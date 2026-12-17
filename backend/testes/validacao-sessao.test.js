/**
 * Testes da validação de sessão do access token com cache curto.
 *
 * Não dependem do banco: a consulta é injetada para contar chamadas
 * e simular falha transitória de conexão (o erro real era
 * "Connection terminated due to connection timeout" quando a
 * rajada da dashboard disputava o pool). O comportamento com
 * PostgreSQL real continua coberto por
 * autenticacao-integracao.test.js.
 */
import { describe, it, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  invalidarCacheValidacaoSessao,
  validarSessaoAccessToken,
} from '../src/modulos/autenticacao/autenticacao.servico.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

const dadosToken = () => ({
  sub: randomUUID(),
  sid: randomUUID(),
  versao_token: 1,
})

const linhaValida = (dados, expiraEm = new Date(Date.now() + 60_000)) => ({
  rows: [
    {
      id: dados.sub,
      usuario: 'jhoninha',
      papel: 'admin',
      familia_expira_em: expiraEm,
    },
  ],
})

describe('validação de sessão com cache curto', () => {
  beforeEach(() => invalidarCacheValidacaoSessao())

  it('rajada de requisições simultâneas vira uma única consulta', async () => {
    const dados = dadosToken()
    let consultas = 0
    const consultarBanco = async () => {
      consultas += 1
      await new Promise((resolver) => setTimeout(resolver, 20))
      return linhaValida(dados)
    }
    const resultados = await Promise.all(
      Array.from({ length: 20 }, () => validarSessaoAccessToken(dados, consultarBanco)),
    )
    assert.equal(consultas, 1)
    assert.ok(resultados.every((admin) => admin?.usuario === 'jhoninha'))
  })

  it('requisições seguintes usam o cache, sem nova consulta', async () => {
    const dados = dadosToken()
    let consultas = 0
    const consultarBanco = async () => {
      consultas += 1
      return linhaValida(dados)
    }
    await validarSessaoAccessToken(dados, consultarBanco)
    await validarSessaoAccessToken(dados, consultarBanco)
    await validarSessaoAccessToken(dados, consultarBanco)
    assert.equal(consultas, 1)
  })

  it('invalidação (logout/troca) força nova conferência no banco', async () => {
    const dados = dadosToken()
    let consultas = 0
    let revogada = false
    const consultarBanco = async () => {
      consultas += 1
      return revogada ? { rows: [] } : linhaValida(dados)
    }
    assert.ok(await validarSessaoAccessToken(dados, consultarBanco))
    revogada = true
    invalidarCacheValidacaoSessao(dados.sub)
    assert.equal(await validarSessaoAccessToken(dados, consultarBanco), null)
    assert.equal(consultas, 2)
  })

  it('prazo absoluto da família manda mesmo dentro do cache', async () => {
    const dados = dadosToken()
    const consultarBanco = async () =>
      linhaValida(dados, new Date(Date.now() + 30))
    assert.ok(await validarSessaoAccessToken(dados, consultarBanco))
    await new Promise((resolver) => setTimeout(resolver, 50))
    assert.equal(await validarSessaoAccessToken(dados, consultarBanco), null)
  })

  it('falha transitória de conexão é repetida uma vez e não derruba a sessão', async () => {
    const dados = dadosToken()
    let tentativas = 0
    const consultarBanco = async () => {
      tentativas += 1
      if (tentativas === 1) {
        throw new Error('Connection terminated due to connection timeout')
      }
      return linhaValida(dados)
    }
    const administrador = await validarSessaoAccessToken(dados, consultarBanco)
    assert.equal(administrador?.usuario, 'jhoninha')
    assert.equal(tentativas, 2)
  })

  it('erro de banco não fica em cache: próxima chamada tenta de novo', async () => {
    const dados = dadosToken()
    let tentativas = 0
    const consultarBanco = async () => {
      tentativas += 1
      if (tentativas <= 2) {
        const erro = new Error('Connection terminated due to connection timeout')
        erro.code = '08006'
        throw erro
      }
      return linhaValida(dados)
    }
    await assert.rejects(validarSessaoAccessToken(dados, consultarBanco))
    const administrador = await validarSessaoAccessToken(dados, consultarBanco)
    assert.equal(administrador?.usuario, 'jhoninha')
  })

  it('sessão revogada retorna null e não vaza campo interno', async () => {
    const dados = dadosToken()
    const administrador = await validarSessaoAccessToken(
      dados,
      async () => linhaValida(dados),
    )
    assert.deepEqual(Object.keys(administrador).sort(), ['id', 'papel', 'usuario'])
    const revogada = await validarSessaoAccessToken(dadosToken(), async () => ({
      rows: [],
    }))
    assert.equal(revogada, null)
  })
})
