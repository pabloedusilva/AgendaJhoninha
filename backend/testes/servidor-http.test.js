/**
 * Testes da configuração do servidor HTTP (servidor-http.js).
 *
 * O ponto central é a conexão ociosa de keep-alive atrás do proxy
 * do Render: com o padrão do Node (5s) o servidor fecha a conexão
 * que o proxy ainda tenta reutilizar, e a requisição seguinte
 * morre com 502/conexão encerrada mesmo com a API saudável.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Agent, createServer, get } from 'node:http'
import { connect } from 'node:net'
import {
  TEMPOS_SERVIDOR_HTTP,
  configurarServidorHttp,
  fecharServidorHttp,
} from '../src/servidor-http.js'

function escutar(servidor) {
  return new Promise((resolver) => {
    servidor.listen(0, '127.0.0.1', () => resolver(servidor.address().port))
  })
}

function requisitar(porta, agente, caminho = '/') {
  return new Promise((resolver, rejeitar) => {
    const requisicao = get(
      { host: '127.0.0.1', port: porta, path: caminho, agent: agente },
      (resposta) => {
        let corpo = ''
        resposta.setEncoding('utf8')
        resposta.on('data', (parte) => {
          corpo += parte
        })
        resposta.on('end', () => resolver({ status: resposta.statusCode, corpo }))
      },
    )
    requisicao.on('error', rejeitar)
  })
}

const aguardar = (ms) => new Promise((resolver) => setTimeout(resolver, ms))

describe('configuração do servidor HTTP', () => {
  it('mantém a conexão viva além da janela de reuso do proxy', () => {
    // 120s é a recomendação do Render para Node atrás do proxy
    // dele; o padrão do Node é 5s e causa 502 intermitente.
    assert.equal(TEMPOS_SERVIDOR_HTTP.keepAliveTimeout, 120_000)
    // Cabeçalhos precisam de prazo maior que o keep-alive, senão
    // a conexão reutilizada é encerrada antes de serem lidos.
    assert.ok(
      TEMPOS_SERVIDOR_HTTP.headersTimeout > TEMPOS_SERVIDOR_HTTP.keepAliveTimeout,
    )
    // Recebimento da requisição: prazo folgado para a foto de
    // 5 MB em conexão lenta, sem deixar corpo pingando para sempre.
    assert.equal(TEMPOS_SERVIDOR_HTTP.requestTimeout, 300_000)

    const servidor = configurarServidorHttp(createServer())
    assert.equal(servidor.keepAliveTimeout, TEMPOS_SERVIDOR_HTTP.keepAliveTimeout)
    assert.equal(servidor.headersTimeout, TEMPOS_SERVIDOR_HTTP.headersTimeout)
    assert.equal(servidor.requestTimeout, TEMPOS_SERVIDOR_HTTP.requestTimeout)
  })

  it('reutiliza a mesma conexão depois do padrão de 5s do Node', async () => {
    let conexoes = 0
    const servidor = configurarServidorHttp(
      createServer((_requisicao, resposta) => resposta.end('ok')),
    )
    servidor.on('connection', () => {
      conexoes += 1
    })
    const porta = await escutar(servidor)
    const agente = new Agent({ keepAlive: true })
    try {
      assert.equal((await requisitar(porta, agente)).status, 200)
      // Mais do que os 5s do padrão: sem a correção o servidor já
      // teria fechado a conexão ociosa neste ponto, e é esse
      // fechamento que o proxy do Render encontra ao reutilizar.
      await aguardar(5_600)
      assert.equal((await requisitar(porta, agente)).status, 200)
      assert.equal(conexoes, 1, 'a segunda requisição reusou a conexão')
    } finally {
      agente.destroy()
      await fecharServidorHttp(servidor, 1_000)
    }
  })

  it('atende rajada de requisições simultâneas sem erro', async () => {
    const servidor = configurarServidorHttp(
      createServer((_requisicao, resposta) => {
        setTimeout(() => resposta.end('ok'), 10)
      }),
    )
    const porta = await escutar(servidor)
    const agente = new Agent({ keepAlive: true, maxSockets: 10 })
    try {
      const respostas = await Promise.all(
        Array.from({ length: 50 }, () => requisitar(porta, agente)),
      )
      assert.ok(respostas.every((resposta) => resposta.status === 200))
    } finally {
      agente.destroy()
      await fecharServidorHttp(servidor, 1_000)
    }
  })

  it('responde 400 mínimo a requisição malformada e segue no ar', async () => {
    const avisos = []
    const servidor = configurarServidorHttp(
      createServer((_requisicao, resposta) => resposta.end('ok')),
      { registrar: { warn: (mensagem) => avisos.push(mensagem) } },
    )
    const porta = await escutar(servidor)
    try {
      const respostaBruta = await new Promise((resolver, rejeitar) => {
        const socket = connect(porta, '127.0.0.1', () => {
          socket.write('GET / HTTP/1.1\r\nHost: x\r\nCabecalho Sem Dois Pontos\r\n\r\n')
        })
        let recebido = ''
        socket.setEncoding('utf8')
        socket.on('data', (parte) => {
          recebido += parte
        })
        socket.on('end', () => resolver(recebido))
        socket.on('error', rejeitar)
      })
      assert.match(respostaBruta, /^HTTP\/1\.1 400 /)
      assert.equal(avisos.length, 1)
      // Log só com o código do erro: sem IP nem dado de quem chamou.
      assert.doesNotMatch(avisos[0], /127\.0\.0\.1/)

      const agente = new Agent({ keepAlive: true })
      try {
        assert.equal((await requisitar(porta, agente)).status, 200)
      } finally {
        agente.destroy()
      }
    } finally {
      await fecharServidorHttp(servidor, 1_000)
    }
  })
})

describe('fechamento do servidor HTTP', () => {
  it('não espera o keep-alive ocioso para desligar', async () => {
    const servidor = configurarServidorHttp(
      createServer((_requisicao, resposta) => resposta.end('ok')),
    )
    const porta = await escutar(servidor)
    const agente = new Agent({ keepAlive: true })
    try {
      await requisitar(porta, agente)
      // A conexão fica ociosa aberta no agente; com keep-alive de
      // 120s o fechamento não pode ficar esperando por ela.
      const inicio = Date.now()
      assert.equal(await fecharServidorHttp(servidor, 5_000), true)
      assert.ok(Date.now() - inicio < 2_000)
    } finally {
      agente.destroy()
    }
  })

  it('deixa a requisição em andamento terminar dentro do prazo', async () => {
    const servidor = configurarServidorHttp(
      createServer((_requisicao, resposta) => {
        setTimeout(() => resposta.end('ok'), 300)
      }),
    )
    const porta = await escutar(servidor)
    const agente = new Agent({ keepAlive: true })
    try {
      const emAndamento = requisitar(porta, agente)
      await aguardar(50)
      const [resposta, fechouDentroDoPrazo] = await Promise.all([
        emAndamento,
        fecharServidorHttp(servidor, 5_000),
      ])
      assert.equal(resposta.status, 200)
      assert.equal(fechouDentroDoPrazo, true)
    } finally {
      agente.destroy()
    }
  })

  it('força o fechamento depois do prazo se a requisição travar', async () => {
    const servidor = configurarServidorHttp(
      createServer(() => {
        // Nunca responde: simula requisição travada no desligamento.
      }),
    )
    const porta = await escutar(servidor)
    const agente = new Agent({ keepAlive: true })
    try {
      const emAndamento = requisitar(porta, agente).then(
        () => 'respondeu',
        () => 'encerrada',
      )
      await aguardar(50)
      assert.equal(await fecharServidorHttp(servidor, 200), false)
      assert.equal(await emAndamento, 'encerrada')
    } finally {
      agente.destroy()
    }
  })
})
