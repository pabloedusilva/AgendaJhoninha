/**
 * Testes das notificações push sem banco e sem rede:
 * textos/payload por evento, validação da inscrição, limpeza de
 * inscrição expirada (410), retry transitório, dedupe de evento e
 * degradação graciosa sem VAPID configurado.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  notificacoesDoEvento,
  payloadDaNotificacao,
} from '../src/modulos/notificacoes-push/eventos.js'
import {
  enviarParaInscricao,
  notificarEventoAgendamento,
  pushConfigurado,
  registrarEventoSeNovo,
} from '../src/modulos/notificacoes-push/notificacoes-push.servico.js'
import {
  esquemaRegistrarPushCliente,
  esquemaRemoverPushCliente,
} from '../src/rotas/validacoes.js'

const agendamento = {
  id: '123e4567-e89b-12d3-a456-426614174000',
  barbeiroNome: 'Jhoninha',
  servicoNome: 'Corte degradê',
  clienteNome: 'Carlos',
  clienteTelefone: '31999998888',
  data: '2026-12-20',
  hora: '14:30',
  status: 'confirmado',
}

describe('eventos de push', () => {
  it('cliente agenda: confirmação para o cliente e aviso para o barbeiro', () => {
    const notificacoes = notificacoesDoEvento('agendamento_criado', agendamento, {
      origem: 'cliente',
    })
    assert.equal(notificacoes.length, 2)
    const cliente = notificacoes.find((n) => n.destino === 'cliente')
    const admin = notificacoes.find((n) => n.destino === 'admin')
    assert.match(cliente.titulo, /confirmado/i)
    assert.match(cliente.corpo, /Corte degradê com Jhoninha em 20\/12 às 14:30/)
    assert.equal(cliente.url, '/#/agendamentos')
    assert.match(admin.titulo, /Novo agendamento/)
    assert.match(admin.corpo, /Carlos agendou Corte degradê/)
    assert.equal(admin.url, `/#/agendamentos/${agendamento.id}`)
    assert.equal(admin.icone, '/assets/images/logos/logo.png')
  })

  it('admin agenda pelo painel: só o cliente é avisado', () => {
    const notificacoes = notificacoesDoEvento('agendamento_criado', agendamento, {
      origem: 'admin',
    })
    assert.equal(notificacoes.length, 1)
    assert.equal(notificacoes[0].destino, 'cliente')
  })

  it('barbeiro cancela e marca falta: push direto para o cliente', () => {
    const [cancelado] = notificacoesDoEvento(
      'agendamento_cancelado_pela_barbearia',
      agendamento,
    )
    assert.equal(cancelado.destino, 'cliente')
    assert.match(cancelado.corpo, /foi cancelado pela barbearia/)
    const [faltou] = notificacoesDoEvento('cliente_faltou', agendamento)
    assert.equal(faltou.destino, 'cliente')
    assert.match(faltou.corpo, /não compareceu/)
  })

  it('cliente cancela: push para o barbeiro', () => {
    const [notificacao] = notificacoesDoEvento(
      'agendamento_cancelado_pelo_cliente',
      agendamento,
    )
    assert.equal(notificacao.destino, 'admin')
    assert.match(notificacao.corpo, /Carlos cancelou/)
  })

  it('evento sem push não gera notificação', () => {
    assert.deepEqual(notificacoesDoEvento('agendamento_concluido', agendamento), [])
  })

  it('payload leva logo, tag e destino interno', () => {
    const [notificacao] = notificacoesDoEvento('agendamento_criado', agendamento)
    const payload = JSON.parse(payloadDaNotificacao(notificacao))
    assert.equal(payload.icone, '/assets/images/logos/logo.png')
    assert.match(payload.tag, /agendamento_confirmado/)
    assert.equal(payload.url, '/#/agendamentos')
  })
})

describe('validação da inscrição', () => {
  const inscricaoValida = {
    telefone: '(31) 99999-8888',
    inscricao: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) },
    },
  }

  it('aceita inscrição válida e normaliza o telefone', () => {
    const dados = esquemaRegistrarPushCliente.parse(inscricaoValida)
    assert.equal(dados.telefone, '31999998888')
  })

  it('recusa endpoint http, com credenciais ou chaves inválidas', () => {
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://usuario:senha@fcm.googleapis.com/fcm/send/abc',
      'nao-e-url',
    ]) {
      assert.throws(() =>
        esquemaRegistrarPushCliente.parse({
          ...inscricaoValida,
          inscricao: { ...inscricaoValida.inscricao, endpoint },
        }),
      )
    }
    assert.throws(() =>
      esquemaRegistrarPushCliente.parse({
        ...inscricaoValida,
        inscricao: {
          endpoint: inscricaoValida.inscricao.endpoint,
          keys: { p256dh: 'curta', auth: 'B'.repeat(22) },
        },
      }),
    )
  })

  it('remover exige telefone e endpoint válidos', () => {
    assert.throws(() =>
      esquemaRemoverPushCliente.parse({ telefone: '123', endpoint: 'https://x.example/a' }),
    )
  })
})

describe('envio com Web Push mockado', () => {
  const inscricao = {
    id: 'inscricao-1',
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    chave_p256dh: 'A'.repeat(87),
    chave_auth: 'B'.repeat(22),
  }
  const [notificacao] = notificacoesDoEvento('agendamento_criado', agendamento)
  const semDormir = async () => {}

  it('entrega e registra sucesso', async () => {
    let sucesso = false
    const resultado = await enviarParaInscricao(inscricao, notificacao, {
      enviar: async () => ({ statusCode: 201 }),
      registrarSucesso: async () => {
        sucesso = true
      },
      dormir: semDormir,
    })
    assert.equal(resultado.entregue, true)
    assert.equal(sucesso, true)
  })

  it('inscrição expirada (410) é removida sem retry', async () => {
    let chamadas = 0
    let removida = false
    const resultado = await enviarParaInscricao(inscricao, notificacao, {
      enviar: async () => {
        chamadas += 1
        const erro = new Error('gone')
        erro.statusCode = 410
        throw erro
      },
      remover: async () => {
        removida = true
      },
      dormir: semDormir,
    })
    assert.equal(chamadas, 1)
    assert.equal(resultado.expirada, true)
    assert.equal(removida, true)
  })

  it('falha transitória (503) tenta de novo e entrega', async () => {
    let chamadas = 0
    const resultado = await enviarParaInscricao(inscricao, notificacao, {
      enviar: async () => {
        chamadas += 1
        if (chamadas < 3) {
          const erro = new Error('indisponível')
          erro.statusCode = 503
          throw erro
        }
        return { statusCode: 201 }
      },
      registrarSucesso: async () => {},
      dormir: semDormir,
    })
    assert.equal(chamadas, 3)
    assert.equal(resultado.entregue, true)
  })

  it('falha definitiva registra a falha sem lançar erro', async () => {
    let falhaRegistrada = false
    const resultado = await enviarParaInscricao(inscricao, notificacao, {
      enviar: async () => {
        const erro = new Error('bad request')
        erro.statusCode = 400
        throw erro
      },
      registrarFalha: async () => {
        falhaRegistrada = true
      },
      dormir: semDormir,
    })
    assert.equal(resultado.entregue, false)
    assert.equal(falhaRegistrada, true)
  })
})

describe('dedupe e degradação sem VAPID', () => {
  it('mesmo evento na janela só é registrado uma vez', () => {
    const chave = `teste:${Date.now()}`
    assert.equal(registrarEventoSeNovo(chave), true)
    assert.equal(registrarEventoSeNovo(chave), false)
  })

  it('sem VAPID no ambiente de teste, nada é enfileirado e nada quebra', () => {
    assert.equal(pushConfigurado(), false)
    const resultado = notificarEventoAgendamento('agendamento_criado', agendamento)
    assert.deepEqual(resultado, { enfileiradas: 0, configurado: false })
  })
})
