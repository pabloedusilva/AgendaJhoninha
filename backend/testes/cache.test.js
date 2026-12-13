/**
 * Testes do cache com coalescência: é ele que impede muitas
 * requisições simultâneas de virarem muitas consultas ao banco.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { criarCache } from '../src/utilitarios/cache.js'

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms))

describe('cache com coalescência', () => {
  it('chamadas simultâneas idênticas executam a busca uma única vez', async () => {
    const cache = criarCache()
    let buscas = 0
    const buscar = async () => {
      buscas += 1
      await esperar(20)
      return 'valor'
    }
    const resultados = await Promise.all(
      Array.from({ length: 20 }, () => cache.obter('chave', 1_000, buscar)),
    )
    assert.equal(buscas, 1)
    assert.ok(resultados.every((valor) => valor === 'valor'))
  })

  it('reutiliza dentro do prazo e busca de novo depois de expirar', async () => {
    const cache = criarCache()
    let buscas = 0
    const buscar = async () => {
      buscas += 1
      return buscas
    }
    assert.equal(await cache.obter('chave', 30, buscar), 1)
    assert.equal(await cache.obter('chave', 30, buscar), 1)
    await esperar(40)
    assert.equal(await cache.obter('chave', 30, buscar), 2)
  })

  it('erro não fica em cache', async () => {
    const cache = criarCache()
    let tentativas = 0
    const buscar = async () => {
      tentativas += 1
      if (tentativas === 1) throw new Error('falha temporária')
      return 'ok'
    }
    await assert.rejects(cache.obter('chave', 1_000, buscar))
    assert.equal(await cache.obter('chave', 1_000, buscar), 'ok')
  })

  it('invalidar por prefixo derruba só as chaves afetadas', async () => {
    const cache = criarCache()
    let buscas = 0
    const buscar = async () => {
      buscas += 1
      return buscas
    }
    await cache.obter('catalogo:servicos:ativos', 1_000, buscar)
    await cache.obter('disponibilidade:a:b:2026-12-12', 1_000, buscar)
    cache.invalidar('catalogo:')
    assert.equal(await cache.obter('catalogo:servicos:ativos', 1_000, buscar), 3)
    assert.equal(await cache.obter('disponibilidade:a:b:2026-12-12', 1_000, buscar), 2)
  })
})
