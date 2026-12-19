/**
 * Rotas públicas de saúde do backend.
 *
 * São a primeira consulta dos frontends (app do cliente e
 * dashboard): a tela de carregamento só fecha quando uma delas
 * responde HTTP 200 com { status: 'ok' }.
 *
 * Segurança e leveza:
 * - públicas de propósito, sem autenticação e sem cookie;
 * - resposta mínima, sem versão, infra ou qualquer dado sensível;
 * - a checagem do banco (SELECT 1) fica em cache por 5s, com
 *   coalescência, para o polling dos frontends e o health check
 *   do Render não virarem consulta constante ao Supabase;
 * - rate limit próprio e generoso (limiteSaude), separado do
 *   limite global, para as novas tentativas da tela de
 *   carregamento não serem bloqueadas junto das demais rotas.
 *
 * /health é o caminho principal; /api/health e /api/saude são
 * aliases do mesmo comportamento (o último já era usado pelo
 * Render e continua funcionando igual).
 */
import { consultar } from '../database/conexao.js'
import { assincrono } from '../middlewares/erros.js'
import { limiteSaude } from '../middlewares/seguranca.js'

export const CAMINHOS_SAUDE = ['/health', '/api/health', '/api/saude']

/**
 * Registra as rotas de saúde na aplicação.
 * `consultarBanco` é injetável só para os testes não dependerem
 * de um PostgreSQL real.
 */
export function registrarRotasSaude(app, consultarBanco = () => consultar('SELECT 1')) {
  // Sucesso e falha ficam 5s em cache, com uma consulta só para
  // chamadas simultâneas: banco fora do ar não vira enxurrada de
  // SELECT 1 do polling dos frontends e do health check.
  let resultadoEmCache = null
  let consultaEmAndamento = null
  async function conferirBanco() {
    if (resultadoEmCache && resultadoEmCache.expiraEm > Date.now()) {
      if (resultadoEmCache.erro) throw resultadoEmCache.erro
      return
    }
    consultaEmAndamento ??= (async () => {
      try {
        await consultarBanco()
        resultadoEmCache = { erro: null, expiraEm: Date.now() + 5_000 }
      } catch (erro) {
        resultadoEmCache = { erro, expiraEm: Date.now() + 5_000 }
        throw erro
      } finally {
        consultaEmAndamento = null
      }
    })()
    return consultaEmAndamento
  }
  const responderSaude = assincrono(async (_requisicao, resposta) => {
    await conferirBanco()
    resposta.set('Cache-Control', 'no-store')
    resposta.json({ status: 'ok' })
  })

  for (const caminho of CAMINHOS_SAUDE) {
    app.get(caminho, limiteSaude, responderSaude)
  }
}
