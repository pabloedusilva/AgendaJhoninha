/**
 * Testes das rotas públicas de saúde (/health e aliases).
 * A consulta ao banco é injetada, então não dependem de um
 * PostgreSQL real: o que importa é o contrato público mínimo
 * que a tela de carregamento dos frontends valida.
 */
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { registrarRotasSaude, CAMINHOS_SAUDE } from '../src/rotas/saude.js'
import { pool } from '../src/database/conexao.js'

let servidor
let urlBase
let consultas = 0

before(async () => {
  const app = express()
  registrarRotasSaude(app, async () => {
    consultas += 1
  })
  await new Promise((resolver) => {
    servidor = app.listen(0, '127.0.0.1', resolver)
  })
  urlBase = `http://127.0.0.1:${servidor.address().port}`
})

after(async () => {
  await new Promise((resolver) => servidor.close(resolver))
  await pool.end()
})

describe('rotas públicas de saúde', () => {
  it('respondem 200 sem autenticação, com resposta mínima', async () => {
    for (const caminho of CAMINHOS_SAUDE) {
      const resposta = await fetch(`${urlBase}${caminho}`)
      assert.equal(resposta.status, 200, caminho)
      assert.equal(resposta.headers.get('cache-control'), 'no-store')
      // Só { status: 'ok' }: nada de versão, infra ou dado sensível.
      assert.deepEqual(await resposta.json(), { status: 'ok' })
    }
  })

  it('cacheiam a checagem do banco entre chamadas seguidas', async () => {
    const antes = consultas
    await fetch(`${urlBase}/health`)
    await fetch(`${urlBase}/health`)
    // No máximo uma consulta nova: o cache de 5s segura o polling.
    assert.ok(consultas - antes <= 1)
  })
})
