/**
 * Testes de frescor do cache e dos cabeçalhos de desempenho.
 * Não dependem do PostgreSQL: provam a corrida leitura antiga x
 * escrita e a política padrão de não guardar respostas da API.
 */
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { request } from 'node:http'
import { criarCache } from '../src/utilitarios/cache.js'
import { naoGuardarResposta } from '../src/middlewares/desempenho.js'
import { pool } from '../src/database/conexao.js'

after(async () => { await pool.end() })

describe('cache com invalidação', () => {
  it('coalesce leituras simultâneas da mesma chave', async () => {
    const cache = criarCache()
    let buscas = 0
    const buscar = async () => { buscas += 1; return 'atual' }
    const valores = await Promise.all(Array.from({ length: 50 }, () => cache.obter('catalogo:servicos', 60_000, buscar)))
    assert.equal(buscas, 1)
    assert.ok(valores.every((valor) => valor === 'atual'))
  })

  it('leitura antiga em andamento não repopula cache após escrita', async () => {
    const cache = criarCache()
    let liberarLeituraAntiga
    const leituraAntiga = cache.obter('catalogo:servicos', 60_000, () => new Promise((resolver) => {
      liberarLeituraAntiga = () => resolver('preço antigo')
    }))

    // Escrita no painel invalida enquanto a leitura anterior roda.
    cache.invalidar('catalogo:')
    const leituraNova = cache.obter('catalogo:servicos', 60_000, async () => 'preço novo')
    assert.equal(await leituraNova, 'preço novo')

    liberarLeituraAntiga()
    assert.equal(await leituraAntiga, 'preço antigo')

    // Mesmo terminando depois, a leitura antiga não sobrescreve o novo.
    assert.equal(await cache.obter('catalogo:servicos', 60_000, async () => 'não deveria buscar'), 'preço novo')
  })
})

describe('cabeçalhos de cache da API', () => {
  let servidor
  let urlBase
  before(async () => {
    const app = express()
    app.use(naoGuardarResposta)
    app.get('/privado', (_requisicao, resposta) => resposta.json({ ok: true }))
    app.get('/catalogo', (_requisicao, resposta) => {
      resposta.set('Cache-Control', 'public, max-age=0, must-revalidate')
      resposta.json({ ok: true })
    })
    await new Promise((resolver) => { servidor = app.listen(0, '127.0.0.1', resolver) })
    urlBase = `http://127.0.0.1:${servidor.address().port}`
  })
  after(async () => { await new Promise((resolver) => servidor.close(resolver)) })

  it('resposta comum não é guardada', async () => {
    const resposta = await fetch(`${urlBase}/privado`)
    assert.equal(resposta.headers.get('cache-control'), 'no-store')
  })

  it('catálogo revalida e pode responder 304 pelo ETag', async () => {
    const primeira = await fetch(`${urlBase}/catalogo`)
    assert.equal(primeira.headers.get('cache-control'), 'public, max-age=0, must-revalidate')
    const etag = primeira.headers.get('etag')
    assert.ok(etag)
    const statusSegunda = await new Promise((resolver, rejeitar) => {
      const requisicao = request(`${urlBase}/catalogo`, { headers: { 'If-None-Match': etag } }, (resposta) => {
        resposta.resume()
        resposta.on('end', () => resolver(resposta.statusCode))
      })
      requisicao.on('error', rejeitar)
      requisicao.end()
    })
    assert.equal(statusSegunda, 304)
  })
})
