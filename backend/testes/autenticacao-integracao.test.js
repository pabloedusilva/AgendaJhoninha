/**
 * Testes de integração da autenticação contra PostgreSQL REAL.
 *
 * Só rodam quando AUTENTICACAO_TESTE_INTEGRACAO=1 e DATABASE_URL
 * aponta para um banco descartável de teste (nunca produção):
 *
 *   AUTENTICACAO_TESTE_INTEGRACAO=1 \
 *   DATABASE_URL=postgresql://teste:teste@localhost:55432/agenda_teste \
 *   JWT_SECRET=<segredo de teste com 32+ caracteres> \
 *   node --test testes/autenticacao-integracao.test.js
 *
 * Cobrem login, rotação, famílias isoladas, detecção de reuso,
 * troca de senha/usuário preservando a sessão atual e, o mais
 * importante, a CONCORRÊNCIA com transações e bloqueios reais do
 * PostgreSQL (nada de mock de bloqueio): renovações simultâneas,
 * logout simultâneo à renovação e troca de senha simultânea.
 */
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import bcrypt from 'bcryptjs'
import { pool, consultar } from '../src/database/conexao.js'
import {
  login,
  logout,
  renovarSessao,
  trocarSenha,
  trocarUsuario,
  verificarAccessToken,
} from '../src/modulos/autenticacao/autenticacao.servico.js'
import { exigirAdmin } from '../src/middlewares/autenticacao.js'
import { criarApp } from '../src/app.js'

const INTEGRACAO = process.env.AUTENTICACAO_TESTE_INTEGRACAO === '1'
const SENHA = 'senha-de-teste-2026'
let administradorId

async function aplicarMigrations() {
  const pasta = join(dirname(fileURLToPath(import.meta.url)), '../src/database/migrations')
  const arquivos = (await readdir(pasta)).filter((nome) => nome.endsWith('.sql')).sort()
  for (const arquivo of arquivos) {
    await pool.query(await readFile(join(pasta, arquivo), 'utf8'))
  }
}

async function limpar() {
  await consultar(
    'TRUNCATE sessoes_refresh, familias_sessao, administradores RESTART IDENTITY CASCADE',
  )
  const { rows } = await consultar(
    `INSERT INTO administradores (nome, usuario, senha_hash)
     VALUES ('Admin Teste', 'jhoninha', $1) RETURNING id`,
    [await bcrypt.hash(SENHA, 12)],
  )
  administradorId = rows[0].id
}

const rejeita401 = (promessa) =>
  assert.rejects(promessa, (erro) => erro.status === 401)

describe(
  'autenticação integrada (PostgreSQL real)',
  { skip: INTEGRACAO ? false : 'defina AUTENTICACAO_TESTE_INTEGRACAO=1 com banco descartável' },
  () => {
    before(async () => {
      await aplicarMigrations()
      // Migrations idempotentes: segunda passada não pode quebrar.
      await aplicarMigrations()
    })

    after(async () => {
      await pool.end()
    })

    it('login válido, senha errada, usuário inexistente e inativo: erro genérico', async () => {
      await limpar()
      const sessao = await login('JHONINHA', SENHA, { manterConectado: true })
      assert.ok(sessao.accessToken)
      assert.ok(sessao.refreshToken)
      assert.equal(sessao.persistente, true)
      const claims = verificarAccessToken(sessao.accessToken)
      assert.equal(claims.sub, administradorId)
      assert.ok(claims.sid)

      await rejeita401(login('jhoninha', 'senha-errada-2026'))
      await rejeita401(login('nao-existe', SENHA))
      await consultar('UPDATE administradores SET ativo = false WHERE id = $1', [administradorId])
      await rejeita401(login('jhoninha', SENHA))
      // E a sessão já emitida também cai com o admin inativo.
      await rejeita401(renovarSessao(sessao.refreshToken))
    })

    it('rotação: token novo a cada uso, prazo absoluto preservado', async () => {
      await limpar()
      const primeira = await login('jhoninha', SENHA, { manterConectado: false })
      const segunda = await renovarSessao(primeira.refreshToken)
      assert.notEqual(segunda.refreshToken, primeira.refreshToken)
      assert.equal(
        new Date(segunda.expiraEm).getTime(),
        new Date(primeira.expiraEm).getTime(),
      )
      assert.equal(segunda.persistente, false)
      const terceira = await renovarSessao(segunda.refreshToken)
      assert.ok(terceira.accessToken)
    })

    it('requisição duplicada na janela recebe o MESMO sucessor', async () => {
      await limpar()
      const primeira = await login('jhoninha', SENHA, { manterConectado: true })
      const segunda = await renovarSessao(primeira.refreshToken)
      // Aba atrasada apresenta o token anterior: mesmo cookie novo.
      const duplicada = await renovarSessao(primeira.refreshToken)
      assert.equal(duplicada.refreshToken, segunda.refreshToken)
      // E o sucessor continua válido depois disso.
      const terceira = await renovarSessao(segunda.refreshToken)
      assert.ok(terceira.refreshToken)
    })

    it('três renovações simultâneas com o mesmo token: um sucessor só', async () => {
      await limpar()
      const primeira = await login('jhoninha', SENHA, { manterConectado: true })
      const resultados = await Promise.all([
        renovarSessao(primeira.refreshToken),
        renovarSessao(primeira.refreshToken),
        renovarSessao(primeira.refreshToken),
      ])
      const tokens = new Set(resultados.map((r) => r.refreshToken))
      assert.equal(tokens.size, 1)
      const { rows } = await consultar(
        'SELECT count(*)::int AS ativas FROM sessoes_refresh WHERE revogada_em IS NULL',
      )
      assert.equal(rows[0].ativas, 1)
      const seguinte = await renovarSessao(resultados[0].refreshToken)
      assert.ok(seguinte.accessToken)
    })

    it('logout encerra a família: nem o token atual nem o anterior renovam', async () => {
      await limpar()
      const primeira = await login('jhoninha', SENHA, { manterConectado: true })
      const segunda = await renovarSessao(primeira.refreshToken)
      await logout(segunda.refreshToken)
      await rejeita401(renovarSessao(segunda.refreshToken))
      await rejeita401(renovarSessao(primeira.refreshToken))
      // Outra família (outro aparelho) não é afetada pelo logout.
      const outroAparelho = await login('jhoninha', SENHA, { manterConectado: true })
      assert.ok((await renovarSessao(outroAparelho.refreshToken)).accessToken)
    })

    it('família encerrada não ressuscita pela existência de outra ativa', async () => {
      await limpar()
      const aparelhoA = await login('jhoninha', SENHA, { manterConectado: true })
      const aparelhoB = await login('jhoninha', SENHA, { manterConectado: true })
      const rotacionadaA = await renovarSessao(aparelhoA.refreshToken)
      await logout(rotacionadaA.refreshToken)
      // B continua ativa; mesmo assim o token anterior de A, dentro
      // da janela de tolerância, não pode renovar.
      await rejeita401(renovarSessao(aparelhoA.refreshToken))
      assert.ok((await renovarSessao(aparelhoB.refreshToken)).accessToken)
    })

    it('logout simultâneo à renovação: nenhum token sobra ativo', async () => {
      await limpar()
      const primeira = await login('jhoninha', SENHA, { manterConectado: true })
      const [renovacao] = await Promise.allSettled([
        renovarSessao(primeira.refreshToken),
        logout(primeira.refreshToken),
      ])
      // Se a renovação venceu a corrida, o logout encerrou também
      // o sucessor dela; se perdeu, já falhou. Nos dois casos,
      // nenhum token da família renova depois.
      if (renovacao.status === 'fulfilled') {
        await rejeita401(renovarSessao(renovacao.value.refreshToken))
      }
      await rejeita401(renovarSessao(primeira.refreshToken))
      const { rows } = await consultar(
        'SELECT count(*)::int AS ativas FROM sessoes_refresh WHERE revogada_em IS NULL',
      )
      assert.equal(rows[0].ativas, 0)
    })

    it('reuso de token revogado fora da janela encerra a família', async () => {
      await limpar()
      const primeira = await login('jhoninha', SENHA, { manterConectado: true })
      const segunda = await renovarSessao(primeira.refreshToken)
      // Simula a janela de 30s já vencida para o token anterior.
      await consultar(
        `UPDATE sessoes_refresh
            SET revogada_em = now() - INTERVAL '2 minutes',
                sucessor_expira_em = now() - INTERVAL '90 seconds'
          WHERE sucessor_token_cifrado IS NOT NULL`,
      )
      await rejeita401(renovarSessao(primeira.refreshToken))
      // Detecção de reuso: nem o sucessor legítimo renova mais.
      await rejeita401(renovarSessao(segunda.refreshToken))
    })

    it('token expirado, inexistente e malformado são recusados', async () => {
      await limpar()
      const sessao = await login('jhoninha', SENHA, { manterConectado: true })
      await consultar(
        `UPDATE familias_sessao SET expira_em = now() - INTERVAL '1 minute'`,
      )
      await consultar(
        `UPDATE sessoes_refresh SET expira_em = now() - INTERVAL '1 minute'`,
      )
      await rejeita401(renovarSessao(sessao.refreshToken))
      await rejeita401(renovarSessao('A'.repeat(64)))
      await rejeita401(renovarSessao('token-curto'))
      await rejeita401(renovarSessao(undefined))
    })

    it('troca de senha: atual mantida, outras famílias encerradas, access antigo cai', async () => {
      await limpar()
      const atual = await login('jhoninha', SENHA, { manterConectado: true })
      const outroAparelho = await login('jhoninha', SENHA, { manterConectado: true })

      // Senha atual errada: erro claro, nada muda.
      await assert.rejects(
        trocarSenha(administradorId, 'errada-2026', 'nova-senha-2027', atual.refreshToken),
        (erro) => erro.codigo === 'senha_atual_incorreta',
      )
      assert.ok((await renovarSessao(outroAparelho.refreshToken)).accessToken)

      const renovadoOutro = await renovarSessao(
        (await login('jhoninha', SENHA, { manterConectado: true })).refreshToken,
      )
      const depois = await trocarSenha(
        administradorId,
        SENHA,
        'nova-senha-2027',
        atual.refreshToken,
      )
      // Sessão atual segue válida com token novo da mesma família.
      assert.ok((await renovarSessao(depois.refreshToken)).accessToken)
      // Outras famílias encerradas.
      await rejeita401(renovarSessao(renovadoOutro.refreshToken))
      // Access token emitido antes da troca não passa no middleware.
      const erroMiddleware = await new Promise((resolver) => {
        exigirAdmin(
          { get: (nome) => (nome === 'authorization' ? `Bearer ${atual.accessToken}` : undefined) },
          {},
          (erro) => resolver(erro ?? null),
        )
      })
      assert.equal(erroMiddleware?.status, 401)
      // Login com a senha nova funciona; com a antiga, não.
      assert.ok((await login('jhoninha', 'nova-senha-2027')).accessToken)
      await rejeita401(login('jhoninha', SENHA))
    })

    it('troca de senha sem refresh válido não altera nada nem cria sessão', async () => {
      await limpar()
      const atual = await login('jhoninha', SENHA, { manterConectado: true })
      const outro = await login('jhoninha', SENHA, { manterConectado: true })
      await rejeita401(
        trocarSenha(administradorId, SENHA, 'nova-senha-2027', undefined),
      )
      await rejeita401(
        trocarSenha(administradorId, SENHA, 'nova-senha-2027', 'B'.repeat(64)),
      )
      // Refresh de OUTRA família também não preserva esta operação
      // se ele já foi encerrado; e nada foi revogado no caminho.
      await logout(outro.refreshToken)
      await rejeita401(
        trocarSenha(administradorId, SENHA, 'nova-senha-2027', outro.refreshToken),
      )
      // Senha continua a antiga e a sessão atual continua válida.
      assert.ok((await login('jhoninha', SENHA)).accessToken)
      assert.ok((await renovarSessao(atual.refreshToken)).accessToken)
    })

    it('troca de usuário: preserva a sessão, revoga as outras, duplicado dá conflito', async () => {
      await limpar()
      await consultar(
        `INSERT INTO administradores (nome, usuario, senha_hash)
         VALUES ('Outro', 'ocupado', $1)`,
        [await bcrypt.hash(SENHA, 12)],
      )
      const atual = await login('jhoninha', SENHA, { manterConectado: true })
      const outro = await login('jhoninha', SENHA, { manterConectado: true })
      await assert.rejects(
        trocarUsuario(administradorId, 'OCUPADO', SENHA, atual.refreshToken),
        (erro) => erro.status === 409,
      )
      const depois = await trocarUsuario(
        administradorId,
        'Jhoninha.Corte',
        SENHA,
        atual.refreshToken,
      )
      assert.equal(depois.administrador.usuario, 'jhoninha.corte')
      assert.ok((await renovarSessao(depois.refreshToken)).accessToken)
      await rejeita401(renovarSessao(outro.refreshToken))
      assert.ok((await login('jhoninha.corte', SENHA)).accessToken)
    })

    it('troca de senha simultânea à renovação de outra família', async () => {
      await limpar()
      const atual = await login('jhoninha', SENHA, { manterConectado: true })
      const outro = await login('jhoninha', SENHA, { manterConectado: true })
      const [troca, renovacaoOutro] = await Promise.allSettled([
        trocarSenha(administradorId, SENHA, 'nova-senha-2027', atual.refreshToken),
        renovarSessao(outro.refreshToken),
      ])
      assert.equal(troca.status, 'fulfilled')
      // Se a renovação do outro aparelho venceu a corrida, o token
      // que ela emitiu foi encerrado pela troca; se perdeu, falhou.
      if (renovacaoOutro.status === 'fulfilled') {
        await rejeita401(renovarSessao(renovacaoOutro.value.refreshToken))
      }
      await rejeita401(renovarSessao(outro.refreshToken))
      assert.ok((await renovarSessao(troca.value.refreshToken)).accessToken)
    })

    it('HTTP: Origin obrigatória, cookie httpOnly, CORS e fluxo completo', async () => {
      await limpar()
      const servidor = criarApp().listen(0)
      const base = `http://127.0.0.1:${servidor.address().port}`
      const origem = 'http://localhost:5173'
      try {
        const corpo = JSON.stringify({ usuario: 'jhoninha', senha: SENHA, manterConectado: true })
        // Sem Origin e com Origin desconhecida: 403, sem CORS.
        for (const cabecalhos of [
          { 'Content-Type': 'application/json' },
          { 'Content-Type': 'application/json', Origin: 'https://malicioso.example' },
        ]) {
          const resposta = await fetch(`${base}/api/admin/autenticacao/login`, {
            method: 'POST',
            headers: cabecalhos,
            body: corpo,
          })
          assert.equal(resposta.status, 403)
          assert.equal(resposta.headers.get('access-control-allow-origin'), null)
        }
        // Login legítimo do painel.
        const loginHttp = await fetch(`${base}/api/admin/autenticacao/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: origem },
          body: corpo,
        })
        assert.equal(loginHttp.status, 200)
        assert.equal(loginHttp.headers.get('access-control-allow-origin'), origem)
        assert.equal(loginHttp.headers.get('access-control-allow-credentials'), 'true')
        const cookie = loginHttp.headers.get('set-cookie')
        assert.match(cookie, /agenda_refresh=/)
        assert.match(cookie, /HttpOnly/i)
        assert.match(cookie, /Path=\/api\/admin\/autenticacao/)
        const { accessToken } = await loginHttp.json()

        const eu = await fetch(`${base}/api/admin/autenticacao/eu`, {
          headers: { Authorization: `Bearer ${accessToken}`, Origin: origem },
        })
        assert.equal(eu.status, 200)

        // F5: renovar pelo cookie, sem access token.
        const renovar = await fetch(`${base}/api/admin/autenticacao/renovar`, {
          method: 'POST',
          headers: { Origin: origem, Cookie: cookie.split(';')[0] },
        })
        assert.equal(renovar.status, 200)
        const cookieNovo = renovar.headers.get('set-cookie').split(';')[0]
        const { accessToken: accessNovo } = await renovar.json()

        const logoutHttp = await fetch(`${base}/api/admin/autenticacao/logout`, {
          method: 'POST',
          headers: { Origin: origem, Cookie: cookieNovo },
        })
        assert.equal(logoutHttp.status, 204)

        // Depois do logout, access e refresh estão mortos.
        const euDepois = await fetch(`${base}/api/admin/autenticacao/eu`, {
          headers: { Authorization: `Bearer ${accessNovo}`, Origin: origem },
        })
        assert.equal(euDepois.status, 401)
        const renovarDepois = await fetch(`${base}/api/admin/autenticacao/renovar`, {
          method: 'POST',
          headers: { Origin: origem, Cookie: cookieNovo },
        })
        assert.equal(renovarDepois.status, 401)
      } finally {
        servidor.close()
      }
    })

    it('logout revoga o access token imediatamente no middleware', async () => {
      await limpar()
      const sessao = await login('jhoninha', SENHA, { manterConectado: true })
      const chamar = () =>
        new Promise((resolver) => {
          const requisicao = {
            get: (nome) =>
              nome === 'authorization' ? `Bearer ${sessao.accessToken}` : undefined,
          }
          exigirAdmin(requisicao, {}, (erro) => resolver(erro ?? requisicao.administrador))
        })
      assert.equal((await chamar()).usuario, 'jhoninha')
      await logout(sessao.refreshToken)
      assert.equal((await chamar())?.status, 401)
    })
  },
)
