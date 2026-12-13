/**
 * Rotas públicas do app do cliente.
 * Somente leitura do catálogo/disponibilidade e criação/cancelamento
 * do próprio agendamento, sempre com validação e rate limit.
 */
import { Router } from 'express'
import { assincrono } from '../middlewares/erros.js'
import { limiteAgendamento, limiteLeituraPublica, limiteInscricaoPush } from '../middlewares/seguranca.js'
import { listarBarbeiros, listarServicos, resumoPublico } from '../modulos/catalogo/catalogo.servico.js'
import { horariosDoDia } from '../modulos/disponibilidade/disponibilidade.servico.js'
import {
  cancelarAgendamentoDoCliente,
  criarAgendamento,
  listarAgendamentosDoCliente,
} from '../modulos/agendamentos/agendamentos.servico.js'
import {
  dataLocal,
  esquemaCancelarCliente,
  esquemaNovoAgendamento,
  esquemaRegistrarPushCliente,
  esquemaRemoverPushCliente,
  telefone,
  uuid,
} from './validacoes.js'
import {
  chavePublicaVapid,
  consultarInscricao,
  pushConfigurado,
  registrarInscricao,
  removerInscricao,
} from '../modulos/notificacoes-push/notificacoes-push.servico.js'
import { z } from 'zod'

export const rotasPublicas = Router()

// Catálogo público muda raramente: navegador/CDN podem reutilizar a
// resposta por 30s (e servir a anterior por mais 60s enquanto
// revalidam), tirando carga repetida da API e do banco. O ETag do
// Express continua valendo para revalidação barata (304).
function cachePublico(resposta, segundos = 30) {
  resposta.set('Cache-Control', `public, max-age=${segundos}, stale-while-revalidate=60`)
}

rotasPublicas.get(
  '/loja',
  limiteLeituraPublica,
  assincrono(async (_requisicao, resposta) => {
    cachePublico(resposta)
    resposta.json(await resumoPublico())
  }),
)

rotasPublicas.get(
  '/barbeiros',
  limiteLeituraPublica,
  assincrono(async (_requisicao, resposta) => {
    cachePublico(resposta)
    resposta.json({ barbeiros: await listarBarbeiros() })
  }),
)

rotasPublicas.get(
  '/servicos',
  limiteLeituraPublica,
  assincrono(async (_requisicao, resposta) => {
    cachePublico(resposta)
    resposta.json({ servicos: await listarServicos() })
  }),
)

const esquemaDisponibilidade = z.object({
  barbeiroId: uuid,
  servicoId: uuid,
  data: dataLocal,
})

rotasPublicas.get(
  '/disponibilidade',
  limiteLeituraPublica,
  assincrono(async (requisicao, resposta) => {
    const consulta = esquemaDisponibilidade.parse(requisicao.query)
    // Grade muda com agendamentos: cache curtíssimo, só para absorver
    // rajadas idênticas; a criação sempre valida no banco.
    cachePublico(resposta, 5)
    resposta.json(await horariosDoDia(consulta))
  }),
)

rotasPublicas.post(
  '/agendamentos',
  limiteAgendamento,
  assincrono(async (requisicao, resposta) => {
    const dados = esquemaNovoAgendamento.parse(requisicao.body)
    const agendamento = await criarAgendamento(dados)
    resposta.status(201).json({ agendamento })
  }),
)

rotasPublicas.get(
  '/agendamentos',
  limiteLeituraPublica,
  assincrono(async (requisicao, resposta) => {
    const { telefone: numero } = z.object({ telefone }).parse(requisicao.query)
    resposta.json({ agendamentos: await listarAgendamentosDoCliente(numero) })
  }),
)

rotasPublicas.patch(
  '/agendamentos/:id/cancelar',
  limiteAgendamento,
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    const { telefone: numero } = esquemaCancelarCliente.parse(requisicao.body)
    resposta.json({ agendamento: await cancelarAgendamentoDoCliente(id, numero) })
  }),
)

// --- Notificações push do cliente -------------------------------------
// O cliente ativa no aparelho dele e é identificado pelo telefone.
// A chave pública VAPID pode ser exposta; a privada nunca sai do servidor.

rotasPublicas.get('/notificacoes-push/chave-publica', (_requisicao, resposta) => {
  resposta.json({ configurado: pushConfigurado(), chavePublica: chavePublicaVapid() })
})

rotasPublicas.post(
  '/notificacoes-push/inscricoes',
  limiteInscricaoPush,
  assincrono(async (requisicao, resposta) => {
    const { telefone: numero, inscricao } = esquemaRegistrarPushCliente.parse(requisicao.body)
    const resultado = await registrarInscricao(
      { tipo: 'cliente', telefone: numero },
      inscricao,
      requisicao.get('user-agent'),
    )
    resposta.status(201).json(resultado)
  }),
)

rotasPublicas.post(
  '/notificacoes-push/inscricoes/status',
  limiteInscricaoPush,
  assincrono(async (requisicao, resposta) => {
    const { telefone: numero, endpoint } = esquemaRemoverPushCliente.parse(requisicao.body)
    resposta.json(await consultarInscricao({ tipo: 'cliente', telefone: numero }, endpoint))
  }),
)

rotasPublicas.delete(
  '/notificacoes-push/inscricoes',
  limiteInscricaoPush,
  assincrono(async (requisicao, resposta) => {
    const { telefone: numero, endpoint } = esquemaRemoverPushCliente.parse(requisicao.body)
    resposta.json(await removerInscricao({ tipo: 'cliente', telefone: numero }, endpoint))
  }),
)
