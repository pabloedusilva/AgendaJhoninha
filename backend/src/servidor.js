/**
 * Ponto de entrada do backend.
 * Sobe o servidor HTTP e encerra com elegância ao receber sinal
 * de desligamento (deploy/restart no Render).
 */
import { criarApp } from './app.js'
import { ambiente } from './config/ambiente.js'
import { pool } from './database/conexao.js'

const servidor = criarApp().listen(ambiente.PORT, () => {
  console.log(`Agenda Jhoninha API ouvindo na porta ${ambiente.PORT} (${ambiente.NODE_ENV}).`)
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
