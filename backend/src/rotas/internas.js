/**
 * Rotas internas servidor-a-servidor.
 *
 * Os crons externos chamam os processadores internos e, de quebra,
 * acordam a API gratuita do Render. Cada rota só existe com o seu
 * segredo configurado e exige o segredo no cabeçalho Authorization
 * (nunca na URL, que vaza em log). A comparação usa hash +
 * timingSafeEqual para não vazar o segredo por tempo de resposta.
 *
 * O chamador é um cron (cron-job.org), que marca a execução como
 * falha quando a resposta passa do limite de saída dele. Por isso
 * estas rotas respondem só com o status HTTP, sem corpo: sucesso é
 * 204 e erro é o status correspondente, também sem corpo. Os
 * contadores de cada execução vão para o log do servidor, nunca
 * para a resposta, e nenhum dado pessoal entra no log.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { ambiente } from '../config/ambiente.js'
import { limiteCronInterno } from '../middlewares/seguranca.js'
import { processarLembretesPush } from '../modulos/notificacoes-push/lembretes.servico.js'
import { concluirAgendamentosVencidos } from '../modulos/agendamentos/conclusao-automatica.servico.js'
import { limparNotificacoesAntigas } from '../modulos/notificacoes/limpeza-notificacoes.servico.js'
import { ErroAplicacao } from '../utilitarios/erros.js'

const impressao = (valor) => createHash('sha256').update(valor).digest()

export function segredoCronValido(cabecalho, segredo = ambiente.SEGREDO_CRON_LEMBRETES_PUSH) {
  if (!segredo || typeof cabecalho !== 'string') return false
  const casamento = /^Bearer (\S+)$/.exec(cabecalho)
  if (!casamento) return false
  return timingSafeEqual(impressao(casamento[1]), impressao(segredo))
}

// Cabeçalhos que os middlewares globais (Helmet, CORS, rate limit)
// colocam pensando em navegador. Numa resposta sem corpo para um
// cron eles só ocupam saída, então saem todos; fica só o
// Cache-Control: no-store definido globalmente.
const CABECALHOS_REMOVIDOS = [
  'content-security-policy',
  'cross-origin-embedder-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
  'etag',
  'origin-agent-cluster',
  'ratelimit',
  'ratelimit-policy',
  'referrer-policy',
  'strict-transport-security',
  'vary',
  'x-content-type-options',
  'x-dns-prefetch-control',
  'x-download-options',
  'x-frame-options',
  'x-permitted-cross-domain-policies',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'x-xss-protection',
]

export function respostaMinimaCron(_requisicao, resposta, proximo) {
  for (const cabecalho of CABECALHOS_REMOVIDOS) {
    resposta.removeHeader(cabecalho)
  }
  proximo()
}

/**
 * Status HTTP de uma falha do processador, sem corpo de resposta.
 * Banco saturado/indisponível vira 503 (o cron tenta de novo na
 * próxima chamada); o resto é 500 genérico, sem detalhe interno.
 */
export function statusErroCron(erro) {
  if (erro instanceof ErroAplicacao) return erro.status
  if (
    ['53300', '57P03', '08006', '08001', '57014'].includes(erro?.code) ||
    /timeout/i.test(erro?.message ?? '')
  ) {
    return 503
  }
  return 500
}

function criarRotaCron({ segredo, processar, evento, registrar }) {
  return async (requisicao, resposta) => {
    if (!segredo) {
      // Sem segredo configurado, a rota se comporta como inexistente.
      return resposta.status(404).end()
    }
    if (!segredoCronValido(requisicao.get('authorization'), segredo)) {
      return resposta.status(401).end()
    }
    try {
      const resumo = await processar()
      // Diagnóstico só no log do servidor: contadores da execução,
      // sem telefone, nome ou qualquer dado do cliente.
      registrar.log(JSON.stringify({ nivel: 'info', evento, ...resumo }))
      return resposta.status(204).end()
    } catch (erro) {
      const status = statusErroCron(erro)
      registrar.error(
        JSON.stringify({
          nivel: 'erro',
          evento,
          status,
          mensagem: String(erro?.message ?? 'erro desconhecido').slice(0, 200),
        }),
      )
      if (status === 503) resposta.set('Retry-After', '5')
      return resposta.status(status).end()
    }
  }
}

/**
 * Monta as rotas internas. Segredos e processadores são injetáveis
 * para os testes provarem o contrato mínimo sem banco nem segredo
 * real; em produção valem os do ambiente e os serviços de verdade.
 */
export function criarRotasInternas({
  segredoLembretes = ambiente.SEGREDO_CRON_LEMBRETES_PUSH,
  segredoConclusao = ambiente.SEGREDO_CRON_CONCLUSAO_AUTOMATICA,
  segredoLimpezaNotificacoes = ambiente.SEGREDO_CRON_LIMPEZA_NOTIFICACOES,
  processarLembretes = processarLembretesPush,
  concluirVencidos = concluirAgendamentosVencidos,
  limparNotificacoes = limparNotificacoesAntigas,
  registrar = console,
} = {}) {
  const rotas = Router()
  rotas.use(respostaMinimaCron)
  rotas.post(
    '/lembretes-push/processar',
    limiteCronInterno,
    criarRotaCron({
      segredo: segredoLembretes,
      processar: processarLembretes,
      evento: 'cron-lembretes-push',
      registrar,
    }),
  )
  rotas.post(
    '/agendamentos/concluir-vencidos',
    limiteCronInterno,
    criarRotaCron({
      segredo: segredoConclusao,
      processar: concluirVencidos,
      evento: 'cron-conclusao-automatica',
      registrar,
    }),
  )
  rotas.post(
    '/notificacoes/limpar-antigas',
    limiteCronInterno,
    criarRotaCron({
      segredo: segredoLimpezaNotificacoes,
      processar: limparNotificacoes,
      evento: 'cron-limpeza-notificacoes-antigas',
      registrar,
    }),
  )
  // Qualquer outro caminho/método interno também responde vazio:
  // nada de JSON de erro para o cron interpretar como saída grande.
  rotas.use((_requisicao, resposta) => resposta.status(404).end())
  return rotas
}

export const rotasInternas = criarRotasInternas()
