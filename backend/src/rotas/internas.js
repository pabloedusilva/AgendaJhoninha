/**
 * Rotas internas servidor-a-servidor.
 *
 * O cron externo chama o processador de lembretes push a cada
 * minuto e, de quebra, acorda a API gratuita do Render. A rota só
 * existe com SEGREDO_CRON_LEMBRETES_PUSH configurado e exige o
 * segredo no cabeçalho Authorization (nunca na URL, que vaza em
 * log). A comparação usa hash + timingSafeEqual para não vazar o
 * segredo por tempo de resposta.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { ambiente } from '../config/ambiente.js'
import { limiteCronInterno } from '../middlewares/seguranca.js'
import { processarLembretesPush } from '../modulos/notificacoes-push/lembretes.servico.js'
import { ErroAplicacao } from '../utilitarios/erros.js'

const impressao = (valor) => createHash('sha256').update(valor).digest()

export function segredoCronValido(cabecalho, segredo = ambiente.SEGREDO_CRON_LEMBRETES_PUSH) {
 if (!segredo || typeof cabecalho !== 'string') return false
 const casamento = /^Bearer (\S+)$/.exec(cabecalho)
 if (!casamento) return false
 return timingSafeEqual(impressao(casamento[1]), impressao(segredo))
}

export const rotasInternas = Router()

rotasInternas.post('/lembretes-push/processar', limiteCronInterno, async (requisicao, resposta, proximo) => {
 try {
 if (!ambiente.SEGREDO_CRON_LEMBRETES_PUSH) {
 // Sem segredo configurado, a rota se comporta como inexistente.
 return proximo(new ErroAplicacao(404, 'rota_nao_encontrada', 'Rota não encontrada.'))
 }
 if (!segredoCronValido(requisicao.get('authorization'))) {
 return proximo(new ErroAplicacao(401, 'nao_autorizado', 'Não autorizado.'))
 }
 const resumo = await processarLembretesPush()
 return resposta.json({ ok: true, ...resumo })
 } catch (erro) {
 return proximo(erro)
 }
})
