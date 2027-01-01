/**
 * Testes do contrato mínimo das rotas internas de cron.
 *
 * O cron-job.org marca a execução como falha quando a resposta
 * passa do limite de saída dele, então sucesso e erro dessas rotas
 * são só o status HTTP, sem corpo e sem cabeçalhos de navegador.
 * Processadores e segredos são injetados: nada de banco real.
 */
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { pool } from '../src/database/conexao.js'
import { criarApp } from '../src/app.js'
import { criarRotasInternas, statusErroCron } from '../src/rotas/internas.js'
import {
  cabecalhosSeguranca,
  corsConfigurado,
} from '../src/middlewares/seguranca.js'
import { naoGuardarResposta } from '../src/middlewares/desempenho.js'

const SEGREDO_LEMBRETES = 'segredo-lembretes-de-teste-com-32-ou-mais'
const SEGREDO_CONCLUSAO = 'segredo-conclusao-de-teste-com-32-ou-mais'
const SEGREDO_LIMPEZA = 'segredo-limpeza-de-teste-com-32-ou-mais'

const logs = []
const registrar = {
  log: (mensagem) => logs.push(mensagem),
  error: (mensagem) => logs.push(mensagem),
}

let servidor
let urlBase
let comportamentoLembretes = async () => ({ configurado: true, enviadas: 0 })
let comportamentoConclusao = async () => ({ concluidos: 0, lembretesCancelados: 0 })
let comportamentoLimpeza = async () => ({ executado: true, excluidas: 0 })

before(async () => {
  const app = express()
  app.disable('x-powered-by')
  // Mesmos middlewares globais da aplicação real, para provar que
  // os cabeçalhos deles não vazam na resposta para o cron.
  app.use(cabecalhosSeguranca)
  app.use(naoGuardarResposta)
  app.use(corsConfigurado)
  app.use(
    '/api/interno',
    criarRotasInternas({
      segredoLembretes: SEGREDO_LEMBRETES,
      segredoConclusao: SEGREDO_CONCLUSAO,
      segredoLimpezaNotificacoes: SEGREDO_LIMPEZA,
      processarLembretes: () => comportamentoLembretes(),
      concluirVencidos: () => comportamentoConclusao(),
      limparNotificacoes: () => comportamentoLimpeza(),
      registrar,
    }),
  )
  await new Promise((resolver) => {
    servidor = app.listen(0, '127.0.0.1', resolver)
  })
  urlBase = `http://127.0.0.1:${servidor.address().port}`
})

after(async () => {
  await new Promise((resolver) => servidor.close(resolver))
  await pool.end()
})

function chamar(caminho, segredo) {
  return fetch(`${urlBase}${caminho}`, {
    method: 'POST',
    headers: segredo ? { authorization: `Bearer ${segredo}` } : {},
  })
}

function assertRespostaMinima(resposta, status) {
  assert.equal(resposta.status, status)
  assert.equal(resposta.headers.get('content-type'), null)
  assert.equal(resposta.headers.get('etag'), null)
  assert.equal(resposta.headers.get('ratelimit'), null)
  assert.equal(resposta.headers.get('content-security-policy'), null)
  assert.equal(resposta.headers.get('vary'), null)
  assert.equal(resposta.headers.get('cache-control'), 'no-store')
}

describe('rotas internas de cron com resposta mínima', () => {
  it('lembretes: sucesso é 204 sem corpo e contadores só no log', async () => {
    logs.length = 0
    comportamentoLembretes = async () => ({
      configurado: true,
      reivindicados: 2,
      enviadas: 1,
      ignoradas: 1,
      canceladas: 0,
      reagendadas: 0,
      falhas: 0,
    })
    const resposta = await chamar('/api/interno/lembretes-push/processar', SEGREDO_LEMBRETES)
    assertRespostaMinima(resposta, 204)
    assert.equal(await resposta.text(), '')
    assert.equal(logs.length, 1)
    const registro = JSON.parse(logs[0])
    assert.equal(registro.evento, 'cron-lembretes-push')
    assert.equal(registro.enviadas, 1)
  })

  it('conclusão automática: sucesso é 204 sem corpo', async () => {
    comportamentoConclusao = async () => ({
      concluidos: 3,
      lembretesCancelados: 1,
      lotes: 1,
      temMais: false,
    })
    const resposta = await chamar(
      '/api/interno/agendamentos/concluir-vencidos',
      SEGREDO_CONCLUSAO,
    )
    assertRespostaMinima(resposta, 204)
    assert.equal(await resposta.text(), '')
  })

  it('limpeza de notificações: sucesso é 204 sem corpo e resumo só no log', async () => {
    logs.length = 0
    comportamentoLimpeza = async () => ({
      executado: true,
      excluidas: 12,
      restantes: { notificacoes: 30, lembretesPush: 8 },
      duracaoMs: 25,
    })
    const resposta = await chamar('/api/interno/notificacoes/limpar-antigas', SEGREDO_LIMPEZA)
    assertRespostaMinima(resposta, 204)
    assert.equal(await resposta.text(), '')
    const registro = JSON.parse(logs.at(-1))
    assert.equal(registro.evento, 'cron-limpeza-notificacoes-antigas')
    assert.equal(registro.excluidas, 12)
  })

  it('segredo errado ou ausente é 401 sem corpo, sem processar', async () => {
    let processou = false
    comportamentoLembretes = async () => {
      processou = true
      return {}
    }
    for (const segredo of [undefined, 'errado', SEGREDO_CONCLUSAO]) {
      const resposta = await chamar('/api/interno/lembretes-push/processar', segredo)
      assertRespostaMinima(resposta, 401)
      assert.equal(await resposta.text(), '')
    }
    assert.equal(processou, false)
  })

  it('caminho ou método interno desconhecido é 404 sem corpo', async () => {
    const post = await chamar('/api/interno/inexistente', SEGREDO_LEMBRETES)
    assertRespostaMinima(post, 404)
    assert.equal(await post.text(), '')

    const get = await fetch(`${urlBase}/api/interno/lembretes-push/processar`)
    assertRespostaMinima(get, 404)
    assert.equal(await get.text(), '')
  })

  it('falha do processador vira só status, sem detalhe na resposta', async () => {
    comportamentoConclusao = async () => {
      const erro = new Error('connection timeout no banco')
      erro.code = '57014'
      throw erro
    }
    const indisponivel = await chamar(
      '/api/interno/agendamentos/concluir-vencidos',
      SEGREDO_CONCLUSAO,
    )
    assertRespostaMinima(indisponivel, 503)
    assert.equal(indisponivel.headers.get('retry-after'), '5')
    assert.equal(await indisponivel.text(), '')

    comportamentoConclusao = async () => {
      throw new Error('detalhe interno que não pode vazar')
    }
    const interno = await chamar(
      '/api/interno/agendamentos/concluir-vencidos',
      SEGREDO_CONCLUSAO,
    )
    assertRespostaMinima(interno, 500)
    assert.equal(await interno.text(), '')
  })

  it('statusErroCron separa banco indisponível de erro genérico', () => {
    assert.equal(statusErroCron(Object.assign(new Error('x'), { code: '08006' })), 503)
    assert.equal(statusErroCron(new Error('Query read timeout')), 503)
    assert.equal(statusErroCron(new Error('outra falha')), 500)
  })

  it('sem segredo configurado a rota responde 404 vazio na app real', async () => {
    // O ambiente de teste não define os segredos de cron, então a
    // aplicação completa deve tratar as rotas como inexistentes,
    // ainda assim sem corpo para o cron.
    const app = criarApp()
    const servidorReal = await new Promise((resolver) => {
      const instancia = app.listen(0, '127.0.0.1', () => resolver(instancia))
    })
    try {
      const base = `http://127.0.0.1:${servidorReal.address().port}`
      for (const caminho of [
        '/api/interno/lembretes-push/processar',
        '/api/interno/agendamentos/concluir-vencidos',
        '/api/interno/notificacoes/limpar-antigas',
      ]) {
        const resposta = await fetch(`${base}${caminho}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${SEGREDO_LEMBRETES}` },
        })
        assert.equal(resposta.status, 404, caminho)
        assert.equal(await resposta.text(), '', caminho)
        assert.equal(resposta.headers.get('content-type'), null, caminho)
        assert.equal(resposta.headers.get('ratelimit'), null, caminho)
      }
    } finally {
      await new Promise((resolver) => servidorReal.close(resolver))
    }
  })
  it('rate limit do cron responde 429 sem corpo nem cabeçalhos', async () => {
    comportamentoLembretes = async () => ({ configurado: true, enviadas: 0 })
    let resposta
    // O teto é 120/min somando as chamadas anteriores deste arquivo.
    for (let tentativa = 0; tentativa < 130; tentativa += 1) {
      resposta = await chamar('/api/interno/lembretes-push/processar', SEGREDO_LEMBRETES)
      await resposta.text()
      if (resposta.status === 429) break
    }
    assertRespostaMinima(resposta, 429)
  })

})
