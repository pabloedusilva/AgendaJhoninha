/**
 * Conexão com o PostgreSQL (Supabase).
 *
 * Um único pool enxuto é compartilhado por toda a aplicação:
 * - poucas conexões (DATABASE_POOL_MAX, padrão 5) reutilizadas, para
 *   não estourar o limite de conexões do Supabase quando muitas
 *   requisições chegam ao mesmo tempo; o excedente aguarda na fila
 *   do pool em vez de abrir conexão nova ou derrubar o banco;
 * - timeouts em todas as camadas (conectar, consulta, trava e
 *   transação ociosa), para nenhuma consulta travada segurar uma
 *   conexão para sempre;
 * - conexões ociosas ficam quentes por um minuto: fechar em poucos
 *   segundos obrigava cada rajada da dashboard a reabrir TLS e
 *   autenticar no pooler do Supabase, e esse handshake lento
 *   estourava o timeout de conexão ("Connection terminated due to
 *   connection timeout"). Reutilizar a conexão quente é mais rápido
 *   e pesa menos no banco do que reconectar toda hora.
 *
 * Todas as consultas usam parâmetros ($1, $2, ...), nunca concatenação
 * de valores vindos do cliente, para impedir SQL injection.
 */
import pg from 'pg'
import { ambiente } from '../config/ambiente.js'

const { Pool } = pg

function configuracaoSsl() {
  if (!ambiente.producao && !ambiente.DATABASE_CA_CERT) return undefined
  if (ambiente.DATABASE_CA_CERT) {
    return {
      ca: ambiente.DATABASE_CA_CERT.replace(/\\n/g, '\n'),
      rejectUnauthorized: true,
    }
  }
  // Supabase exige TLS; sem CA configurada, mantém a conexão cifrada.
  return { rejectUnauthorized: false }
}

export const pool = new Pool({
  connectionString: ambiente.DATABASE_URL,
  ssl: configuracaoSsl(),
  application_name: 'agenda-jhoninha-api',
  max: ambiente.DATABASE_POOL_MAX,
  // Sem conexões mínimas: em repouso, a API não ocupa o banco.
  min: 0,
  idleTimeoutMillis: 60_000,
  // Abrir conexão nova no pooler (TLS + autenticação), ainda mais
  // com o Render acordando, pode passar de 5s: o teto maior evita
  // derrubar a requisição por handshake lento, sem esconder banco
  // realmente fora do ar (a consulta continua com timeout próprio).
  connectionTimeoutMillis: 10_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  // Recicla conexões muito usadas para não acumular conexão
  // degradada no pool.
  maxUses: 7_500,
  // O banco cancela consultas e esperas longas demais; a conexão
  // volta ao pool e a requisição falha rápido com erro genérico.
  statement_timeout: ambiente.DATABASE_TIMEOUT_MS,
  query_timeout: ambiente.DATABASE_TIMEOUT_MS + 2_000,
  lock_timeout: 5_000,
  idle_in_transaction_session_timeout: 10_000,
})

pool.on('error', (erro) => {
  // Nunca registrar a connection string ou credenciais.
  console.error('Erro inesperado no pool do banco:', erro.message)
})

/** Executa uma consulta parametrizada. */
export function consultar(texto, parametros = []) {
  return pool.query(texto, parametros)
}

/**
 * Executa uma função dentro de uma transação.
 * Confirma no sucesso e desfaz tudo em qualquer erro. Se nem o
 * ROLLBACK funcionar, a conexão é descartada em vez de voltar ao
 * pool em estado duvidoso.
 */
export async function comTransacao(funcao) {
  const cliente = await pool.connect()
  let descartar = false
  try {
    await cliente.query('BEGIN')
    const resultado = await funcao(cliente)
    await cliente.query('COMMIT')
    return resultado
  } catch (erro) {
    try {
      await cliente.query('ROLLBACK')
    } catch {
      descartar = true
    }
    throw erro
  } finally {
    cliente.release(descartar ? new Error('transação abortada') : undefined)
  }
}
