/**
 * Autenticação do administrador.
 *
 * - Senha guardada apenas como hash bcrypt (custo 12);
 * - access token JWT curto (15 min) enviado como Bearer e mantido
 *   somente em memória pelo painel;
 * - refresh token opaco em cookie httpOnly, com rotação a cada uso
 *   e somente o hash SHA-256 guardado no banco;
 * - "manter conectado": cookie persistente por até
 *   REFRESH_TOKEN_DIAS (padrão 30 dias, prazo absoluto desde o
 *   login). Sem a opção, o cookie é de sessão do navegador e a
 *   sessão no servidor expira em SESSAO_CURTA_HORAS (padrão 12h);
 * - cada login cria uma "família" de sessões: a rotação troca o
 *   token dentro da mesma família e do mesmo prazo absoluto, sem
 *   estender a validade a cada uso;
 * - tolerância curta (30s) para corrida de renovação: atualizar a
 *   página ou abrir duas abas pode apresentar o token recém-
 *   substituído; se a família ainda tem sessão ativa, emite um
 *   novo token em vez de deslogar. Logout e troca de senha/
 *   usuário revogam as demais famílias, então essa tolerância
 *   nunca ressuscita uma sessão encerrada de verdade;
 * - trocar senha ou usuário exige a senha atual, revoga as OUTRAS
 *   sessões e mantém a sessão atual válida (com rotação);
 * - mensagens de erro genéricas no login, sem revelar se o
 *   usuário existe; comparação de senha executada mesmo para
 *   usuário inexistente, para não vazar pelo tempo de resposta.
 */
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { ambiente } from '../../config/ambiente.js'
import { consultar, comTransacao } from '../../database/conexao.js'
import { ErroAplicacao, conflito, naoAutorizado, requisicaoInvalida } from '../../utilitarios/erros.js'

export const NOME_COOKIE_REFRESH = 'agenda_refresh'

// Janela para aceitar o token recém-substituído numa corrida de
// renovação (F5, duas abas). Curta de propósito.
export const TOLERANCIA_ROTACAO_MS = 30_000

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

/** Prazo absoluto de uma sessão nova, conforme "manter conectado". */
export function expiracaoNovaSessao(manterConectado, agora = Date.now()) {
  const duracaoMs = manterConectado
    ? ambiente.REFRESH_TOKEN_DIAS * 24 * 60 * 60 * 1000
    : ambiente.SESSAO_CURTA_HORAS * 60 * 60 * 1000
  return new Date(agora + duracaoMs)
}

/**
 * Opções do cookie de refresh.
 * Persistente: maxAge até o prazo absoluto da sessão.
 * Curta: sem maxAge (cookie de sessão, some ao fechar o navegador).
 */
export function opcoesCookieRefresh({ persistente = true, expiraEm = null, requisicaoSegura = false } = {}) {
  // HTTPS de verdade (Render atrás de proxy, com trust proxy) ou
  // produção declarada: cookie cross-site. Não depender só do
  // NODE_ENV: se ele faltar no painel do Render, um cookie Lax sem
  // Secure nunca seria enviado pelo navegador no fetch cross-site
  // e o F5 deslogaria mesmo com a sessão válida no banco.
  const crossSite = ambiente.producao || requisicaoSegura
  const opcoes = {
    httpOnly: true,
    secure: crossSite,
    // Frontend e backend em domínios diferentes no Render exigem
    // SameSite=None; a defesa CSRF é a verificação de Origin.
    // Partitioned (CHIPS) mantém o cookie utilizável mesmo com
    // cookies de terceiros bloqueados no navegador.
    sameSite: crossSite ? 'none' : 'lax',
    ...(crossSite ? { partitioned: true } : {}),
    path: '/api/admin/autenticacao',
  }
  if (persistente) {
    const restanteMs = expiraEm
      ? new Date(expiraEm).getTime() - Date.now()
      : ambiente.REFRESH_TOKEN_DIAS * 24 * 60 * 60 * 1000
    opcoes.maxAge = Math.max(0, restanteMs)
  }
  return opcoes
}

// A migration 004 adiciona familia_id/persistente/ultimo_uso_em.
// Se o deploy subir antes dela, a sessão NÃO pode quebrar com erro
// 500 (login e F5 cairiam): detecta o esquema uma vez, avisa no log
// e usa as colunas antigas até a migration rodar. A segurança não
// muda: token opaco no cookie httpOnly, só o hash no banco.
let esquemaNovoSessoes = null
let avisouEsquemaAntigo = false

async function esquemaSessoesAtualizado() {
  if (esquemaNovoSessoes !== null) return esquemaNovoSessoes
  try {
    const { rows } = await consultar(
      `SELECT count(*)::int AS total FROM information_schema.columns
        WHERE table_name = 'sessoes_refresh'
          AND column_name IN ('familia_id', 'persistente', 'ultimo_uso_em')`,
    )
    esquemaNovoSessoes = rows[0]?.total === 3
  } catch {
    // Sem conseguir conferir, assume o esquema novo e deixa o erro
    // real aparecer na consulta da sessão, sem mascarar falha.
    return true
  }
  if (!esquemaNovoSessoes && !avisouEsquemaAntigo) {
    avisouEsquemaAntigo = true
    console.warn(
      '[autenticacao] Migration 004 ainda não aplicada no banco: ' +
        'sessão funcionando no esquema antigo. Rode "npm run migrar" no backend.',
    )
  }
  return esquemaNovoSessoes
}

async function criarSessao(executor, administradorId, { persistente, expiraEm, familiaId }) {
  const token = randomBytes(48).toString('base64url')
  // Insere a sessão nova e, na mesma consulta, limpa as sessões
  // expiradas/revogadas antigas do admin: a tabela não cresce sem
  // limite e nenhuma consulta extra é necessária.
  if (await esquemaSessoesAtualizado()) {
    await executor.query(
      `WITH nova AS (
         INSERT INTO sessoes_refresh
           (administrador_id, token_hash, expira_em, persistente, familia_id, ultimo_uso_em)
         VALUES ($1, $2, $3, $4, $5, now()) RETURNING id
       )
       DELETE FROM sessoes_refresh
        WHERE administrador_id = $1
          AND id NOT IN (SELECT id FROM nova)
          AND (expira_em <= now() OR revogada_em < now() - INTERVAL '30 days')`,
      [administradorId, hashDoToken(token), expiraEm, persistente, familiaId],
    )
  } else {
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
  }
  return token
}

function montarSessao(administrador, refreshToken, persistente, expiraEm) {
  return {
    accessToken: emitirAccessToken(administrador),
    refreshToken,
    persistente,
    expiraEm,
    administrador: {
      id: administrador.id,
      nome: administrador.nome,
      usuario: administrador.usuario,
      papel: administrador.papel,
    },
  }
}

export async function login(usuario, senha, { manterConectado = false } = {}) {
  const { rows } = await consultar(
    `SELECT id, nome, usuario, senha_hash, papel, ativo
       FROM administradores
      WHERE lower(usuario) = lower($1)`,
    [usuario],
  )
  const administrador = rows[0]
  const senhaConfere = await bcrypt.compare(senha, administrador?.senha_hash ?? HASH_FALSO)
  if (!administrador || !administrador.ativo || !senhaConfere) {
    throw naoAutorizado()
  }
  const expiraEm = expiracaoNovaSessao(manterConectado)
  const refreshToken = await criarSessao({ query: consultar }, administrador.id, {
    persistente: manterConectado,
    expiraEm,
    familiaId: randomUUID(),
  })
  return montarSessao(administrador, refreshToken, manterConectado, expiraEm)
}

/** Rotaciona o refresh token: o antigo é revogado e um novo é emitido. */
export async function renovarSessao(refreshToken) {
  if (!refreshToken) throw naoAutorizado('Sessão expirada. Faça login novamente.')
  const esquemaNovo = await esquemaSessoesAtualizado()
  return comTransacao(async (cliente) => {
    const { rows } = await cliente.query(
      esquemaNovo
        ? `SELECT s.id AS sessao_id, s.expira_em, s.revogada_em,
                  s.persistente, s.familia_id,
                  a.id, a.nome, a.usuario, a.papel, a.ativo
             FROM sessoes_refresh s
             JOIN administradores a ON a.id = s.administrador_id
            WHERE s.token_hash = $1
            FOR UPDATE OF s`
        : // Esquema antigo (sem migration 004): sem família nem
          // flag de persistência; o prazo absoluto continua valendo
          // e a persistência é deduzida dele mais abaixo.
          `SELECT s.id AS sessao_id, s.expira_em, s.revogada_em,
                  a.id, a.nome, a.usuario, a.papel, a.ativo
             FROM sessoes_refresh s
             JOIN administradores a ON a.id = s.administrador_id
            WHERE s.token_hash = $1
            FOR UPDATE OF s`,
      [hashDoToken(refreshToken)],
    )
    const sessao = rows[0]
    const expirada = !sessao || new Date(sessao.expira_em) <= new Date() || !sessao.ativo
    if (expirada) throw naoAutorizado('Sessão expirada. Faça login novamente.')

    if (!esquemaNovo) {
      // Sem família, a tolerância de corrida é: token substituído
      // há poucos segundos e ainda dentro do prazo absoluto.
      sessao.familia_id = null
      sessao.persistente =
        new Date(sessao.expira_em).getTime() - Date.now() >
        ambiente.SESSAO_CURTA_HORAS * 60 * 60 * 1000
    }

    if (sessao.revogada_em) {
      // Corrida de renovação: o token foi substituído há poucos
      // segundos e a família continua ativa (outra aba/F5 venceu a
      // corrida). Emite um token novo da mesma família em vez de
      // deslogar. Se a família foi encerrada (logout, troca de
      // senha/usuário), não há sessão ativa e a renovação falha.
      const revogadaHaMs = Date.now() - new Date(sessao.revogada_em).getTime()
      if (revogadaHaMs > TOLERANCIA_ROTACAO_MS) {
        throw naoAutorizado('Sessão expirada. Faça login novamente.')
      }
      if (esquemaNovo) {
        const { rows: ativas } = await cliente.query(
          `SELECT id FROM sessoes_refresh
            WHERE familia_id = $1 AND revogada_em IS NULL AND expira_em > now()
            FOR UPDATE`,
          [sessao.familia_id],
        )
        if (ativas.length === 0) {
          throw naoAutorizado('Sessão expirada. Faça login novamente.')
        }
        await cliente.query(
          'UPDATE sessoes_refresh SET revogada_em = now() WHERE familia_id = $1 AND revogada_em IS NULL',
          [sessao.familia_id],
        )
      } else {
        // Esquema antigo: só tolera a corrida se ainda existe
        // sessão ativa do admin (a que venceu a corrida). Após
        // logout/troca de senha todas são revogadas e o 401 é
        // definitivo, sem ressurreição.
        const { rows: ativas } = await cliente.query(
          `SELECT id FROM sessoes_refresh
            WHERE administrador_id = $1 AND revogada_em IS NULL AND expira_em > now()
            FOR UPDATE`,
          [sessao.id],
        )
        if (ativas.length === 0) {
          throw naoAutorizado('Sessão expirada. Faça login novamente.')
        }
      }
    } else {
      await cliente.query('UPDATE sessoes_refresh SET revogada_em = now() WHERE id = $1', [
        sessao.sessao_id,
      ])
    }

    const novoRefreshToken = await criarSessao(cliente, sessao.id, {
      persistente: sessao.persistente,
      expiraEm: sessao.expira_em,
      familiaId: sessao.familia_id,
    })
    return montarSessao(sessao, novoRefreshToken, sessao.persistente, sessao.expira_em)
  })
}

export async function logout(refreshToken) {
  if (!refreshToken) return
  if (await esquemaSessoesAtualizado()) {
    // Revoga a família inteira: nenhum token dela renova depois,
    // nem dentro da tolerância de corrida.
    await consultar(
      `UPDATE sessoes_refresh SET revogada_em = now()
        WHERE revogada_em IS NULL
          AND familia_id = (
            SELECT familia_id FROM sessoes_refresh WHERE token_hash = $1
          )`,
      [hashDoToken(refreshToken)],
    )
  } else {
    // Sem família (migration 004 pendente), revoga todas as
    // sessões ativas do admin: senão a tolerância de corrida
    // ressuscitaria a sessão logo após o logout.
    await consultar(
      `UPDATE sessoes_refresh SET revogada_em = now()
        WHERE revogada_em IS NULL
          AND administrador_id = (
            SELECT administrador_id FROM sessoes_refresh WHERE token_hash = $1
          )`,
      [hashDoToken(refreshToken)],
    )
  }
}

const erroSenhaAtual = () =>
  new ErroAplicacao(401, 'senha_atual_incorreta', 'Senha atual incorreta.')

async function buscarAdministradorParaConta(cliente, administradorId) {
  const { rows } = await cliente.query(
    'SELECT id, nome, usuario, senha_hash, papel, ativo FROM administradores WHERE id = $1 FOR UPDATE',
    [administradorId],
  )
  return rows[0]
}

async function confirmarSenhaAtual(administrador, senhaAtual) {
  if (!administrador || !administrador.ativo) throw naoAutorizado()
  if (!(await bcrypt.compare(senhaAtual, administrador.senha_hash))) {
    // Mesmo tratamento aprovado pelo Pablo: mensagem clara de
    // senha atual incorreta, sem encerrar a sessão.
    throw erroSenhaAtual()
  }
}

/**
 * Mantém a sessão atual válida após uma alteração sensível da
 * conta: revoga todas as OUTRAS famílias, rotaciona o token da
 * família atual (mesmo prazo e persistência) e emite access
 * token novo já com os dados atualizados.
 */
async function preservarSessaoAtual(cliente, administrador, refreshTokenAtual) {
  let familiaId = randomUUID()
  let persistente = false
  let expiraEm = expiracaoNovaSessao(false)

  if (refreshTokenAtual) {
    const esquemaNovo = await esquemaSessoesAtualizado()
    const { rows } = await cliente.query(
      esquemaNovo
        ? `SELECT familia_id, persistente, expira_em FROM sessoes_refresh
            WHERE token_hash = $1 AND administrador_id = $2
              AND revogada_em IS NULL AND expira_em > now()
            FOR UPDATE`
        : `SELECT expira_em FROM sessoes_refresh
            WHERE token_hash = $1 AND administrador_id = $2
              AND revogada_em IS NULL AND expira_em > now()
            FOR UPDATE`,
      [hashDoToken(refreshTokenAtual), administrador.id],
    )
    if (rows[0]) {
      familiaId = rows[0].familia_id ?? familiaId
      persistente =
        rows[0].persistente ??
        new Date(rows[0].expira_em).getTime() - Date.now() >
          ambiente.SESSAO_CURTA_HORAS * 60 * 60 * 1000
      expiraEm = rows[0].expira_em
    }
  }

  // Todas as outras sessões (outros aparelhos/famílias) caem; a
  // atual é substituída por um token novo da mesma família.
  await cliente.query(
    `UPDATE sessoes_refresh SET revogada_em = now()
      WHERE administrador_id = $1 AND revogada_em IS NULL`,
    [administrador.id],
  )
  const refreshToken = await criarSessao(cliente, administrador.id, {
    persistente,
    expiraEm,
    familiaId,
  })
  return montarSessao(administrador, refreshToken, persistente, expiraEm)
}

export async function trocarSenha(administradorId, senhaAtual, novaSenha, refreshTokenAtual) {
  if (novaSenha === senhaAtual) {
    throw requisicaoInvalida('A nova senha deve ser diferente da senha atual.')
  }
  const novoHash = await bcrypt.hash(novaSenha, 12)
  return comTransacao(async (cliente) => {
    const administrador = await buscarAdministradorParaConta(cliente, administradorId)
    await confirmarSenhaAtual(administrador, senhaAtual)
    await cliente.query(
      'UPDATE administradores SET senha_hash = $1, atualizado_em = now() WHERE id = $2',
      [novoHash, administradorId],
    )
    return preservarSessaoAtual(cliente, administrador, refreshTokenAtual)
  })
}

export async function trocarUsuario(administradorId, novoUsuario, senhaAtual, refreshTokenAtual) {
  const usuarioNormalizado = novoUsuario.trim().toLowerCase()
  return comTransacao(async (cliente) => {
    const administrador = await buscarAdministradorParaConta(cliente, administradorId)
    await confirmarSenhaAtual(administrador, senhaAtual)
    if (administrador.usuario.toLowerCase() === usuarioNormalizado) {
      throw requisicaoInvalida('Este já é o seu nome de usuário atual.')
    }
    let atualizado
    try {
      const { rows } = await cliente.query(
        `UPDATE administradores SET usuario = $1, atualizado_em = now()
          WHERE id = $2
          RETURNING id, nome, usuario, papel`,
        [usuarioNormalizado, administradorId],
      )
      atualizado = rows[0]
    } catch (erro) {
      // Unicidade garantida pelo banco (índice em lower(usuario)).
      if (erro?.code === '23505') {
        throw conflito('Este nome de usuário já está em uso. Escolha outro.')
      }
      throw erro
    }
    return preservarSessaoAtual(cliente, atualizado, refreshTokenAtual)
  })
}
