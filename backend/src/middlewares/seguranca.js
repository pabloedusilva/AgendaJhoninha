/**
 * Middlewares de segurança da API.
 *
 * - Helmet com cabeçalhos restritivos (API JSON, sem HTML);
 * - CORS por allowlist de origens (origem fora da lista simplesmente
 *   não recebe os cabeçalhos, sem gerar erro 500);
 * - limite de corpo da requisição;
 * - rate limits global, de login e de criação de agendamento;
 * - verificação de Origin nas rotas que usam cookie (refresh/logout),
 *   como defesa CSRF no deploy cross-domain.
 */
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
  referrerPolicy: { policy: 'no-referrer' },
})

export const corsConfigurado = cors({
  origin(origem, retorno) {
    // Requisições sem Origin (curl, health check) são permitidas;
    // o navegador só lê a resposta se a origem estiver na allowlist.
    if (!origem || ambiente.CORS_ORIGENS.includes(origem.replace(/\/$/, ''))) {
      return retorno(null, true)
    }
    return retorno(null, false)
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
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
  // e não pode consumir o orçamento das rotas de verdade.
  skip: (requisicao) =>
    ['/health', '/api/health', '/api/saude'].includes(requisicao.path),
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

export const limiteLogin = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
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
// tentativas por janela, contra força bruta da senha atual.
export const limiteContaSensivel = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    erro: {
      codigo: 'muitas_tentativas',
      mensagem: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
    },
  },
})

// Renovação/logout de sessão: freio dedicado contra loop de refresh.
export const limiteSessao = rateLimit({
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
})

export const limiteAgendamento = rateLimit({
  windowMs: 60 * 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
})

// Inscrição/cancelamento de push: ação rara por aparelho; limite
// generoso para uso legítimo, mas impede cadastro em massa.
export const limiteInscricaoPush = rateLimit({
  windowMs: 60 * 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: respostaLimite,
})

/**
 * Defesa CSRF para rotas autenticadas por cookie: a Origin, quando
 * presente, precisa estar na allowlist.
 */
export function exigirOrigemPermitida(requisicao, _resposta, proximo) {
  const origem = requisicao.get('origin')
  if (origem && !ambiente.CORS_ORIGENS.includes(origem.replace(/\/$/, ''))) {
    // Diagnóstico sem segredos: origem fora da allowlist é a causa
    // clássica de "desloga no F5" (o cookie nem é aceito/enviado).
    // O log mostra o valor exato que precisa entrar em CORS_ORIGENS.
    console.warn(
      `[seguranca] Origin fora da allowlist em ${requisicao.method} ${requisicao.path}: ` +
        `${origem} — confira CORS_ORIGENS no Render (origens configuradas: ${ambiente.CORS_ORIGENS.join(', ')})`,
    )
    return proximo(new ErroAplicacao(403, 'origem_nao_permitida', 'Origem não permitida.'))
  }
  return proximo()
}
