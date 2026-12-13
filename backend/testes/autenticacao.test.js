/**
 * Testes da sessão persistente e das validações de Minha conta.
 * Não dependem do banco: cobrem as regras puras (cookie, prazos)
 * e os esquemas zod das rotas de autenticação.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  expiracaoNovaSessao,
  opcoesCookieRefresh,
} from '../src/modulos/autenticacao/autenticacao.servico.js'
import {
  esquemaLogin,
  esquemaTrocarSenha,
  esquemaTrocarUsuario,
} from '../src/rotas/validacoes.js'
import { pool } from '../src/database/conexao.js'

after(async () => {
  await pool.end()
})

describe('sessão persistente ("manter conectado")', () => {
  it('cookie persistente é httpOnly e dura até o prazo absoluto', () => {
    const expiraEm = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    const opcoes = opcoesCookieRefresh({ persistente: true, expiraEm })
    assert.equal(opcoes.httpOnly, true)
    assert.equal(opcoes.path, '/api/admin/autenticacao')
    assert.ok(opcoes.maxAge > 29 * 24 * 60 * 60 * 1000)
    assert.ok(opcoes.maxAge <= 30 * 24 * 60 * 60 * 1000)
  })

  it('requisição HTTPS gera cookie cross-site mesmo sem NODE_ENV=production', () => {
    // Sem isso, faltar NODE_ENV no Render faria o cookie nascer Lax
    // sem Secure e o navegador nunca o enviaria no F5 cross-site.
    const opcoes = opcoesCookieRefresh({ persistente: true, requisicaoSegura: true })
    assert.equal(opcoes.secure, true)
    assert.equal(opcoes.sameSite, 'none')
    assert.equal(opcoes.partitioned, true)
    assert.equal(opcoes.httpOnly, true)
  })

  it('sem manter conectado, o cookie é de sessão (sem maxAge)', () => {
    const opcoes = opcoesCookieRefresh({ persistente: false })
    assert.equal(opcoes.httpOnly, true)
    assert.equal(opcoes.maxAge, undefined)
  })

  it('prazos: 30 dias mantendo conectado, 12 horas sem manter', () => {
    const agora = Date.now()
    const longa = expiracaoNovaSessao(true, agora).getTime() - agora
    const curta = expiracaoNovaSessao(false, agora).getTime() - agora
    assert.equal(longa, 30 * 24 * 60 * 60 * 1000)
    assert.equal(curta, 12 * 60 * 60 * 1000)
  })
})

describe('validações de Minha conta e login', () => {
  it('login aceita manterConectado e assume falso sem a opção', () => {
    assert.equal(
      esquemaLogin.parse({ usuario: 'jhoninha', senha: 'x', manterConectado: true })
        .manterConectado,
      true,
    )
    assert.equal(
      esquemaLogin.parse({ usuario: 'jhoninha', senha: 'x' }).manterConectado,
      false,
    )
  })

  it('nova senha exige 10+ caracteres, letra e número', () => {
    assert.throws(() =>
      esquemaTrocarSenha.parse({ senhaAtual: 'a', novaSenha: 'curta1' }),
    )
    assert.throws(() =>
      esquemaTrocarSenha.parse({ senhaAtual: 'a', novaSenha: 'somenteletras' }),
    )
    assert.throws(() =>
      esquemaTrocarSenha.parse({ senhaAtual: 'a', novaSenha: '12345678901' }),
    )
    const ok = esquemaTrocarSenha.parse({
      senhaAtual: 'a',
      novaSenha: 'senha-forte-2026',
    })
    assert.equal(ok.novaSenha, 'senha-forte-2026')
  })

  it('novo usuário aceita apenas o formato seguro', () => {
    const ok = esquemaTrocarUsuario.parse({
      novoUsuario: 'jhoninha.corte_1',
      senhaAtual: 'x',
    })
    assert.equal(ok.novoUsuario, 'jhoninha.corte_1')
    for (const invalido of ['ab', 'com espaço', 'usuário', 'a'.repeat(31), '']) {
      assert.throws(
        () => esquemaTrocarUsuario.parse({ novoUsuario: invalido, senhaAtual: 'x' }),
        `deveria rejeitar: ${invalido}`,
      )
    }
    // Sem senha atual, não troca.
    assert.throws(() => esquemaTrocarUsuario.parse({ novoUsuario: 'valido' }))
  })
})
