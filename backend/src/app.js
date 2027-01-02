/**
 * Montagem da aplicação Express.
 * Separada do servidor para permitir testes sem abrir porta.
 */
import express from 'express'
import { rotaNaoEncontrada, tratarErros } from './middlewares/erros.js'
import { cabecalhosSeguranca, corsConfigurado, limiteGlobal } from './middlewares/seguranca.js'
import { rotasPublicas } from './rotas/publicas.js'
import { rotasAdmin } from './rotas/admin.js'
import { rotasInternas } from './rotas/internas.js'
import { registrarRotasSaude } from './rotas/saude.js'
import { naoGuardarResposta, registrarTempoResposta } from './middlewares/desempenho.js'
import { ambiente } from './config/ambiente.js'

export function criarApp() {
  const app = express()
  app.disable('x-powered-by')
  // Um proxy confiável (Render) só quando ele existe de verdade:
  // é o que faz rate limit enxergar o IP real e requisicao.secure
  // refletir o HTTPS original. Fora disso, X-Forwarded-* de
  // qualquer cliente é ignorado.
  app.set('trust proxy', ambiente.confiarProxy ? 1 : false)

  app.use(registrarTempoResposta)
  app.use(cabecalhosSeguranca)
  app.use(naoGuardarResposta)
  app.use(corsConfigurado)
  // Os crons internos não enviam corpo: pular o parser JSON nessas
  // rotas evita erro de corpo virar resposta JSON para o cron e
  // mantém o contrato de responder só com o status HTTP.
  const lerJson = express.json({ limit: '64kb' })
  app.use((requisicao, resposta, proximo) => {
    if (
      requisicao.path === '/api/interno/lembretes-push/processar' ||
      requisicao.path === '/api/interno/agendamentos/concluir-vencidos' ||
      requisicao.path === '/api/interno/notificacoes/limpar-antigas'
    ) {
      return proximo()
    }
    return lerJson(requisicao, resposta, proximo)
  })
  app.use(limiteGlobal)

  // Saúde pública (/health, /api/health e /api/saude): primeira
  // consulta da tela de carregamento dos frontends e do Render.
  registrarRotasSaude(app)

  app.use('/api/interno', rotasInternas)
  app.use('/api/publico', rotasPublicas)
  app.use('/api/admin', rotasAdmin)

  app.use(rotaNaoEncontrada)
  app.use(tratarErros)
  return app
}
