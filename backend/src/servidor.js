/**
 * Ponto de entrada do backend.
 * Sobe o servidor HTTP e encerra com elegância ao receber sinal
 * de desligamento (deploy/restart no Render).
 */
import { criarApp } from './app.js'
import { ambiente } from './config/ambiente.js'
import { pool } from './database/conexao.js'

const servidor = criarApp().listen(ambiente.PORT, () => {
  console.log(`AgendaJhoninha - API ouvindo na porta ${ambiente.PORT} (${ambiente.NODE_ENV}).`)
  // Aviso de configuração que quebra a sessão persistente: em
  // produção, CORS_ORIGENS precisa conter as URLs reais do app e
  // do admin; só localhost significa variável não preenchida.
  if (
    ambiente.producao &&
    ambiente.CORS_ORIGENS.every((origem) => origem.includes('localhost'))
  ) {
    console.warn(
      '[config] CORS_ORIGENS só tem localhost em produção: o painel não vai manter a sessão. ' +
        'Preencha com as URLs do app e do admin separadas por vírgula, sem barra no final.',
    )
  }
})

async function encerrar(sinal) {
  console.log(`Recebido ${sinal}, encerrando...`)
  servidor.close(async () => {
    await pool.end()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => encerrar('SIGTERM'))
process.on('SIGINT', () => encerrar('SIGINT'))
