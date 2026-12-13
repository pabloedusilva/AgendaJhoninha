/**
 * Montagem da aplicação Express.
 * Separada do servidor para permitir testes sem abrir porta.
 */
import express from 'express'
import { consultar } from './database/conexao.js'
import { criarCache } from './utilitarios/cache.js'
import { rotaNaoEncontrada, tratarErros, assincrono } from './middlewares/erros.js'
import { cabecalhosSeguranca, corsConfigurado, limiteGlobal } from './middlewares/seguranca.js'
import { rotasPublicas } from './rotas/publicas.js'
import { rotasAdmin } from './rotas/admin.js'

export function criarApp() {
  const app = express()
  app.disable('x-powered-by')
  // Render fica atrás de um proxy; necessário para rate limit por IP real.
  app.set('trust proxy', 1)

  app.use(cabecalhosSeguranca)
  app.use(corsConfigurado)
  app.use(express.json({ limit: '64kb' }))
  app.use(limiteGlobal)

  // O health check do Render bate com frequência; o resultado fica
  // em cache por 5s (com coalescência) para não virar consulta
  // constante ao banco, sem esconder uma queda por mais que isso.
  const cacheSaude = criarCache()
  app.get(
    '/api/saude',
    assincrono(async (_requisicao, resposta) => {
      await cacheSaude.obter('saude', 5_000, () => consultar('SELECT 1'))
      resposta.set('Cache-Control', 'no-store')
      resposta.json({ status: 'ok' })
    }),
  )

  app.use('/api/publico', rotasPublicas)
  app.use('/api/admin', rotasAdmin)

  app.use(rotaNaoEncontrada)
  app.use(tratarErros)
  return app
}
