/**
 * Eventos de agendamento que geram notificação push e os textos de
 * cada um. Módulo puro (sem banco e sem rede) para poder ser testado
 * isoladamente.
 *
 * Regras de comunicação, no padrão dos grandes aplicativos:
 * - título curto e direto, dizendo o que aconteceu;
 * - corpo com o essencial: serviço, barbeiro, data e hora;
 * - logo do app como ícone e badge;
 * - tag por evento + agendamento, para a mesma notificação não
 *   empilhar duplicada no aparelho;
 * - destino interno fixo (deep link), nunca URL vinda do cliente,
 *   o que elimina qualquer risco de open redirect.
 */

// Logo oficial do app (mesmo arquivo nos dois frontends).
const ICONE = '/assets/images/logos/logo.png'
const BADGE = '/assets/images/logos/logo.png'

// Destinos internos. Os dois frontends usam HashRouter.
const DESTINO_CLIENTE = '/#/agendamentos'
const destinoAdmin = (agendamentoId) => `/#/agendamentos/${agendamentoId}`

/** Data AAAA-MM-DD -> DD/MM (formato curto para notificação). */
export function dataCurta(data) {
  const [, mes, dia] = String(data).split('-')
  return `${dia}/${mes}`
}

function montar({ evento, destino, titulo, corpo, agendamento, urgencia = 'normal', ttlSegundos }) {
  return {
    evento,
    destino, // 'cliente' | 'admin'
    titulo,
    corpo,
    icone: ICONE,
    badge: BADGE,
    // Mesma tag substitui a notificação anterior do mesmo evento.
    tag: `agenda-jhoninha:${evento}:${agendamento.id}`,
    url: destino === 'admin' ? destinoAdmin(agendamento.id) : DESTINO_CLIENTE,
    agendamentoId: agendamento.id,
    urgencia,
    ttlSegundos,
  }
}

/**
 * Monta as notificações de um evento de agendamento.
 *
 * `agendamento` é o objeto já formatado pela API (com data/hora locais
 * da barbearia). `origem` diz quem criou o agendamento: quando o admin
 * agenda pelo painel, ele não precisa ser avisado do próprio ato.
 *
 * Retorna uma lista (pode ser vazia para eventos que não geram push,
 * como concluir o atendimento com o cliente presente).
 */
export function notificacoesDoEvento(evento, agendamento, { origem = 'cliente' } = {}) {
  const quando = `${dataCurta(agendamento.data)} às ${agendamento.hora}`
  const servico = agendamento.servicoNome
  const barbeiro = agendamento.barbeiroNome
  const cliente = agendamento.clienteNome

  switch (evento) {
    case 'agendamento_criado': {
      const notificacoes = [
        montar({
          evento: 'agendamento_confirmado',
          destino: 'cliente',
          titulo: 'Agendamento confirmado ✅',
          corpo: `${servico} com ${barbeiro} em ${quando}. Te esperamos!`,
          agendamento,
          ttlSegundos: 24 * 60 * 60,
        }),
      ]
      if (origem === 'cliente') {
        notificacoes.push(
          montar({
            evento: 'novo_agendamento',
            destino: 'admin',
            titulo: 'Novo agendamento 💈',
            corpo: `${cliente} agendou ${servico} com ${barbeiro} para ${quando}.`,
            agendamento,
            urgencia: 'high',
            ttlSegundos: 24 * 60 * 60,
          }),
        )
      }
      return notificacoes
    }

    case 'agendamento_cancelado_pelo_cliente':
      return [
        montar({
          evento: 'agendamento_cancelado_pelo_cliente',
          destino: 'admin',
          titulo: 'Agendamento cancelado',
          corpo: `${cliente} cancelou ${servico} de ${quando} com ${barbeiro}.`,
          agendamento,
          urgencia: 'high',
          ttlSegundos: 24 * 60 * 60,
        }),
      ]

    case 'agendamento_cancelado_pela_barbearia':
      return [
        montar({
          evento: 'agendamento_cancelado_pela_barbearia',
          destino: 'cliente',
          titulo: 'Agendamento cancelado',
          corpo: `Seu ${servico} de ${quando} com ${barbeiro} foi cancelado pela barbearia. Agende um novo horário quando quiser.`,
          agendamento,
          urgencia: 'high',
          ttlSegundos: 7 * 24 * 60 * 60,
        }),
      ]

    case 'cliente_faltou':
      return [
        montar({
          evento: 'cliente_faltou',
          destino: 'cliente',
          titulo: 'Sentimos sua falta',
          corpo: `Você não compareceu ao ${servico} de ${quando} com ${barbeiro}. Quer agendar um novo horário?`,
          agendamento,
          ttlSegundos: 7 * 24 * 60 * 60,
        }),
      ]

    case 'agendamento_reativado':
      return [
        montar({
          evento: 'agendamento_reativado',
          destino: 'cliente',
          titulo: 'Agendamento confirmado novamente ✅',
          corpo: `${servico} com ${barbeiro} em ${quando} está confirmado. Te esperamos!`,
          agendamento,
          ttlSegundos: 24 * 60 * 60,
        }),
      ]

    default:
      // Eventos sem push (ex.: atendimento concluído): não gerar ruído.
      return []
  }
}

/**
 * Payload JSON enviado ao navegador. O service worker usa esses campos
 * para exibir a notificação e abrir o destino ao tocar nela.
 */
export function payloadDaNotificacao(notificacao) {
  return JSON.stringify({
    titulo: notificacao.titulo,
    corpo: notificacao.corpo,
    icone: notificacao.icone,
    badge: notificacao.badge,
    tag: notificacao.tag,
    url: notificacao.url,
    evento: notificacao.evento,
    agendamentoId: notificacao.agendamentoId,
  })
}
