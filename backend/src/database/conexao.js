/**
 * Conexão com o PostgreSQL (Supabase).
 *
 * Um único pool é compartilhado por toda a aplicação. Todas as
 * consultas usam parâmetros ($1, $2, ...), nunca concatenação de
 * valores vindos do cliente, para impedir SQL injection.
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
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  statement_timeout: 15_000,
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
 * Confirma no sucesso e desfaz tudo em qualquer erro.
 */
export async function comTransacao(funcao) {
  const cliente = await pool.connect()
  try {
    await cliente.query('BEGIN')
    const resultado = await funcao(cliente)
    await cliente.query('COMMIT')
    return resultado
  } catch (erro) {
    await cliente.query('ROLLBACK')
    throw erro
  } finally {
    cliente.release()
  }
}
