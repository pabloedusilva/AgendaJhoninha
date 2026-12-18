/**
 * Autenticação do administrador.
 *
 * Arquitetura de sessões (migration 006 obrigatória):
 * - senha guardada apenas como hash bcrypt (custo 12);
 * - access token JWT curto (15 min, HS256, issuer/audience fixos)
 *   enviado como Bearer e mantido somente em memória pelo painel.
 *   Carrega `sid` (família da sessão) e `versao_token`: o middleware
 *   confere os dois no banco (consulta indexada, com cache de poucos
 *   segundos e coalescência de chamadas simultâneas para a rajada da
 *   dashboard não virar dezenas de consultas nem estourar o pool do
 *   Supabase), então logout, troca de senha/usuário e desativação
 *   revogam o access token imediatamente — essas operações invalidam
 *   o cache na hora — sem esperar os 15 minutos;
 * - refresh token opaco (48 bytes aleatórios) em cookie httpOnly,
 *   com rotação a cada uso e somente o hash SHA-256 no banco;
 * - cada login cria uma FAMÍLIA de sessões (familias_sessao) com
 *   prazo absoluto e persistência próprios. "Manter conectado":
 *   até REFRESH_TOKEN_DIAS (padrão 30 dias). Sem a opção: cookie de
 *   sessão do navegador e prazo de SESSAO_CURTA_HORAS (padrão 12h).
 *   A rotação nunca estende o prazo absoluto;
 * - famílias são isoladas: logout encerra a família inteira de
 *   forma definitiva e nenhuma outra sessão do administrador pode
 *   justificar a renovação de um token revogado;
 * - concorrência (F5, duas abas, requisições duplicadas): todas as
 *   operações que alteram uma família seguem a mesma ordem de
 *   bloqueios em transação — administrador, família(s), sessões —
 *   para não haver deadlock nem token ativo após logout/troca de
 *   credenciais. A rotação é idempotente na janela de 30s: o token
 *   substituído guarda o sucessor cifrado (AES-256-GCM) só até o
 *   fim da janela, e requisições duplicadas recebem exatamente o
 *   mesmo cookie novo, sem rotações incompatíveis;
 * - reuso de token revogado fora dessa janela (ou sem sucessor
 *   válido) é tratado como possível roubo: a família inteira é
 *   encerrada e a renovação falha;
 * - trocar senha ou usuário exige a senha atual E um refresh token
 *   atual válido da sessão que será preservada. Sem isso, nada é
 *   alterado e nenhuma sessão nova é criada silenciosamente. Com
 *   isso, as outras famílias são encerradas, a atual é rotacionada
 *   (mesma família, mesmo prazo) e versao_token é incrementada;
 * - mensagens de erro genéricas no login, sem revelar se o usuário
 *   existe; comparação bcrypt executada mesmo para usuário
 *   inexistente, para não vazar pelo tempo de resposta.
 *
 * Se a migration 006 (que inclui a 004) estiver pendente, a
 * autenticação falha de forma controlada com 503 genérico e o
 * servidor não sobe: não existe fallback para o esquema antigo.
 */
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from 'node:crypto'
import { ambiente } from '../../config/ambiente.js'
import { consultar, comTransacao } from '../../database/conexao.js'
import { ErroAplicacao, conflito, naoAutorizado, requisicaoInvalida } from '../../utilitarios/erros.js'

export const NOME_COOKIE_REFRESH = 'agenda_refresh'

// Janela para requisições duplicadas apresentarem o token recém-
// substituído (F5, duas abas) e receberem o mesmo sucessor.
export const TOLERANCIA_ROTACAO_MS = 30_000

const EMISSOR_JWT = 'agenda-jhoninha'
const AUDIENCIA_JWT = 'agenda-jhoninha-admin'
const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FORMATO_REFRESH = /^[A-Za-z0-9_-]{43,128}$/

// Hash descartável para igualar o tempo de resposta do login.
const HASH_FALSO = bcrypt.hashSync('senha-descartavel-para-tempo-constante', 12)

const hashDoToken = (token) => createHash('sha256').update(token).digest('hex')

const erroSessaoExpirada = () => naoAutorizado('Sessão expirada. Faça login novamente.')
const erroServicoIndisponivel = () =>
  new ErroAplicacao(
    503,
    'servico_indisponivel',
    'Serviço indisponível no momento. Tente novamente em instantes.',
  )

// ---------------------------------------------------------------------
// Access token (JWT)
// ---------------------------------------------------------------------

export function emitirAccessToken(administrador, familiaId) {
  return jwt.sign(
    {
      sub: String(administrador.id),
      usuario: administrador.usuario,
      papel: administrador.papel,
      sid: familiaId,
      versao_token: Number(administrador.versao_token ?? 1),
    },
    ambiente.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: ambiente.JWT_EXPIRA_EM,
      issuer: EMISSOR_JWT,
      audience: AUDIENCIA_JWT,
      jwtid: randomUUID(),
    },
  )
}

/**
 * Valida assinatura, algoritmo, expiração, issuer, audience e o
 * formato das claims. Lança erro genérico para qualquer token
 * malformado ou com claims inválidas.
 */
export function verificarAccessToken(token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096) {
    throw erroSessaoExpirada()
  }
  let dados
  try {
    dados = jwt.verify(token, ambiente.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: EMISSOR_JWT,
      audience: AUDIENCIA_JWT,
    })
  } catch {
    throw erroSessaoExpirada()
  }
  const valido =
    typeof dados.sub === 'string' &&
    FORMATO_UUID.test(dados.sub) &&
    typeof dados.sid === 'string' &&
    FORMATO_UUID.test(dados.sid) &&
    dados.papel === 'admin' &&
    typeof dados.usuario === 'string' &&
    dados.usuario.length >= 1 &&
    dados.usuario.length <= 60 &&
    Number.isInteger(dados.versao_token) &&
    dados.versao_token >= 1 &&
    Number.isFinite(dados.iat) &&
    Number.isFinite(dados.exp) &&
    dados.exp > dados.iat
  if (!valido) throw erroSessaoExpirada()
  return dados
}

// ---------------------------------------------------------------------
// Validação da sessão do access token (cache curto + coalescência)
// ---------------------------------------------------------------------

// A dashboard dispara várias requisições administrativas em paralelo
// e cada uma validava a sessão no banco: rajada de consultas iguais
// disputando o pool enxuto (5 conexões) até a fila estourar o timeout
// de conexão ("Connection terminated due to connection timeout").
// A validação é a mesma para o mesmo (administrador, família,
// versao_token), então o resultado fica em cache por poucos segundos
// e chamadas simultâneas compartilham UMA consulta. A revogação
// continua imediata neste processo: logout, troca de senha/usuário e
// detecção de reuso invalidam o cache antes de responder, e a
// geração impede uma consulta em andamento de repovoar o cache com
// resultado anterior à revogação.
const CACHE_VALIDACAO_SESSAO_MS = 5_000
const MAXIMO_VALIDACOES_EM_CACHE = 200

const cacheValidacaoSessao = new Map()
const validacoesEmAndamento = new Map()
let geracaoCacheValidacao = 0

const chaveValidacao = (dados) =>
  `${dados.sub}:${dados.sid}:${dados.versao_token}`

/**
 * Invalida validações em cache de um administrador (ou todas).
 * Chamado após qualquer operação que revoga sessões, para o próximo
 * uso do access token voltar a conferir o banco na hora.
 */
export function invalidarCacheValidacaoSessao(administradorId = null) {
  geracaoCacheValidacao += 1
  for (const chave of cacheValidacaoSessao.keys()) {
    if (!administradorId || chave.startsWith(`${administradorId}:`)) {
      cacheValidacaoSessao.delete(chave)
    }
  }
}

// Falhas transitórias de conexão (pooler reiniciando, conexão
// derrubada, fila do pool): a consulta de validação é somente
// leitura e idempotente, então uma única repetição curta resolve
// sem derrubar a sessão do administrador.
const CODIGOS_TRANSITORIOS = new Set(['08001', '08006', '57P03', '53300'])
const erroTransitorioDeConexao = (erro) =>
  CODIGOS_TRANSITORIOS.has(erro?.code) ||
  /connection terminated|connection timeout|timeout expired/i.test(erro?.message ?? '')

async function consultarValidacaoSessao(dados, consultarBanco) {
  const executar = () =>
    consultarBanco(
      `SELECT a.id, a.usuario, a.papel, f.expira_em AS familia_expira_em
         FROM administradores a
         JOIN familias_sessao f
           ON f.id = $2 AND f.administrador_id = a.id
        WHERE a.id = $1
          AND a.ativo
          AND a.versao_token = $3
          AND f.encerrada_em IS NULL
          AND f.expira_em > now()`,
      [dados.sub, dados.sid, dados.versao_token],
    )
  try {
    return await executar()
  } catch (erro) {
    if (!erroTransitorioDeConexao(erro)) throw erro
    await new Promise((resolver) => setTimeout(resolver, 200))
    return executar()
  }
}

/**
 * Confere no banco se a sessão do access token continua válida:
 * administrador ativo, versao_token igual e família não encerrada
 * e dentro do prazo absoluto. Retorna o administrador ou null.
 * Erro de banco é propagado (o middleware responde 503 genérico)
 * e nunca fica em cache.
 */
export async function validarSessaoAccessToken(dados, consultarBanco = consultar) {
  const chave = chaveValidacao(dados)
  const agora = Date.now()
  const emCache = cacheValidacaoSessao.get(chave)
  if (emCache && emCache.expiraEm > agora) {
    // O prazo absoluto da família manda mesmo dentro do cache.
    if (emCache.administrador && emCache.familiaExpiraEm <= agora) return null
    return emCache.administrador
  }
  if (emCache) cacheValidacaoSessao.delete(chave)

  const pendente = validacoesEmAndamento.get(chave)
  if (pendente) return pendente

  const geracao = geracaoCacheValidacao
  const promessa = (async () => {
    const { rows } = await consultarValidacaoSessao(dados, consultarBanco)
    const linha = rows[0] ?? null
    const administrador = linha
      ? { id: linha.id, usuario: linha.usuario, papel: linha.papel }
      : null
    // Só repovoa se nenhuma revogação invalidou o cache enquanto a
    // consulta estava em andamento.
    if (geracao === geracaoCacheValidacao) {
      while (cacheValidacaoSessao.size >= MAXIMO_VALIDACOES_EM_CACHE) {
        cacheValidacaoSessao.delete(cacheValidacaoSessao.keys().next().value)
      }
      cacheValidacaoSessao.set(chave, {
        administrador,
        familiaExpiraEm: linha ? new Date(linha.familia_expira_em).getTime() : 0,
        expiraEm: Date.now() + CACHE_VALIDACAO_SESSAO_MS,
      })
    }
    return administrador
  })()
  validacoesEmAndamento.set(chave, promessa)
  try {
    return await promessa
  } finally {
    validacoesEmAndamento.delete(chave)
  }
}

// ---------------------------------------------------------------------
// Cookie e prazos
// ---------------------------------------------------------------------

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
    // SameSite=None; a defesa CSRF é a verificação rigorosa de
    // Origin nas rotas de cookie. Partitioned (CHIPS) mantém o
    // cookie utilizável mesmo com cookies de terceiros bloqueados.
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

// ---------------------------------------------------------------------
// Esquema obrigatório (migrations 004 + 006)
// ---------------------------------------------------------------------

let esquemaConfirmado = false
let avisouEsquemaPendente = false

/**
 * Confere se o banco já tem o esquema seguro de sessões.
 * Retorna true/false; erro de conexão é propagado para o chamador
 * decidir (na subida do servidor, conexão fora do ar não é o mesmo
 * que migration pendente).
 */
export async function verificarEsquemaAutenticacao() {
  if (esquemaConfirmado) return true
  const { rows } = await consultar(
    `SELECT
       to_regclass('public.familias_sessao') IS NOT NULL AS tabela_familias,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'administradores' AND column_name = 'versao_token')
         AS versao_token,
       (SELECT count(*)::int FROM information_schema.columns
         WHERE table_name = 'sessoes_refresh'
           AND column_name IN ('familia_id', 'persistente', 'ultimo_uso_em',
                               'sucessor_token_cifrado', 'sucessor_expira_em')) AS colunas_sessoes`,
  )
  const ok =
    rows[0]?.tabela_familias === true &&
    rows[0]?.versao_token === true &&
    rows[0]?.colunas_sessoes === 5
  if (ok) esquemaConfirmado = true
  return ok
}

async function exigirEsquemaAutenticacao() {
  let ok
  try {
    ok = await verificarEsquemaAutenticacao()
  } catch (erro) {
    console.error('[autenticacao] Falha ao conferir o esquema de sessões:', erro.message)
    throw erroServicoIndisponivel()
  }
  if (!ok) {
    if (!avisouEsquemaPendente) {
      avisouEsquemaPendente = true
      console.error(
        '[autenticacao] Migration de segurança de sessões pendente (004/006): ' +
          'autenticação bloqueada até rodar "npm run migrar" no backend.',
      )
    }
    throw erroServicoIndisponivel()
  }
}

// ---------------------------------------------------------------------
// Sucessor cifrado (idempotência da rotação)
// ---------------------------------------------------------------------

// Chave derivada do segredo do servidor com separação de domínio:
// nunca é a própria JWT_SECRET nem sai do processo.
const CHAVE_SUCESSOR = Buffer.from(
  hkdfSync('sha256', ambiente.JWT_SECRET, 'agenda-jhoninha', 'refresh-sucessor-v1', 32),
)

export function cifrarSucessor(token, familiaId) {
  const iv = randomBytes(12)
  const cifra = createCipheriv('aes-256-gcm', CHAVE_SUCESSOR, iv)
  cifra.setAAD(Buffer.from(familiaId))
  const dados = Buffer.concat([cifra.update(token, 'utf8'), cifra.final()])
  const tag = cifra.getAuthTag()
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), dados.toString('base64url')].join('.')
}

export function decifrarSucessor(texto, familiaId) {
  try {
    const [versao, iv, tag, dados] = String(texto).split('.')
    if (versao !== 'v1' || !iv || !tag || !dados) return null
    const decifra = createDecipheriv('aes-256-gcm', CHAVE_SUCESSOR, Buffer.from(iv, 'base64url'))
    decifra.setAAD(Buffer.from(familiaId))
    decifra.setAuthTag(Buffer.from(tag, 'base64url'))
    const token = Buffer.concat([
      decifra.update(Buffer.from(dados, 'base64url')),
      decifra.final(),
    ]).toString('utf8')
    return FORMATO_REFRESH.test(token) ? token : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------
// Famílias e sessões (sempre dentro de transação, com bloqueios)
// ---------------------------------------------------------------------

function montarSessao(administrador, refreshToken, familia) {
  return {
    accessToken: emitirAccessToken(administrador, familia.id),
    refreshToken,
    persistente: familia.persistente,
    expiraEm: familia.expira_em,
    administrador: {
      id: administrador.id,
      usuario: administrador.usuario,
      papel: administrador.papel,
    },
  }
}

async function inserirSessao(cliente, administradorId, familia) {
  const token = randomBytes(48).toString('base64url')
  await cliente.query(
    `INSERT INTO sessoes_refresh
       (administrador_id, familia_id, token_hash, expira_em, persistente, ultimo_uso_em)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [administradorId, familia.id, hashDoToken(token), familia.expira_em, familia.persistente],
  )
  return token
}

/** Cria família + primeira sessão (login). */
async function criarFamiliaESessao(cliente, administrador, persistente, expiraEm) {
  const { rows } = await cliente.query(
    `INSERT INTO familias_sessao (id, administrador_id, persistente, expira_em)
     VALUES ($1, $2, $3, $4)
     RETURNING id, persistente, expira_em`,
    [randomUUID(), administrador.id, persistente, expiraEm],
  )
  const familia = rows[0]
  const refreshToken = await inserirSessao(cliente, administrador.id, familia)
  // Limpeza segura e rara (só no login): sucessores cifrados já
  // vencidos somem e sessões expiradas há mais de 180 dias são
  // removidas. O histórico recente de revogações é preservado para
  // auditoria e para a detecção de reuso.
  await cliente.query(
    `UPDATE sessoes_refresh
        SET sucessor_token_cifrado = NULL, sucessor_expira_em = NULL
      WHERE administrador_id = $1 AND sucessor_expira_em <= now()`,
    [administrador.id],
  )
  await cliente.query(
    `DELETE FROM sessoes_refresh
      WHERE administrador_id = $1 AND expira_em < now() - INTERVAL '180 days'`,
    [administrador.id],
  )
  return montarSessao(administrador, refreshToken, familia)
}

/**
 * Rotaciona dentro da família: revoga o token atual, emite o
 * sucessor e guarda o sucessor cifrado na linha revogada só pela
 * janela de concorrência.
 */
async function rotacionarSessao(cliente, administrador, familia, sessaoAtual, agora) {
  const novoToken = await inserirSessao(cliente, administrador.id, familia)
  await cliente.query(
    `UPDATE sessoes_refresh
        SET revogada_em = now(), ultimo_uso_em = now(),
            sucessor_token_cifrado = $2,
            sucessor_expira_em = $3
      WHERE id = $1`,
    [
      sessaoAtual.id,
      cifrarSucessor(novoToken, familia.id),
      new Date(agora.getTime() + TOLERANCIA_ROTACAO_MS),
    ],
  )
  return montarSessao(administrador, novoToken, familia)
}

/** Encerra a família de forma definitiva (logout/reuso/troca). */
async function encerrarFamilia(cliente, familiaId) {
  await cliente.query(
    `UPDATE familias_sessao SET encerrada_em = now()
      WHERE id = $1 AND encerrada_em IS NULL`,
    [familiaId],
  )
  await cliente.query(
    `UPDATE sessoes_refresh
        SET revogada_em = COALESCE(revogada_em, now()),
            sucessor_token_cifrado = NULL,
            sucessor_expira_em = NULL
      WHERE familia_id = $1`,
    [familiaId],
  )
}

async function agoraDoBanco(cliente) {
  const { rows } = await cliente.query('SELECT now() AS agora')
  return new Date(rows[0].agora)
}

/** Localiza família/administrador de um refresh token (sem bloquear). */
async function localizarSessao(refreshToken) {
  if (!refreshToken || !FORMATO_REFRESH.test(refreshToken)) return null
  const { rows } = await consultar(
    `SELECT administrador_id, familia_id FROM sessoes_refresh WHERE token_hash = $1`,
    [hashDoToken(refreshToken)],
  )
  return rows[0] ?? null
}

// ---------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------

export async function login(usuario, senha, { manterConectado = false } = {}) {
  await exigirEsquemaAutenticacao()
  const { rows } = await consultar(
    `SELECT id, usuario, senha_hash, papel, ativo, versao_token
       FROM administradores
      WHERE lower(usuario) = lower($1)`,
    [usuario],
  )
  const administrador = rows[0]
  // Comparação executada mesmo sem usuário (hash descartável) e
  // resposta genérica idêntica para usuário inexistente, inativo
  // ou senha errada.
  const senhaConfere = await bcrypt.compare(senha, administrador?.senha_hash ?? HASH_FALSO)
  if (!administrador || !administrador.ativo || !senhaConfere) {
    throw naoAutorizado()
  }
  const expiraEm = expiracaoNovaSessao(manterConectado)
  return comTransacao(async (cliente) => {
    // Bloqueio compartilhado no administrador: uma troca de senha
    // simultânea (bloqueio exclusivo) ou termina antes — e o hash
    // conferido muda, recusando este login com a senha antiga — ou
    // espera este login criar a família, que então é encerrada
    // pela troca junto com as demais.
    const { rows: atuais } = await cliente.query(
      `SELECT id, usuario, senha_hash, papel, ativo, versao_token
         FROM administradores WHERE id = $1 FOR SHARE`,
      [administrador.id],
    )
    const atual = atuais[0]
    if (!atual || !atual.ativo || atual.senha_hash !== administrador.senha_hash) {
      throw naoAutorizado()
    }
    return criarFamiliaESessao(cliente, atual, manterConectado, expiraEm)
  })
}

// ---------------------------------------------------------------------
// Renovação (rotação idempotente + detecção de reuso)
// ---------------------------------------------------------------------

export async function renovarSessao(refreshToken) {
  await exigirEsquemaAutenticacao()
  const localizada = await localizarSessao(refreshToken)
  if (!localizada) throw erroSessaoExpirada()

  const resultado = await comTransacao(async (cliente) => {
    const agora = await agoraDoBanco(cliente)

    // Ordem de bloqueios em toda a autenticação:
    // administrador -> família(s) -> sessões.
    const { rows: administradores } = await cliente.query(
      `SELECT id, usuario, papel, ativo, versao_token
         FROM administradores WHERE id = $1 FOR SHARE`,
      [localizada.administrador_id],
    )
    const administrador = administradores[0]
    if (!administrador || !administrador.ativo) throw erroSessaoExpirada()

    const { rows: familias } = await cliente.query(
      `SELECT id, persistente, expira_em, encerrada_em
         FROM familias_sessao
        WHERE id = $1 AND administrador_id = $2
        FOR UPDATE`,
      [localizada.familia_id, administrador.id],
    )
    const familia = familias[0]
    if (!familia || familia.encerrada_em || new Date(familia.expira_em) <= agora) {
      throw erroSessaoExpirada()
    }

    const { rows: sessoes } = await cliente.query(
      `SELECT id, expira_em, revogada_em, sucessor_token_cifrado, sucessor_expira_em
         FROM sessoes_refresh
        WHERE token_hash = $1 AND familia_id = $2
        FOR UPDATE`,
      [hashDoToken(refreshToken), familia.id],
    )
    const sessao = sessoes[0]
    if (!sessao || new Date(sessao.expira_em) <= agora) throw erroSessaoExpirada()

    if (!sessao.revogada_em) {
      return rotacionarSessao(cliente, administrador, familia, sessao, agora)
    }

    // Token já substituído: só é corrida legítima dentro da janela
    // curta e com sucessor válido da MESMA família. Nesse caso a
    // requisição duplicada recebe o mesmo token sucessor (sem nova
    // rotação), seguindo a cadeia se ele também já foi rotacionado.
    let atual = sessao
    for (let saltos = 0; saltos < 5; saltos += 1) {
      const revogadaHaMs = agora.getTime() - new Date(atual.revogada_em).getTime()
      const sucessorValido =
        revogadaHaMs <= TOLERANCIA_ROTACAO_MS &&
        atual.sucessor_token_cifrado &&
        atual.sucessor_expira_em &&
        new Date(atual.sucessor_expira_em) > agora
      if (!sucessorValido) break
      const tokenSucessor = decifrarSucessor(atual.sucessor_token_cifrado, familia.id)
      if (!tokenSucessor) break
      const { rows: sucessoras } = await cliente.query(
        `SELECT id, expira_em, revogada_em, sucessor_token_cifrado, sucessor_expira_em
           FROM sessoes_refresh
          WHERE token_hash = $1 AND familia_id = $2
          FOR UPDATE`,
        [hashDoToken(tokenSucessor), familia.id],
      )
      const sucessora = sucessoras[0]
      if (!sucessora || new Date(sucessora.expira_em) <= agora) break
      if (!sucessora.revogada_em) {
        return montarSessao(administrador, tokenSucessor, familia)
      }
      atual = sucessora
    }

    // Reuso fora da janela legítima: possível roubo de token.
    // Encerra a família inteira. O retorno (em vez de throw) é
    // proposital: a transação precisa CONFIRMAR o encerramento
    // antes de responder 401.
    await encerrarFamilia(cliente, familia.id)
    return { reusoDetectado: true }
  })

  if (resultado?.reusoDetectado) {
    invalidarCacheValidacaoSessao(localizada.administrador_id)
    throw erroSessaoExpirada()
  }
  return resultado
}

// ---------------------------------------------------------------------
// Logout
// ---------------------------------------------------------------------

export async function logout(refreshToken) {
  // Logout é idempotente: token ausente/malformado/desconhecido só
  // limpa o cookie no navegador, sem erro.
  try {
    await exigirEsquemaAutenticacao()
  } catch {
    // Com o esquema pendente não há sessão segura para encerrar;
    // o cookie ainda é limpo pela rota.
    return
  }
  const localizada = await localizarSessao(refreshToken)
  if (!localizada) return
  await comTransacao(async (cliente) => {
    // Bloqueia a família: uma renovação simultânea ou já terminou
    // (e o sucessor dela é encerrado aqui) ou espera este logout e
    // depois encontra a família encerrada. Nunca sobra token ativo.
    await cliente.query('SELECT id FROM familias_sessao WHERE id = $1 FOR UPDATE', [
      localizada.familia_id,
    ])
    await encerrarFamilia(cliente, localizada.familia_id)
  })
  // Access token da família encerrada não passa nem pelo cache.
  invalidarCacheValidacaoSessao(localizada.administrador_id)
}

// ---------------------------------------------------------------------
// Troca de senha / usuário preservando a sessão atual
// ---------------------------------------------------------------------

const erroSenhaAtual = () =>
  new ErroAplicacao(401, 'senha_atual_incorreta', 'Senha atual incorreta.')

async function buscarAdministrador(administradorId) {
  const { rows } = await consultar(
    'SELECT id, usuario, senha_hash, papel, ativo, versao_token FROM administradores WHERE id = $1',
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
 * Núcleo transacional da alteração sensível.
 *
 * Valida TUDO antes de alterar qualquer coisa: administrador ainda
 * com a mesma senha conferida, refresh token atual válido, ativo,
 * dentro do prazo e pertencente a ele. Só então aplica a alteração,
 * incrementa versao_token, encerra as outras famílias e rotaciona
 * a sessão atual na mesma família e no mesmo prazo absoluto.
 */
async function executarAlteracaoConta(
  administradorId,
  administradorConferido,
  refreshTokenAtual,
  aplicarAlteracao,
) {
  if (!refreshTokenAtual || !FORMATO_REFRESH.test(refreshTokenAtual)) {
    throw erroSessaoExpirada()
  }
  const resultado = await comTransacao(async (cliente) => {
    const agora = await agoraDoBanco(cliente)

    const { rows: administradores } = await cliente.query(
      `SELECT id, usuario, senha_hash, papel, ativo, versao_token
         FROM administradores WHERE id = $1 FOR UPDATE`,
      [administradorId],
    )
    const administrador = administradores[0]
    if (
      !administrador ||
      !administrador.ativo ||
      administrador.senha_hash !== administradorConferido.senha_hash
    ) {
      throw erroSenhaAtual()
    }

    // Bloqueia todas as famílias do administrador em ordem estável.
    await cliente.query(
      'SELECT id FROM familias_sessao WHERE administrador_id = $1 ORDER BY id FOR UPDATE',
      [administradorId],
    )

    // A sessão atual precisa existir e estar válida. Sem isso,
    // nenhuma alteração acontece e nenhuma sessão nova é criada.
    const { rows: atuais } = await cliente.query(
      `SELECT s.id AS sessao_id, f.id AS familia_id, f.persistente, f.expira_em
         FROM sessoes_refresh s
         JOIN familias_sessao f ON f.id = s.familia_id
        WHERE s.token_hash = $1
          AND s.administrador_id = $2
          AND s.revogada_em IS NULL
          AND s.expira_em > $3
          AND f.encerrada_em IS NULL
          AND f.expira_em > $3
        FOR UPDATE OF s`,
      [hashDoToken(refreshTokenAtual), administradorId, agora],
    )
    const atual = atuais[0]
    if (!atual) throw erroSessaoExpirada()
    const familiaAtual = {
      id: atual.familia_id,
      persistente: atual.persistente,
      expira_em: atual.expira_em,
    }

    const atualizado = await aplicarAlteracao(cliente, administrador)

    // Encerra todas as OUTRAS famílias e revoga as sessões delas.
    await cliente.query(
      `UPDATE familias_sessao SET encerrada_em = now()
        WHERE administrador_id = $1 AND id <> $2 AND encerrada_em IS NULL`,
      [administradorId, familiaAtual.id],
    )
    await cliente.query(
      `UPDATE sessoes_refresh
          SET revogada_em = COALESCE(revogada_em, now()),
              sucessor_token_cifrado = NULL,
              sucessor_expira_em = NULL
        WHERE administrador_id = $1 AND familia_id <> $2`,
      [administradorId, familiaAtual.id],
    )

    // Rotaciona a sessão atual (mesma família, mesmo prazo). Uma
    // renovação duplicada com o cookie anterior recebe o sucessor
    // pela janela de concorrência, como numa rotação comum.
    return rotacionarSessao(
      cliente,
      atualizado,
      familiaAtual,
      { id: atual.sessao_id },
      agora,
    )
  })
  // versao_token mudou e as outras famílias foram encerradas:
  // nenhum access token anterior passa pelo cache de validação.
  invalidarCacheValidacaoSessao(administradorId)
  return resultado
}

export async function trocarSenha(administradorId, senhaAtual, novaSenha, refreshTokenAtual) {
  await exigirEsquemaAutenticacao()
  if (novaSenha === senhaAtual) {
    throw requisicaoInvalida('A nova senha deve ser diferente da senha atual.')
  }
  const administrador = await buscarAdministrador(administradorId)
  await confirmarSenhaAtual(administrador, senhaAtual)
  const novoHash = await bcrypt.hash(novaSenha, 12)
  return executarAlteracaoConta(administradorId, administrador, refreshTokenAtual, async (cliente) => {
    const { rows } = await cliente.query(
      `UPDATE administradores
          SET senha_hash = $1, versao_token = versao_token + 1, atualizado_em = now()
        WHERE id = $2
        RETURNING id, usuario, papel, versao_token`,
      [novoHash, administradorId],
    )
    return rows[0]
  })
}

export async function trocarUsuario(administradorId, novoUsuario, senhaAtual, refreshTokenAtual) {
  await exigirEsquemaAutenticacao()
  const usuarioNormalizado = novoUsuario.trim().toLowerCase()
  const administrador = await buscarAdministrador(administradorId)
  await confirmarSenhaAtual(administrador, senhaAtual)
  if (administrador.usuario.toLowerCase() === usuarioNormalizado) {
    throw requisicaoInvalida('Este já é o seu nome de usuário atual.')
  }
  return executarAlteracaoConta(administradorId, administrador, refreshTokenAtual, async (cliente, atual) => {
    if (atual.usuario.toLowerCase() === usuarioNormalizado) {
      throw requisicaoInvalida('Este já é o seu nome de usuário atual.')
    }
    try {
      const { rows } = await cliente.query(
        `UPDATE administradores
            SET usuario = $1, versao_token = versao_token + 1, atualizado_em = now()
          WHERE id = $2
          RETURNING id, usuario, papel, versao_token`,
        [usuarioNormalizado, administradorId],
      )
      return rows[0]
    } catch (erro) {
      // Unicidade garantida pelo banco (índice em lower(usuario)).
      if (erro?.code === '23505') {
        throw conflito('Este nome de usuário já está em uso. Escolha outro.')
      }
      throw erro
    }
  })
}
