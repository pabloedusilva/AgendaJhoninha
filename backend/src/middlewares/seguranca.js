/**
 * Middlewares de segurança da API.
 *
 * - Helmet com cabeçalhos restritivos (API JSON, sem HTML);
 * - CORS por allowlist de origens: só origem permitida recebe
 *   cabeçalhos (e credenciais); requisição sem Origin não recebe
 *   cabeçalho CORS nenhum — CORS não é defesa CSRF;
 * - defesa CSRF das rotas de cookie: Origin obrigatória e dentro
 *   da allowlist (o painel sempre envia Origin nesses POST/PUT);
 * - limite de corpo da requisição;
 * - rate limits global, de login (por IP e por conta), de sessão,
 *   de alterações sensíveis e de criação de agendamento. Login e
 *   alterações sensíveis só contam falhas, para o uso legítimo não
 *   travar o administrador.
 */
import { createHash } from 'node:crypto'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { ambiente } from '../config/ambiente.js'
import { ErroAplicacao } from '../utilitarios/erros.js'

export const cabecalhosSeguranca = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
    },
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  crossOriginOpenerPolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'no-referrer' },
  strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
})

/** Origem exatamente como o navegador envia, dentro da allowlist. */
export function origemPermitida(origem) {
  return typeof origem === 'string' && ambiente.CORS_ORIGENS.includes(origem)
}

export const corsConfigurado = cors({
  origin(origem, retorno) {
    // Sem Origin (curl, health check, servidor a servidor): a
    // requisição segue, mas sem nenhum cabeçalho CORS — navegador
    // nenhum lê a resposta cross-origin por esse caminho.
    // Origem fora da allowlist: idem, sem erro 500.
    return retorno(null, origemPermitida(origem))
  },
  // Credenciais (cookie de refresh) só são refletidas para a
  // origem permitida acima; para as demais não há ACAO.
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['RateLimit', 'Retry-After'],
  maxAge: 600,
})

const respostaLimite = {
  erro: { codigo: 'muitas_requisicoes', mensagem: 'Muitas requisições. Tente novamente em instantes.' },
}

export const limiteGlobal = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
  // As rotas de saúde têm limite próprio (limiteSaude): a tela de
  // carregamento tenta de novo a cada 3s enquanto o backend acorda
  // e não pode consumir o orçamento das rotas de verdade. As rotas
  // internas de cron também têm limite próprio (limiteCronInterno)
  // e respondem só com status, sem cabeçalhos de rate limit.
  skip: (requisicao) =>
    [
      '/health',
      '/api/health',
      '/api/saude',
      '/api/interno/lembretes-push/processar',
      '/api/interno/agendamentos/concluir-vencidos',
    ].includes(requisicao.path),
})

// Saúde pública (/health): teto alto para polling e novas
// tentativas legítimas, mas finito contra abuso de um único IP.
// A resposta é mínima e a checagem do banco é cacheada, então o
// custo por requisição é praticamente zero.
export const limiteSaude = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
})

// Login por IP: só falhas contam. 10 senhas erradas em 15 minutos
// do mesmo IP e o IP espera a janela virar.
export const limiteLogin = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    erro: { codigo: 'muitas_tentativas', mensagem: 'Muitas tentativas de login. Aguarde alguns minutos.' },
  },
})

// Login por conta: freia força bruta distribuída contra o usuário
// do administrador mesmo trocando de IP. O teto é maior que o do
// IP e só falhas contam, então o administrador legítimo não fica
// trancado pelo próprio uso; no pior caso, um ataque sustentado
// pausa novas tentativas por até 15 minutos (nunca bloqueio
// permanente).
export const limiteLoginConta = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (requisicao) => {
    const usuario = requisicao.body?.usuario
    return typeof usuario === 'string' && usuario.trim()
      ? `conta:${usuario.trim().toLowerCase().slice(0, 60)}`
      : `ip:${requisicao.ip}`
  },
  message: {
    erro: { codigo: 'muitas_tentativas', mensagem: 'Muitas tentativas de login. Aguarde alguns minutos.' },
  },
})

// Leitura pública (disponibilidade/catálogo): teto próprio, mais
// alto que o de escrita, mas que impede um único IP de virar
// milhares de consultas por minuto ao banco.
export const limiteLeituraPublica = rateLimit({
  windowMs: 60_000,
  limit: 180,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
})

// Alterações sensíveis da conta (trocar senha/usuário): poucas
// tentativas falhas por janela, por administrador + IP, contra
// força bruta da senha atual. Sucesso não consome o orçamento.
export const limiteContaSensivel = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (requisicao) =>
    `conta-sensivel:${requisicao.administrador?.id ?? 'anonimo'}:${requisicao.ip}`,
  message: {
    erro: {
      codigo: 'muitas_tentativas',
      mensagem: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
    },
  },
})

// Renovação/logout de sessão: freio dedicado contra loop de
// refresh, por IP + hash do cookie apresentado (o token em si
// nunca vira chave nem vai para log).
export const limiteSessao = rateLimit({
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (requisicao) => {
    const cookie = requisicao.get('cookie') ?? ''
    const casamento = /(?:^|;\s*)agenda_refresh=([^;]*)/.exec(cookie)
    const impressao = casamento
      ? createHash('sha256').update(casamento[1]).digest('hex').slice(0, 16)
      : 'sem-cookie'
    return `sessao:${requisicao.ip}:${impressao}`
  },
  message: respostaLimite,
})

// Upload da foto do profissional: ação rara do administrador, com
// processamento de imagem no servidor. Teto por administrador + IP
// impede encher o banco ou saturar a API trocando a foto em loop.
export const limiteUploadFoto = rateLimit({
  windowMs: 60 * 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (requisicao) =>
    `upload-foto:${requisicao.administrador?.id ?? 'anonimo'}:${requisicao.ip}`,
  message: {
    erro: {
      codigo: 'muitas_tentativas',
      mensagem: 'Muitas trocas de foto em pouco tempo. Aguarde e tente novamente.',
    },
  },
})

// Telefone identifica o cliente nas rotas públicas de listar e
// cancelar. Limite por IP + impressão do número freia enumeração
// sem guardar telefone em memória de rate limit nem em log.
export const limiteTelefoneCliente = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (requisicao) => {
    const bruto = requisicao.query?.telefone ?? requisicao.body?.telefone ?? ''
    const digitos = String(bruto).replace(/\D/g, '').slice(0, 15)
    const impressao = createHash('sha256').update(digitos).digest('hex').slice(0, 16)
    return `telefone-cliente:${requisicao.ip}:${impressao}`
  },
  message: respostaLimite,
})

export const limiteAgendamento = rateLimit({
  windowMs: 60 * 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
})

// Inscrição e consulta de push: limite generoso para permitir verificações
// frequentes do estado sem bloquear uso legítimo, mas previne abuso.
export const limiteInscricaoPush = rateLimit({
  windowMs: 60 * 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
})

/**
 * Defesa CSRF para rotas autenticadas por cookie (login, renovar,
 * logout, trocar senha/usuário): a Origin é OBRIGATÓRIA e precisa
 * estar na allowlist. O painel é a única cliente dessas rotas e o
 * navegador sempre envia Origin nesses métodos; requisição sem
 * Origin ou de origem desconhecida é recusada antes de qualquer
 * efeito. CORS sozinho não faz esse papel.
 */
export function exigirOrigemPermitida(requisicao, _resposta, proximo) {
  const origem = requisicao.get('origin')
  if (!origemPermitida(origem)) {
    // Diagnóstico sem segredos e sem injeção de log: origem fora da
    // allowlist é a causa clássica de "desloga no F5" (o cookie nem
    // é aceito/enviado). O log mostra o valor que precisa entrar
    // em CORS_ORIGENS, truncado e escapado.
    console.warn(
      `[seguranca] Origin recusada em ${requisicao.method} ${requisicao.path}: ` +
        `${JSON.stringify(String(origem ?? '(ausente)').slice(0, 200))} — ` +
        `confira CORS_ORIGENS (configuradas: ${ambiente.CORS_ORIGENS.join(', ')})`,
    )
    return proximo(new ErroAplicacao(403, 'origem_nao_permitida', 'Origem não permitida.'))
  }
  return proximo()
}

// Crons internos (lembretes push e conclusão automática): uma
// chamada por minuto é o uso legítimo; o teto finito impede
// transformar o endpoint em carga contra o banco mesmo com o
// segredo vazado. A resposta é só o status 429, sem corpo nem
// cabeçalhos de rate limit, porque o chamador é o cron-job.org e
// saída grande demais marca a execução como falha.
export const limiteCronInterno = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  handler: (_requisicao, resposta) => resposta.status(429).end(),
})
