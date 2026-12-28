/**
 * Rotas públicas do app do cliente.
 * Somente leitura do catálogo/disponibilidade e criação/cancelamento
 * do próprio agendamento, sempre com validação e rate limit.
 */
import { Router } from 'express'
import { assincrono } from '../middlewares/erros.js'
import { limiteAgendamento, limiteLeituraPublica, limiteInscricaoPush, limiteTelefoneCliente } from '../middlewares/seguranca.js'
import { listarBarbeiros, listarServicos, resumoPublico } from '../modulos/catalogo/catalogo.servico.js'
import { buscarFotoBarbeiro } from '../modulos/catalogo/foto-barbeiro.js'
import { listarAvisosVigentes } from '../modulos/avisos/avisos.servico.js'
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

// Catálogo público sempre revalida antes de reutilizar a cópia.
// Assim, nome, preço, serviço ou foto alterados no painel aparecem
// na próxima abertura; se nada mudou, o ETag permite responder 304
// sem baixar o corpo de novo. O cache curto com coalescência fica
// só no servidor e é invalidado imediatamente em toda escrita.
function cachePublico(resposta) {
  resposta.set('Cache-Control', 'public, max-age=0, must-revalidate')
}

rotasPublicas.get(
  '/loja',
  limiteLeituraPublica,
  assincrono(async (_requisicao, resposta) => {
    cachePublico(resposta)
    resposta.json(await resumoPublico())
  }),
)

// Avisos vigentes do dia: revalidam como o catálogo, para aviso
// novo ou desativado no painel aparecer na próxima abertura.
rotasPublicas.get(
  '/avisos',
  limiteLeituraPublica,
  assincrono(async (_requisicao, resposta) => {
    cachePublico(resposta)
    resposta.json({ avisos: await listarAvisosVigentes() })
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

// Foto enviada do profissional, servida do banco já em WebP
// limitado. A URL carrega a versão do conteúdo (checksum), então o
// cache pode ser longo e imutável: trocar a foto muda a URL.
// Miniatura com ?tamanho=miniatura para cards pequenos.
rotasPublicas.get(
  '/barbeiros/:id/foto',
  limiteLeituraPublica,
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    const miniatura = requisicao.query.tamanho === 'miniatura'
    const foto = await buscarFotoBarbeiro(id, { miniatura })
    if (!foto) {
      return resposta.status(404).json({
        erro: { codigo: 'foto_nao_encontrada', mensagem: 'Foto não encontrada.' },
      })
    }
    const etag = `"${foto.checksum}${miniatura ? '-miniatura' : ''}"`
    resposta.set({
      'Content-Type': foto.tipo_mime,
      'Content-Length': foto.conteudo.length,
      'Content-Disposition': 'inline; filename="foto-profissional.webp"',
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
      // Os frontends vivem em origens diferentes da API; sem isto o
      // navegador bloquearia a foto dentro da página do cliente.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
    if (requisicao.get('if-none-match') === etag) return resposta.status(304).end()
    return resposta.send(foto.conteudo)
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
    // Horário ocupado precisa sumir imediatamente: navegador e
    // intermediários não guardam a grade. No servidor, a coalescência
    // de poucos segundos absorve rajadas e toda escrita invalida.
    resposta.set('Cache-Control', 'no-store')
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
  limiteTelefoneCliente,
  assincrono(async (requisicao, resposta) => {
    const { telefone: numero } = z.object({ telefone }).parse(requisicao.query)
    resposta.json({ agendamentos: await listarAgendamentosDoCliente(numero) })
  }),
)

rotasPublicas.patch(
  '/agendamentos/:id/cancelar',
  limiteTelefoneCliente,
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
