/**
 * Rotas do painel administrativo.
 * Todas exigem access token de admin, exceto login/refresh/logout,
 * que são protegidas por rate limit e verificação de Origin.
 */
import express, { Router } from 'express'
import { assincrono } from '../middlewares/erros.js'
import { exigirAdmin } from '../middlewares/autenticacao.js'
import {
  exigirOrigemPermitida,
  limiteContaSensivel,
  limiteLogin,
  limiteLoginConta,
  limiteSessao,
  limiteInscricaoPush,
  limiteUploadFoto,
} from '../middlewares/seguranca.js'
import {
  NOME_COOKIE_REFRESH,
  login,
  logout,
  opcoesCookieRefresh,
  renovarSessao,
  trocarSenha,
  trocarUsuario,
} from '../modulos/autenticacao/autenticacao.servico.js'
import {
  atualizarBarbeiro,
  atualizarPerfil,
  atualizarServico,
  criarBarbeiro,
  criarBloqueio,
  criarServico,
  definirFuncionamento,
  desativarBarbeiro,
  desativarServico,
  estatisticas,
  listarBarbeiros,
  listarBloqueios,
  listarFuncionamento,
  listarServicos,
  obterPerfil,
  removerBloqueio,
} from '../modulos/catalogo/catalogo.servico.js'
import {
  LIMITE_UPLOAD_BYTES,
  removerFotoBarbeiro,
  salvarFotoBarbeiro,
} from '../modulos/catalogo/foto-barbeiro.js'
import {
  alterarStatusAgendamento,
  buscarAgendamentoAdmin,
  criarAgendamento,
  listarAgendamentosAdmin,
} from '../modulos/agendamentos/agendamentos.servico.js'
import {
  atualizarAviso,
  criarAviso,
  listarAvisosAdmin,
  removerAviso,
} from '../modulos/avisos/avisos.servico.js'
import { gerarRelatorio } from '../modulos/relatorios/relatorios.servico.js'
import {
  listarNotificacoes,
  marcarNotificacaoLida,
  marcarTodasNotificacoesLidas,
  ocultarNotificacao,
  ocultarTodasNotificacoes,
} from '../modulos/notificacoes/notificacoes.servico.js'
import {
  dataLocal,
  esquemaAtualizarBarbeiro,
  esquemaAtualizarServico,
  esquemaAviso,
  esquemaBarbeiro,
  esquemaBloqueio,
  esquemaFuncionamento,
  esquemaLogin,
  esquemaNovoAgendamento,
  esquemaPerfil,
  esquemaRegistrarPushAdmin,
  esquemaRelatorio,
  esquemaRemoverPushAdmin,
  esquemaServico,
  esquemaStatus,
  esquemaTrocarSenha,
  esquemaTrocarUsuario,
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

export const rotasAdmin = Router()

function lerCookie(requisicao, nome) {
  const cabecalho = requisicao.get('cookie') ?? ''
  for (const parte of cabecalho.split(';')) {
    const [chave, ...resto] = parte.trim().split('=')
    if (chave === nome) return decodeURIComponent(resto.join('='))
  }
  return undefined
}

function responderSessao(requisicao, resposta, sessao) {
  resposta.cookie(
    NOME_COOKIE_REFRESH,
    sessao.refreshToken,
    opcoesCookieRefresh({
      persistente: sessao.persistente,
      expiraEm: sessao.expiraEm,
      // Atrás do proxy do Render, requisicao.secure reflete o HTTPS
      // original (trust proxy): o cookie nasce cross-site mesmo se
      // NODE_ENV não estiver como production no painel.
      requisicaoSegura: requisicao.secure,
    }),
  )
  resposta.json({ accessToken: sessao.accessToken, administrador: sessao.administrador })
}

// --- Autenticação -----------------------------------------------------

rotasAdmin.post(
  '/autenticacao/login',
  limiteLogin,
  limiteLoginConta,
  exigirOrigemPermitida,
  assincrono(async (requisicao, resposta) => {
    const { usuario, senha, manterConectado } = esquemaLogin.parse(requisicao.body)
    responderSessao(requisicao, resposta, await login(usuario, senha, { manterConectado }))
  }),
)

rotasAdmin.post(
  '/autenticacao/renovar',
  limiteSessao,
  exigirOrigemPermitida,
  assincrono(async (requisicao, resposta) => {
    responderSessao(requisicao, resposta, await renovarSessao(lerCookie(requisicao, NOME_COOKIE_REFRESH)))
  }),
)

rotasAdmin.post(
  '/autenticacao/logout',
  limiteSessao,
  exigirOrigemPermitida,
  assincrono(async (requisicao, resposta) => {
    await logout(lerCookie(requisicao, NOME_COOKIE_REFRESH))
    resposta.clearCookie(NOME_COOKIE_REFRESH, {
      ...opcoesCookieRefresh({ requisicaoSegura: requisicao.secure }),
      maxAge: undefined,
    })
    resposta.status(204).end()
  }),
)

// Daqui para baixo, tudo exige admin autenticado.
rotasAdmin.use(exigirAdmin)

rotasAdmin.get('/autenticacao/eu', (requisicao, resposta) => {
  resposta.json({ administrador: requisicao.administrador })
})

// Trocar senha/usuário exige a senha atual, revoga as outras
// sessões e mantém a atual válida (nova sessão na resposta).
// Senha atual errada retorna erro claro sem encerrar a sessão.
rotasAdmin.put(
  '/autenticacao/senha',
  limiteContaSensivel,
  exigirOrigemPermitida,
  assincrono(async (requisicao, resposta) => {
    const { senhaAtual, novaSenha } = esquemaTrocarSenha.parse(requisicao.body)
    responderSessao(
      requisicao,
      resposta,
      await trocarSenha(
        requisicao.administrador.id,
        senhaAtual,
        novaSenha,
        lerCookie(requisicao, NOME_COOKIE_REFRESH),
      ),
    )
  }),
)

rotasAdmin.put(
  '/autenticacao/usuario',
  limiteContaSensivel,
  exigirOrigemPermitida,
  assincrono(async (requisicao, resposta) => {
    const { novoUsuario, senhaAtual } = esquemaTrocarUsuario.parse(requisicao.body)
    responderSessao(
      requisicao,
      resposta,
      await trocarUsuario(
        requisicao.administrador.id,
        novoUsuario,
        senhaAtual,
        lerCookie(requisicao, NOME_COOKIE_REFRESH),
      ),
    )
  }),
)

// --- Agendamentos -----------------------------------------------------

const esquemaListaAdmin = z.object({
  data: dataLocal.optional(),
  status: z.enum(['confirmado', 'concluido', 'cancelado', 'faltou']).optional(),
  barbeiroId: uuid.optional(),
  limite: z.coerce.number().int().min(1).max(500).default(100),
  deslocamento: z.coerce.number().int().min(0).max(10_000).default(0),
})

rotasAdmin.get(
  '/agendamentos',
  assincrono(async (requisicao, resposta) => {
    const consulta = esquemaListaAdmin.parse(requisicao.query)
    resposta.json({ agendamentos: await listarAgendamentosAdmin(consulta) })
  }),
)

rotasAdmin.post(
  '/agendamentos',
  assincrono(async (requisicao, resposta) => {
    const dados = esquemaNovoAgendamento.parse(requisicao.body)
    resposta.status(201).json({ agendamento: await criarAgendamento(dados, { origem: 'admin' }) })
  }),
)

rotasAdmin.get(
  '/agendamentos/:id',
  assincrono(async (requisicao, resposta) => {
    resposta.json({ agendamento: await buscarAgendamentoAdmin(uuid.parse(requisicao.params.id)) })
  }),
)

rotasAdmin.patch(
  '/agendamentos/:id/status',
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    const { status } = esquemaStatus.parse(requisicao.body)
    resposta.json({ agendamento: await alterarStatusAgendamento(id, status) })
  }),
)

// --- Barbeiros e serviços ---------------------------------------------

rotasAdmin.get(
  '/barbeiros',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ barbeiros: await listarBarbeiros({ apenasAtivos: false }) })
  }),
)

rotasAdmin.post(
  '/barbeiros',
  assincrono(async (requisicao, resposta) => {
    resposta.status(201).json({ barbeiro: await criarBarbeiro(esquemaBarbeiro.parse(requisicao.body)) })
  }),
)

rotasAdmin.patch(
  '/barbeiros/:id',
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    resposta.json({ barbeiro: await atualizarBarbeiro(id, esquemaAtualizarBarbeiro.parse(requisicao.body)) })
  }),
)

rotasAdmin.delete(
  '/barbeiros/:id',
  assincrono(async (requisicao, resposta) => {
    resposta.json({ barbeiro: await desativarBarbeiro(uuid.parse(requisicao.params.id)) })
  }),
)

// Foto do profissional enviada do aparelho: o corpo é o arquivo
// binário direto, sem multipart e sem nome de arquivo — nada do
// cliente vira caminho no servidor. O teto de 5 MB é aplicado na
// leitura do corpo, antes de qualquer processamento; tipo real,
// dimensões e reprocessamento em WebP limitado ficam no serviço.
// Origin obrigatória porque a dashboard é a única cliente e a
// requisição muda estado com credencial de administrador.
const lerFotoEnviada = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: LIMITE_UPLOAD_BYTES,
})

rotasAdmin.put(
  '/barbeiros/:id/foto',
  limiteUploadFoto,
  exigirOrigemPermitida,
  (requisicao, resposta, proximo) => {
    lerFotoEnviada(requisicao, resposta, (erro) => {
      if (erro?.type === 'entity.too.large') {
        return resposta.status(413).json({
          erro: {
            codigo: 'foto_muito_grande',
            mensagem: 'A foto passa de 5 MB. Escolha uma imagem menor.',
          },
        })
      }
      return proximo(erro)
    })
  },
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    const foto = await salvarFotoBarbeiro(id, requisicao.body)
    resposta.json({ foto })
  }),
)

// "Sem imagem" no modal: apaga a foto enviada e a URL antiga; a
// tela passa a mostrar a imagem padrão do profissional.
rotasAdmin.delete(
  '/barbeiros/:id/foto',
  limiteUploadFoto,
  exigirOrigemPermitida,
  assincrono(async (requisicao, resposta) => {
    await removerFotoBarbeiro(uuid.parse(requisicao.params.id))
    resposta.status(204).end()
  }),
)

rotasAdmin.get(
  '/servicos',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ servicos: await listarServicos({ apenasAtivos: false }) })
  }),
)

rotasAdmin.post(
  '/servicos',
  assincrono(async (requisicao, resposta) => {
    resposta.status(201).json({ servico: await criarServico(esquemaServico.parse(requisicao.body)) })
  }),
)

rotasAdmin.patch(
  '/servicos/:id',
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    resposta.json({ servico: await atualizarServico(id, esquemaAtualizarServico.parse(requisicao.body)) })
  }),
)

rotasAdmin.delete(
  '/servicos/:id',
  assincrono(async (requisicao, resposta) => {
    resposta.json({ servico: await desativarServico(uuid.parse(requisicao.params.id)) })
  }),
)

// --- Funcionamento, bloqueios, perfil, notificações, estatísticas -----

rotasAdmin.get(
  '/barbeiros/:id/funcionamento',
  assincrono(async (requisicao, resposta) => {
    resposta.json({ periodos: await listarFuncionamento(uuid.parse(requisicao.params.id)) })
  }),
)

rotasAdmin.put(
  '/barbeiros/:id/funcionamento',
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    const { periodos } = esquemaFuncionamento.parse(requisicao.body)
    resposta.json({ periodos: await definirFuncionamento(id, periodos) })
  }),
)

rotasAdmin.get(
  '/bloqueios',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ bloqueios: await listarBloqueios() })
  }),
)

rotasAdmin.post(
  '/bloqueios',
  assincrono(async (requisicao, resposta) => {
    resposta.status(201).json({ bloqueio: await criarBloqueio(esquemaBloqueio.parse(requisicao.body)) })
  }),
)

rotasAdmin.delete(
  '/bloqueios/:id',
  assincrono(async (requisicao, resposta) => {
    await removerBloqueio(uuid.parse(requisicao.params.id))
    resposta.status(204).end()
  }),
)

rotasAdmin.get(
  '/perfil',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ perfil: await obterPerfil() })
  }),
)

rotasAdmin.put(
  '/perfil',
  assincrono(async (requisicao, resposta) => {
    resposta.json({ perfil: await atualizarPerfil(esquemaPerfil.parse(requisicao.body)) })
  }),
)

rotasAdmin.get(
  '/notificacoes',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ notificacoes: await listarNotificacoes() })
  }),
)

rotasAdmin.patch(
  '/notificacoes/lidas',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ marcadas: await marcarTodasNotificacoesLidas() })
  }),
)

// Remover do modal não apaga do banco: só oculta da exibição
// (arrastar para o lado = uma; "remover todas" = todas de uma vez).
rotasAdmin.patch(
  '/notificacoes/ocultadas',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ removidas: await ocultarTodasNotificacoes() })
  }),
)

rotasAdmin.patch(
  '/notificacoes/:id/ocultada',
  assincrono(async (requisicao, resposta) => {
    await ocultarNotificacao(uuid.parse(requisicao.params.id))
    resposta.status(204).end()
  }),
)

rotasAdmin.patch(
  '/notificacoes/:id/lida',
  assincrono(async (requisicao, resposta) => {
    await marcarNotificacaoLida(uuid.parse(requisicao.params.id))
    resposta.status(204).end()
  }),
)

rotasAdmin.get(
  '/estatisticas',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ estatisticas: await estatisticas() })
  }),
)

// Relatório completo da dashboard. Fica abaixo do exigirAdmin,
// aceita somente o período local validado e devolve agregados,
// sem telefone nem histórico bruto de clientes.
rotasAdmin.get(
  '/relatorios',
  assincrono(async (requisicao, resposta) => {
    const periodo = esquemaRelatorio.parse(requisicao.query)
    resposta.json({ relatorio: await gerarRelatorio(periodo) })
  }),
)

// --- Avisos aos clientes ----------------------------------------------
// CRUD simples do modal que o cliente vê ao abrir o app. A rota
// pública só devolve os vigentes; aqui o painel enxerga todos.

rotasAdmin.get(
  '/avisos',
  assincrono(async (_requisicao, resposta) => {
    resposta.json({ avisos: await listarAvisosAdmin() })
  }),
)

rotasAdmin.post(
  '/avisos',
  assincrono(async (requisicao, resposta) => {
    resposta.status(201).json({ aviso: await criarAviso(esquemaAviso.parse(requisicao.body)) })
  }),
)

rotasAdmin.patch(
  '/avisos/:id',
  assincrono(async (requisicao, resposta) => {
    const id = uuid.parse(requisicao.params.id)
    resposta.json({ aviso: await atualizarAviso(id, esquemaAviso.parse(requisicao.body)) })
  }),
)

rotasAdmin.delete(
  '/avisos/:id',
  assincrono(async (requisicao, resposta) => {
    resposta.json(await removerAviso(uuid.parse(requisicao.params.id)))
  }),
)

// --- Notificações push do administrador -------------------------------
// Todas atrás do exigirAdmin acima: a inscrição fica vinculada ao
// administrador autenticado, nunca a um id vindo do corpo.

rotasAdmin.get('/notificacoes-push/chave-publica', (_requisicao, resposta) => {
  resposta.json({ configurado: pushConfigurado(), chavePublica: chavePublicaVapid() })
})

rotasAdmin.post(
  '/notificacoes-push/inscricoes',
  limiteInscricaoPush,
  assincrono(async (requisicao, resposta) => {
    const { inscricao } = esquemaRegistrarPushAdmin.parse(requisicao.body)
    const resultado = await registrarInscricao(
      { tipo: 'admin', administradorId: requisicao.administrador.id },
      inscricao,
      requisicao.get('user-agent'),
    )
    resposta.status(201).json(resultado)
  }),
)

rotasAdmin.post(
  '/notificacoes-push/inscricoes/status',
  limiteInscricaoPush,
  assincrono(async (requisicao, resposta) => {
    const { endpoint } = esquemaRemoverPushAdmin.parse(requisicao.body)
    resposta.json(
      await consultarInscricao(
        { tipo: 'admin', administradorId: requisicao.administrador.id },
        endpoint,
      ),
    )
  }),
)

rotasAdmin.delete(
  '/notificacoes-push/inscricoes',
  limiteInscricaoPush,
  assincrono(async (requisicao, resposta) => {
    const { endpoint } = esquemaRemoverPushAdmin.parse(requisicao.body)
    resposta.json(
      await removerInscricao(
        { tipo: 'admin', administradorId: requisicao.administrador.id },
        endpoint,
      ),
    )
  }),
)
