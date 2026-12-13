/**
 * Autenticação do administrador.
 *
 * - Senha guardada apenas como hash bcrypt (custo 12);
 * - access token JWT curto (15 min) enviado como Bearer;
 * - refresh token opaco em cookie httpOnly, com rotação a cada uso
 *   e somente o hash SHA-256 guardado no banco;
 * - mensagens de erro genéricas, sem revelar se o usuário existe;
 * - comparação de senha executada mesmo para usuário inexistente,
 *   para não vazar informação pelo tempo de resposta.
 */
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { createHash, randomBytes } from 'node:crypto'
import { ambiente } from '../../config/ambiente.js'
import { consultar, comTransacao } from '../../database/conexao.js'
import { naoAutorizado } from '../../utilitarios/erros.js'

export const NOME_COOKIE_REFRESH = 'agenda_refresh'

// Hash descartável para igualar o tempo de resposta do login.
const HASH_FALSO = bcrypt.hashSync('senha-descartavel-para-tempo-constante', 12)

const hashDoToken = (token) => createHash('sha256').update(token).digest('hex')

function emitirAccessToken(administrador) {
  return jwt.sign(
    { sub: administrador.id, usuario: administrador.usuario, papel: administrador.papel },
    ambiente.JWT_SECRET,
    { expiresIn: ambiente.JWT_EXPIRA_EM, issuer: 'agenda-jhoninha', audience: 'agenda-jhoninha-admin' },
  )
}

export function opcoesCookieRefresh() {
  return {
    httpOnly: true,
    secure: ambiente.producao,
    // Frontend e backend em domínios diferentes no Render exigem
    // SameSite=None; a defesa CSRF é a verificação de Origin.
    sameSite: ambiente.producao ? 'none' : 'lax',
    path: '/api/admin/autenticacao',
    maxAge: ambiente.REFRESH_TOKEN_DIAS * 24 * 60 * 60 * 1000,
  }
}

async function criarSessao(executor, administradorId) {
  const token = randomBytes(48).toString('base64url')
  const expiraEm = new Date(Date.now() + ambiente.REFRESH_TOKEN_DIAS * 24 * 60 * 60 * 1000)
  // Insere a sessão nova e, na mesma consulta, limpa as sessões
  // expiradas/revogadas antigas do admin: a tabela não cresce sem
  // limite e nenhuma consulta extra é necessária.
  await executor.query(
    `WITH nova AS (
       INSERT INTO sessoes_refresh (administrador_id, token_hash, expira_em)
       VALUES ($1, $2, $3) RETURNING id
     )
     DELETE FROM sessoes_refresh
      WHERE administrador_id = $1
        AND id NOT IN (SELECT id FROM nova)
        AND (expira_em <= now() OR revogada_em < now() - INTERVAL '30 days')`,
    [administradorId, hashDoToken(token), expiraEm],
  )
  return token
}

export async function login(usuario, senha) {
  const { rows } = await consultar(
    'SELECT id, nome, usuario, senha_hash, papel, ativo FROM administradores WHERE usuario = $1',
    [usuario],
  )
  const administrador = rows[0]
  const senhaConfere = await bcrypt.compare(senha, administrador?.senha_hash ?? HASH_FALSO)
  if (!administrador || !administrador.ativo || !senhaConfere) {
    throw naoAutorizado()
  }
  // Inserção única: sem transação, sem segurar conexão à toa.
  const refreshToken = await criarSessao({ query: consultar }, administrador.id)
  return {
    accessToken: emitirAccessToken(administrador),
    refreshToken,
    administrador: {
      id: administrador.id,
      nome: administrador.nome,
      usuario: administrador.usuario,
      papel: administrador.papel,
    },
  }
}

/** Rotaciona o refresh token: o antigo é revogado e um novo é emitido. */
export async function renovarSessao(refreshToken) {
  if (!refreshToken) throw naoAutorizado('Sessão expirada. Faça login novamente.')
  return comTransacao(async (cliente) => {
    const { rows } = await cliente.query(
      `SELECT s.id AS sessao_id, s.expira_em, s.revogada_em,
              a.id, a.nome, a.usuario, a.papel, a.ativo
         FROM sessoes_refresh s
         JOIN administradores a ON a.id = s.administrador_id
        WHERE s.token_hash = $1
        FOR UPDATE OF s`,
      [hashDoToken(refreshToken)],
    )
    const sessao = rows[0]
    if (!sessao || sessao.revogada_em || new Date(sessao.expira_em) <= new Date() || !sessao.ativo) {
      throw naoAutorizado('Sessão expirada. Faça login novamente.')
    }
    await cliente.query('UPDATE sessoes_refresh SET revogada_em = now() WHERE id = $1', [sessao.sessao_id])
    const novoRefreshToken = await criarSessao(cliente, sessao.id)
    return {
      accessToken: emitirAccessToken(sessao),
      refreshToken: novoRefreshToken,
      administrador: { id: sessao.id, nome: sessao.nome, usuario: sessao.usuario, papel: sessao.papel },
    }
  })
}

export async function logout(refreshToken) {
  if (!refreshToken) return
  await consultar(
    'UPDATE sessoes_refresh SET revogada_em = now() WHERE token_hash = $1 AND revogada_em IS NULL',
    [hashDoToken(refreshToken)],
  )
}

export async function trocarSenha(administradorId, senhaAtual, novaSenha) {
  const { rows } = await consultar('SELECT senha_hash FROM administradores WHERE id = $1', [administradorId])
  const administrador = rows[0]
  if (!administrador || !(await bcrypt.compare(senhaAtual, administrador.senha_hash))) {
    throw naoAutorizado('Senha atual incorreta.')
  }
  const novoHash = await bcrypt.hash(novaSenha, 12)
  await comTransacao(async (cliente) => {
    await cliente.query(
      'UPDATE administradores SET senha_hash = $1, atualizado_em = now() WHERE id = $2',
      [novoHash, administradorId],
    )
    // Trocar a senha encerra todas as outras sessões.
    await cliente.query(
      'UPDATE sessoes_refresh SET revogada_em = now() WHERE administrador_id = $1 AND revogada_em IS NULL',
      [administradorId],
    )
  })
}
