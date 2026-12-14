/**
 * Notificações push (Web Push) do cliente e do administrador.
 *
 * Como funciona:
 * - Cada aparelho que ativa as notificações guarda uma inscrição no
 *   banco (endpoint + chaves públicas do navegador). A chave privada
 *   VAPID vive só em variável de ambiente do servidor.
 * - Eventos de agendamento chamam `notificarEventoAgendamento`, que
 *   apenas enfileira o envio: a requisição principal nunca espera o
 *   push e nunca falha por causa dele.
 * - A fila em processo limita a concorrência, tenta de novo com
 *   espera crescente em falha transitória e remove inscrições que o
 *   serviço de push declara expiradas (HTTP 404/410).
 * - Sem VAPID configurado, tudo degrada graciosamente: a API sobe,
 *   as rotas de inscrição respondem e nenhum push é enviado.
 *
 * Segurança:
 * - endpoint tratado como segredo: nunca aparece inteiro em log e é
 *   exigido para cancelar/consultar a própria inscrição;
 * - cliente só recebe push do próprio telefone; admin só com login;
 * - limite de inscrições ativas por pessoa, para não acumular lixo;
 * - SQL sempre parametrizado.
 */
import * as webpush from 'web-push'
import { ambiente } from '../../config/ambiente.js'
import { consultar } from '../../database/conexao.js'
import { notificacoesDoEvento, payloadDaNotificacao } from './eventos.js'

const MAX_INSCRICOES_POR_PESSOA = 10
const CONCORRENCIA_ENVIO = 5
const TENTATIVAS_ENVIO = 3
const ESPERA_BASE_MS = 1_000
// Janela em que o mesmo evento do mesmo agendamento não é reenviado
// (protege contra retry da requisição que disparou o evento).
const JANELA_DEDUPE_MS = 10 * 60_000

let vapidConfigurado = false

/** O push só está ativo com o trio VAPID completo no ambiente. */
export function pushConfigurado() {
  return Boolean(
    ambiente.VAPID_PUBLIC_KEY && ambiente.VAPID_PRIVATE_KEY && ambiente.VAPID_SUBJECT,
  )
}

/** Chave pública VAPID (pode ir para o navegador) ou null. */
export function chavePublicaVapid() {
  return pushConfigurado() ? ambiente.VAPID_PUBLIC_KEY : null
}

function garantirVapid() {
  if (!pushConfigurado()) return false
  if (!vapidConfigurado) {
    webpush.setVapidDetails(
      ambiente.VAPID_SUBJECT,
      ambiente.VAPID_PUBLIC_KEY,
      ambiente.VAPID_PRIVATE_KEY,
    )
    vapidConfigurado = true
  }
  return true
}

/** Identificação curta e segura do endpoint para logs. */
function endpointResumido(endpoint) {
  try {
    return new URL(endpoint).host
  } catch {
    return 'endpoint-invalido'
  }
}

// ---------------------------------------------------------------------
// Inscrições
// ---------------------------------------------------------------------

async function limitarInscricoesDaPessoa(tipo, telefone, administradorId) {
  // Mantém só as inscrições ativas mais recentes da pessoa.
  await consultar(
    `UPDATE inscricoes_push SET ativa = FALSE, atualizado_em = now()
      WHERE tipo = $1
        AND ($2::text IS NULL OR telefone = $2)
        AND ($3::uuid IS NULL OR administrador_id = $3)
        AND ativa
        AND id NOT IN (
          SELECT id FROM inscricoes_push
           WHERE tipo = $1
             AND ($2::text IS NULL OR telefone = $2)
             AND ($3::uuid IS NULL OR administrador_id = $3)
             AND ativa
           ORDER BY atualizado_em DESC
           LIMIT $4
        )`,
    [tipo, telefone, administradorId, MAX_INSCRICOES_POR_PESSOA],
  )
}

/**
 * Envia notificação de boas-vindas confirmando a ativação das notificações.
 * Executado de forma assíncrona sem bloquear o registro.
 */
async function enviarNotificacaoBoasVindas(dono, inscricao) {
  if (!garantirVapid()) return

  const mensagem = dono.tipo === 'cliente'
    ? {
        titulo: '🎉 Notificações Ativadas!',
        corpo: 'Você receberá atualizações sobre seus agendamentos na Jhoninha do Corte.',
        icone: '/assets/images/logos/jhoninhadocorte.png',
        badge: '/assets/images/logos/jhoninhadocorte.png',
      }
    : {
        titulo: '🎉 Notificações Ativadas!',
        corpo: 'Você receberá alertas sobre novos agendamentos e cancelamentos.',
        icone: '/assets/images/logos/jhoninhadocorte.png',
        badge: '/assets/images/logos/jhoninhadocorte.png',
      }

  const payload = JSON.stringify({
    title: mensagem.titulo,
    body: mensagem.corpo,
    icon: mensagem.icone,
    badge: mensagem.badge,
    tag: 'boas-vindas',
    requireInteraction: false,
    data: {
      url: dono.tipo === 'cliente' ? '/' : '/agendamentos',
      tipo: 'boas_vindas',
    },
  })

  const assinatura = {
    endpoint: inscricao.endpoint,
    keys: { p256dh: inscricao.keys.p256dh, auth: inscricao.keys.auth },
  }

  const opcoes = {
    TTL: 60 * 60, // 1 hora
    urgency: 'normal',
    topic: 'boas-vindas',
  }

  try {
    await webpush.sendNotification(assinatura, payload, opcoes)
  } catch (erro) {
    // Falha silenciosa: não impede o registro
    console.error(
      `Falha ao enviar boas-vindas para ${endpointResumido(inscricao.endpoint)}:`,
      erro?.statusCode ?? erro?.message ?? 'erro desconhecido',
    )
  }
}

/**
 * Registra (ou atualiza) a inscrição de um aparelho.
 * `dono` é { tipo: 'cliente', telefone } ou
 * { tipo: 'admin', administradorId }.
 * 
 * Envia notificação de boas-vindas para confirmar ativação.
 */
export async function registrarInscricao(dono, inscricao, userAgent) {
  const telefone = dono.tipo === 'cliente' ? dono.telefone : null
  const administradorId = dono.tipo === 'admin' ? dono.administradorId : null

  // Verifica se é uma inscrição nova ou reativação
  const { rows: existentes } = await consultar(
    `SELECT id, ativa FROM inscricoes_push WHERE endpoint = $1`,
    [inscricao.endpoint],
  )
  const ehNovaInscricao = existentes.length === 0 || !existentes[0].ativa

  await consultar(
    `INSERT INTO inscricoes_push
       (tipo, cliente_id, telefone, administrador_id, endpoint,
        chave_p256dh, chave_auth, user_agent, ativa, ultimo_uso_em)
     VALUES (
       $1,
       (SELECT id FROM clientes WHERE telefone = $2),
       $2, $3, $4, $5, $6, $7, TRUE, now()
     )
     ON CONFLICT (endpoint) DO UPDATE SET
       tipo = EXCLUDED.tipo,
       cliente_id = EXCLUDED.cliente_id,
       telefone = EXCLUDED.telefone,
       administrador_id = EXCLUDED.administrador_id,
       chave_p256dh = EXCLUDED.chave_p256dh,
       chave_auth = EXCLUDED.chave_auth,
       user_agent = EXCLUDED.user_agent,
       ativa = TRUE,
       falhas_consecutivas = 0,
       atualizado_em = now(),
       ultimo_uso_em = now()`,
    [
      dono.tipo,
      telefone,
      administradorId,
      inscricao.endpoint,
      inscricao.keys.p256dh,
      inscricao.keys.auth,
      userAgent ? String(userAgent).slice(0, 300) : null,
    ],
  )
  await limitarInscricoesDaPessoa(dono.tipo, telefone, administradorId)
  
  // Envia notificação de boas-vindas apenas para novas inscrições
  if (ehNovaInscricao) {
    enviarNotificacaoBoasVindas(dono, inscricao).catch(() => {})
  }
  
  return { inscrito: true, configurado: pushConfigurado() }
}

/**
 * Cancela a inscrição deste aparelho. Exige o endpoint (segredo da
 * inscrição) e o dono correspondente; sem isso, nada é removido.
 */
export async function removerInscricao(dono, endpoint) {
  const telefone = dono.tipo === 'cliente' ? dono.telefone : null
  const administradorId = dono.tipo === 'admin' ? dono.administradorId : null
  const { rowCount } = await consultar(
    `DELETE FROM inscricoes_push
      WHERE endpoint = $1 AND tipo = $2
        AND ($3::text IS NULL OR telefone = $3)
        AND ($4::uuid IS NULL OR administrador_id = $4)`,
    [endpoint, dono.tipo, telefone, administradorId],
  )
  return { removida: rowCount > 0 }
}

/** Diz se este aparelho está inscrito para este dono. */
export async function consultarInscricao(dono, endpoint) {
  const telefone = dono.tipo === 'cliente' ? dono.telefone : null
  const administradorId = dono.tipo === 'admin' ? dono.administradorId : null
  const { rows } = await consultar(
    `SELECT 1 FROM inscricoes_push
      WHERE endpoint = $1 AND tipo = $2 AND ativa
        AND ($3::text IS NULL OR telefone = $3)
        AND ($4::uuid IS NULL OR administrador_id = $4)`,
    [endpoint, dono.tipo, telefone, administradorId],
  )
  return { inscrito: rows.length > 0, configurado: pushConfigurado() }
}

/** Vincula inscrições do telefone ao cliente recém-criado/atualizado. */
export async function vincularInscricoesAoCliente(telefone) {
  await consultar(
    `UPDATE inscricoes_push
        SET cliente_id = (SELECT id FROM clientes WHERE telefone = $1),
            atualizado_em = now()
      WHERE tipo = 'cliente' AND telefone = $1 AND cliente_id IS NULL`,
    [telefone],
  )
}

// ---------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------

async function buscarInscricoes(notificacao, agendamento) {
  if (notificacao.destino === 'cliente') {
    const { rows } = await consultar(
      `SELECT id, endpoint, chave_p256dh, chave_auth FROM inscricoes_push
        WHERE tipo = 'cliente' AND telefone = $1 AND ativa
        ORDER BY atualizado_em DESC LIMIT $2`,
      [agendamento.clienteTelefone, MAX_INSCRICOES_POR_PESSOA],
    )
    return rows
  }
  const { rows } = await consultar(
    `SELECT id, endpoint, chave_p256dh, chave_auth FROM inscricoes_push
      WHERE tipo = 'admin' AND ativa
      ORDER BY atualizado_em DESC LIMIT 50`,
    [],
  )
  return rows
}

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms))

/**
 * Envia uma notificação para uma inscrição, com retry em falha
 * transitória. Inscrição expirada (404/410) é removida do banco.
 * Dependências injetáveis para teste.
 */
export async function enviarParaInscricao(
  inscricao,
  notificacao,
  {
    enviar = (assinatura, payload, opcoes) =>
      webpush.sendNotification(assinatura, payload, opcoes),
    remover = (id) => consultar('DELETE FROM inscricoes_push WHERE id = $1', [id]),
    registrarFalha = (id) =>
      consultar(
        `UPDATE inscricoes_push
            SET falhas_consecutivas = falhas_consecutivas + 1,
                ultima_falha_em = now(),
                ativa = falhas_consecutivas + 1 < 5,
                atualizado_em = now()
          WHERE id = $1`,
        [id],
      ),
    registrarSucesso = (id) =>
      consultar(
        `UPDATE inscricoes_push
            SET falhas_consecutivas = 0, ultimo_uso_em = now(), atualizado_em = now()
          WHERE id = $1`,
        [id],
      ),
    dormir = esperar,
  } = {},
) {
  const assinatura = {
    endpoint: inscricao.endpoint,
    keys: { p256dh: inscricao.chave_p256dh, auth: inscricao.chave_auth },
  }
  const payload = payloadDaNotificacao(notificacao)
  const opcoes = {
    TTL: notificacao.ttlSegundos ?? 24 * 60 * 60,
    urgency: notificacao.urgencia ?? 'normal',
    // Topic aceita só caracteres seguros e até 32: usa o id sem hífens.
    topic: String(notificacao.agendamentoId).replace(/-/g, '').slice(0, 32),
  }

  let ultimoErro
  for (let tentativa = 1; tentativa <= TENTATIVAS_ENVIO; tentativa += 1) {
    try {
      await enviar(assinatura, payload, opcoes)
      await registrarSucesso(inscricao.id).catch(() => {})
      return { entregue: true }
    } catch (erro) {
      ultimoErro = erro
      const status = erro?.statusCode
      if (status === 404 || status === 410) {
        // Aparelho desinscreveu ou a inscrição expirou: limpar.
        await remover(inscricao.id).catch(() => {})
        return { entregue: false, expirada: true }
      }
      const transitorio = status === 429 || (status >= 500 && status < 600) || !status
      if (!transitorio || tentativa === TENTATIVAS_ENVIO) break
      await dormir(ESPERA_BASE_MS * 2 ** (tentativa - 1))
    }
  }

  await registrarFalha(inscricao.id).catch(() => {})
  console.error(
    `Falha ao enviar push (${notificacao.evento}) para ${endpointResumido(inscricao.endpoint)}:`,
    ultimoErro?.statusCode ?? ultimoErro?.message ?? 'erro desconhecido',
  )
  return { entregue: false, expirada: false }
}

/** Envia para várias inscrições respeitando a concorrência máxima. */
export async function enviarParaInscricoes(inscricoes, notificacao, dependencias) {
  const resultados = []
  let indice = 0
  async function trabalhador() {
    while (indice < inscricoes.length) {
      const atual = inscricoes[indice]
      indice += 1
      resultados.push(await enviarParaInscricao(atual, notificacao, dependencias))
    }
  }
  const trabalhadores = Array.from(
    { length: Math.min(CONCORRENCIA_ENVIO, inscricoes.length) },
    () => trabalhador(),
  )
  await Promise.all(trabalhadores)
  return resultados
}

// ---------------------------------------------------------------------
// Fila e dedupe de eventos
// ---------------------------------------------------------------------

const eventosRecentes = new Map()

/** true se o evento ainda não foi enfileirado na janela de dedupe. */
export function registrarEventoSeNovo(chave, agora = Date.now()) {
  for (const [existente, instante] of eventosRecentes) {
    if (agora - instante > JANELA_DEDUPE_MS) eventosRecentes.delete(existente)
  }
  if (eventosRecentes.has(chave)) return false
  eventosRecentes.set(chave, agora)
  return true
}

const fila = []
let processandoFila = false

async function processarFila() {
  if (processandoFila) return
  processandoFila = true
  try {
    while (fila.length > 0) {
      const tarefa = fila.shift()
      try {
        await tarefa()
      } catch (erro) {
        // Push nunca derruba a API nem bloqueia os próximos envios.
        console.error('Falha ao processar notificação push:', erro?.message)
      }
    }
  } finally {
    processandoFila = false
  }
}

function enfileirar(tarefa) {
  fila.push(tarefa)
  // Fora do caminho da requisição principal.
  setImmediate(() => {
    processarFila().catch(() => {})
  })
}

/**
 * Ponto de entrada dos eventos de agendamento. Não lança erro e não
 * bloqueia quem chama: só enfileira os envios devidos.
 */
/**
 * Push equivalente a uma notificação interna do painel: mesmo título
 * e mesma mensagem que aparecem no sino do administrador. É o outro
 * lado do fluxo unificado — quem cria a notificação interna não
 * chama push separado, e o dedupe pelo id dela impede duplicidade
 * com qualquer outro disparo do mesmo fato.
 */
export function notificarPushAdmin({ id, titulo, mensagem, agendamentoId }) {
  try {
    if (!garantirVapid()) return { enfileiradas: 0, configurado: false }
    if (!registrarEventoSeNovo(`notificacao-admin:${id}`)) {
      return { enfileiradas: 0, configurado: true }
    }
    const notificacao = {
      evento: 'notificacao_admin',
      destino: 'admin',
      titulo,
      corpo: mensagem,
      icone: '/assets/images/logos/logo.png',
      badge: '/assets/images/logos/logo.png',
      tag: `agenda-jhoninha:notificacao:${id}`,
      // Destino interno fixo, nunca URL vinda do cliente.
      url: agendamentoId ? `/#/agendamentos/${agendamentoId}` : '/#/',
      agendamentoId: agendamentoId ?? id,
      urgencia: 'high',
      ttlSegundos: 24 * 60 * 60,
    }
    enfileirar(async () => {
      const inscricoes = await buscarInscricoes(notificacao, {})
      if (inscricoes.length > 0) {
        await enviarParaInscricoes(inscricoes, notificacao)
      }
    })
    return { enfileiradas: 1, configurado: true }
  } catch (erro) {
    console.error('Falha ao enfileirar push do administrador:', erro?.message)
    return { enfileiradas: 0, configurado: pushConfigurado() }
  }
}

export function notificarEventoAgendamento(evento, agendamento, opcoes = {}) {
  try {
    if (!garantirVapid()) return { enfileiradas: 0, configurado: false }
    const notificacoes = notificacoesDoEvento(evento, agendamento, opcoes)
    let enfileiradas = 0
    for (const notificacao of notificacoes) {
      const chave = `${notificacao.evento}:${agendamento.id}:${notificacao.destino}`
      if (!registrarEventoSeNovo(chave)) continue
      enfileiradas += 1
      enfileirar(async () => {
        const inscricoes = await buscarInscricoes(notificacao, agendamento)
        if (inscricoes.length > 0) {
          await enviarParaInscricoes(inscricoes, notificacao)
        }
      })
    }
    return { enfileiradas, configurado: true }
  } catch (erro) {
    console.error('Falha ao enfileirar notificação push:', erro?.message)
    return { enfileiradas: 0, configurado: pushConfigurado() }
  }
}
