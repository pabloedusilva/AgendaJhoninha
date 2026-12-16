/**
 * Ponto de entrada do backend.
 * Sobe o servidor HTTP e encerra com elegância ao receber sinal
 * de desligamento (deploy/restart no Render).
 */
import { criarApp } from './app.js'
import { ambiente } from './config/ambiente.js'
import { pool } from './database/conexao.js'
import { verificarEsquemaAutenticacao } from './modulos/autenticacao/autenticacao.servico.js'

// A migration de segurança de sessões (004/006) é obrigatória:
// sem ela o servidor NÃO sobe, em vez de autenticar no esquema
// antigo. Banco momentaneamente fora do ar é diferente: sobe, a
// tela de carregamento aguarda e a autenticação responde 503
// genérico até o banco voltar.
try {
  if (!(await verificarEsquemaAutenticacao())) {
    console.error(
      '[autenticacao] Migration de segurança de sessões pendente (004/006). ' +
        'Rode "npm run migrar" no backend antes de subir a API.',
    )
    await pool.end()
    process.exit(1)
  }
} catch (erro) {
  console.warn(
    '[autenticacao] Não foi possível conferir o esquema de sessões na subida ' +
      `(${erro.message}). A API sobe e a autenticação falha fechada até o banco responder.`,
  )
}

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
