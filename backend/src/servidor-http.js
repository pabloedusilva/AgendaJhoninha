/**
 * Configuração do servidor HTTP (tempos de conexão e encerramento).
 *
 * A API roda atrás do proxy do Render, que mantém conexões HTTP/1.1
 * abertas para reutilizar nas próximas requisições. O padrão do
 * Node fecha a conexão ociosa em 5 segundos (keepAliveTimeout):
 * se o proxy tenta reutilizar uma conexão que o Node acabou de
 * fechar, a requisição morre no meio do caminho e quem chamou vê
 * 502 ou conexão encerrada sem resposta, mesmo com a API saudável
 * e rápida nas demais chamadas. É a falha intermitente clássica de
 * Node atrás de proxy, e a recomendação do Render é manter a
 * conexão viva por 120 segundos, mais do que a janela de reuso do
 * proxy, para quem fechar primeiro ser sempre o proxy.
 *
 * headersTimeout precisa ser maior que keepAliveTimeout: se fosse
 * menor ou igual, o Node encerraria a conexão reutilizada antes
 * de terminar de receber os cabeçalhos da próxima requisição.
 *
 * requestTimeout limita só o recebimento da requisição inteira
 * (cabeçalhos e corpo), não o processamento nem a resposta:
 * rota lenta de propósito (cron interno, reprocessamento de foto)
 * não é cortada por ele. Os 300 segundos são o padrão atual do
 * Node, mantidos de propósito: a maior requisição legítima é a
 * foto do barbeiro (5 MB), que nesse prazo só falharia abaixo de
 * cerca de 17 KB/s de envio, e corpo pingando sem fim continua
 * sendo encerrado em vez de segurar a conexão para sempre.
 */

export const TEMPOS_SERVIDOR_HTTP = Object.freeze({
  keepAliveTimeout: 120_000,
  headersTimeout: 121_000,
  requestTimeout: 300_000,
})

/**
 * Aplica os tempos de conexão e o tratamento mínimo de erro de
 * cliente no servidor HTTP, antes de ele começar a escutar.
 * `registrar` é injetável só para os testes conferirem o log.
 */
export function configurarServidorHttp(servidor, { registrar = console } = {}) {
  servidor.keepAliveTimeout = TEMPOS_SERVIDOR_HTTP.keepAliveTimeout
  servidor.headersTimeout = TEMPOS_SERVIDOR_HTTP.headersTimeout
  servidor.requestTimeout = TEMPOS_SERVIDOR_HTTP.requestTimeout

  // Requisição malformada ou cliente que some no meio do caminho:
  // responde 400 mínimo (quando ainda dá) e encerra só aquela
  // conexão, sem derrubar o processo nem as demais requisições.
  // O log leva só o código do erro: nada de IP, cabeçalho ou
  // qualquer dado de quem chamou. ECONNRESET é o cliente/proxy
  // fechando a conexão por conta própria, rotina em produção, e
  // não vira ruído no log.
  servidor.on('clientError', (erro, socket) => {
    if (socket.destroyed) return
    const codigo = typeof erro?.code === 'string' ? erro.code : 'desconhecido'
    if (codigo === 'ECONNRESET' || !socket.writable) {
      socket.destroy()
      return
    }
    registrar.warn(`[http] Conexão encerrada por erro do cliente (${codigo}).`)
    socket.end(
      'HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      () => socket.destroy(),
    )
  })

  return servidor
}

/**
 * Fecha o servidor HTTP sem travar o desligamento (deploy/restart):
 * para de aceitar conexões novas, encerra na hora as ociosas de
 * keep-alive (que com 120 segundos segurariam o fechamento) e dá
 * o prazo para as requisições em andamento terminarem. Passado o
 * prazo, força o encerramento das que restarem.
 * Resolve `true` se fechou dentro do prazo, `false` se precisou
 * forçar.
 */
export function fecharServidorHttp(servidor, prazoForcarMs = 10_000) {
  return new Promise((resolver) => {
    let resolvido = false
    const concluir = (dentroDoPrazo) => {
      if (resolvido) return
      resolvido = true
      clearTimeout(forcar)
      clearInterval(fecharOciosas)
      resolver(dentroDoPrazo)
    }
    const forcar = setTimeout(() => {
      servidor.closeAllConnections?.()
      concluir(false)
    }, prazoForcarMs)
    forcar.unref?.()
    // Repetido durante o desligamento: a conexão que estava
    // ocupada respondendo vira ociosa de keep-alive ao terminar,
    // e sem fechar de novo ela seguraria o encerramento até o
    // prazo, mesmo já tendo entregue a resposta.
    const fecharOciosas = setInterval(() => {
      servidor.closeIdleConnections?.()
    }, 100)
    fecharOciosas.unref?.()
    servidor.close(() => concluir(true))
    servidor.closeIdleConnections?.()
  })
}
