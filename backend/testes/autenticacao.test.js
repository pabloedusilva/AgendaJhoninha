/**
 * Testes da sessão persistente e das validações de Minha conta.
 * Não dependem do banco: cobrem as regras puras (cookie, prazos)
 * e os esquemas zod das rotas de autenticação.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'
import {
  cifrarSucessor,
  decifrarSucessor,
  emitirAccessToken,
  expiracaoNovaSessao,
  opcoesCookieRefresh,
  verificarAccessToken,
} from '../src/modulos/autenticacao/autenticacao.servico.js'
import { exigirOrigemPermitida, origemPermitida } from '../src/middlewares/seguranca.js'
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


describe('access token JWT', () => {
  const administrador = {
    id: randomUUID(),
    usuario: 'jhoninha',
    papel: 'admin',
    versao_token: 3,
  }
  const familiaId = randomUUID()

  it('emite HS256 com issuer, audience, sub, sid e versao_token', () => {
    const token = emitirAccessToken(administrador, familiaId)
    const dados = verificarAccessToken(token)
    assert.equal(dados.sub, administrador.id)
    assert.equal(dados.sid, familiaId)
    assert.equal(dados.versao_token, 3)
    assert.equal(dados.iss, 'agenda-jhoninha')
    assert.equal(dados.aud, 'agenda-jhoninha-admin')
    assert.ok(dados.exp - dados.iat <= 15 * 60)
  })

  it('rejeita assinatura inválida, expirado, issuer e audience errados', () => {
    const base = {
      sub: administrador.id,
      usuario: 'jhoninha',
      papel: 'admin',
      sid: familiaId,
      versao_token: 3,
    }
    const opcoes = {
      algorithm: 'HS256',
      expiresIn: '15m',
      issuer: 'agenda-jhoninha',
      audience: 'agenda-jhoninha-admin',
    }
    const casos = [
      jwt.sign(base, 'segredo-errado-com-mais-de-32-caracteres', opcoes),
      jwt.sign(base, process.env.JWT_SECRET, { ...opcoes, expiresIn: '-1s' }),
      jwt.sign(base, process.env.JWT_SECRET, { ...opcoes, issuer: 'outro-emissor' }),
      jwt.sign(base, process.env.JWT_SECRET, { ...opcoes, audience: 'outro-publico' }),
      // Sem sid/versao_token (formato antigo): não vale mais.
      jwt.sign(
        { sub: administrador.id, usuario: 'jhoninha', papel: 'admin' },
        process.env.JWT_SECRET,
        opcoes,
      ),
      jwt.sign({ ...base, papel: 'cliente' }, process.env.JWT_SECRET, opcoes),
      jwt.sign({ ...base, sub: 'nao-e-uuid' }, process.env.JWT_SECRET, opcoes),
      'token.malformado',
      '',
    ]
    for (const token of casos) {
      assert.throws(
        () => verificarAccessToken(token),
        (erro) => erro.status === 401,
      )
    }
  })
})

describe('sucessor cifrado da rotação', () => {
  it('cifra com AES-GCM vinculado à família e nunca guarda o token puro', () => {
    const familiaId = randomUUID()
    const token = 'A'.repeat(64)
    const cifrado = cifrarSucessor(token, familiaId)
    assert.ok(!cifrado.includes(token))
    assert.equal(decifrarSucessor(cifrado, familiaId), token)
    // Outra família (outro AAD) ou texto adulterado: não decifra.
    assert.equal(decifrarSucessor(cifrado, randomUUID()), null)
    assert.equal(decifrarSucessor(`${cifrado}x`, familiaId), null)
    assert.equal(decifrarSucessor('lixo', familiaId), null)
  })
})

describe('Origin obrigatória nas rotas de cookie (CSRF)', () => {
  const chamar = (origem) =>
    new Promise((resolver) => {
      exigirOrigemPermitida(
        {
          method: 'POST',
          path: '/api/admin/autenticacao/renovar',
          get: (nome) => (nome === 'origin' ? origem : undefined),
        },
        {},
        (erro) => resolver(erro ?? null),
      )
    })

  it('aceita só origem da allowlist; ausente ou desconhecida dá 403', async () => {
    assert.equal(origemPermitida('http://localhost:5173'), true)
    assert.equal(await chamar('http://localhost:5173'), null)
    assert.equal((await chamar('https://site-malicioso.example'))?.status, 403)
    assert.equal((await chamar(undefined))?.status, 403)
    assert.equal((await chamar('http://localhost:5173/caminho'))?.status, 403)
  })
})
