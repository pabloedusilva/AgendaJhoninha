/**
 * Testes de segurança HTTP que não dependem do banco:
 * cabeçalhos, CORS sem erro 500, rota admin fechada e validações.
 */

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { criarApp } from '../src/app.js'
import { pool } from '../src/database/conexao.js'

let servidor
let base

before(async () => {
  servidor = criarApp().listen(0)
  await new Promise((resolver) => servidor.once('listening', resolver))
  base = `http://127.0.0.1:${servidor.address().port}`
})

after(async () => {
  servidor.close()
  await pool.end()
})

describe('segurança da API', () => {
  it('não expõe x-powered-by e traz cabeçalhos de proteção', async () => {
    const resposta = await fetch(`${base}/api/inexistente`)
    assert.equal(resposta.status, 404)
    assert.equal(resposta.headers.get('x-powered-by'), null)
    assert.equal(resposta.headers.get('x-content-type-options'), 'nosniff')
    assert.match(resposta.headers.get('content-security-policy') ?? '', /default-src 'none'/)
  })

  it('origem estranha no CORS não gera erro 500 nem recebe permissão', async () => {
    const resposta = await fetch(`${base}/api/inexistente`, {
      headers: { Origin: 'https://site-malicioso.example' },
    })
    assert.equal(resposta.status, 404)
    assert.equal(resposta.headers.get('access-control-allow-origin'), null)
  })

  it('origem permitida recebe os cabeçalhos de CORS com credenciais', async () => {
    const resposta = await fetch(`${base}/api/inexistente`, {
      headers: { Origin: 'http://localhost:5173' },
    })
    assert.equal(resposta.headers.get('access-control-allow-origin'), 'http://localhost:5173')
    assert.equal(resposta.headers.get('access-control-allow-credentials'), 'true')
  })

  it('rotas admin sem token retornam 401', async () => {
    for (const caminho of ['/api/admin/agendamentos', '/api/admin/servicos', '/api/admin/estatisticas']) {
      const resposta = await fetch(`${base}${caminho}`)
      assert.equal(resposta.status, 401, caminho)
    }
  })

  it('token inválido retorna 401 genérico', async () => {
    const resposta = await fetch(`${base}/api/admin/agendamentos`, {
      headers: { Authorization: 'Bearer token-invalido' },
    })
    assert.equal(resposta.status, 401)
  })

  it('login com dados inválidos retorna 422 sem tocar o banco', async () => {
    const resposta = await fetch(`${base}/api/admin/autenticacao/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5175' },
      body: JSON.stringify({ usuario: '', senha: '' }),
    })
    assert.equal(resposta.status, 422)
  })

  it('login de origem estranha é recusado com 403', async () => {
    const resposta = await fetch(`${base}/api/admin/autenticacao/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://site-malicioso.example' },
      body: JSON.stringify({ usuario: 'jhoninha', senha: 'qualquer' }),
    })
    assert.equal(resposta.status, 403)
  })

  it('corpo gigante é recusado com 413', async () => {
    const resposta = await fetch(`${base}/api/publico/agendamentos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ observacoes: 'x'.repeat(200_000) }),
    })
    assert.equal(resposta.status, 413)
  })
})
