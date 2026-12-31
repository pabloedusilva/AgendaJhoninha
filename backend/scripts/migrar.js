/**
 * Aplica as migrations SQL em ordem, uma única vez cada.
 * Uso: npm run migrar   (requer DATABASE_URL no ambiente)
 *
 * Roda antes do deploy do backend, nunca automaticamente na
 * subida da API. Um lock consultivo do PostgreSQL impede duas
 * execuções simultâneas (painel + máquina local, por exemplo) e
 * o pool próprio evita o timeout curto das consultas da API.
 */
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { ambiente } from '../src/config/ambiente.js'

const pastaMigrations = join(dirname(fileURLToPath(import.meta.url)), '../src/database/migrations')
const CHAVE_LOCK_MIGRACAO = 727_001

const pool = new pg.Pool({
  connectionString: ambiente.DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 15_000,
  statement_timeout: 120_000,
  lock_timeout: 30_000,
  ssl: ambiente.producao
    ? ambiente.DATABASE_CA_CERT
      ? { ca: ambiente.DATABASE_CA_CERT, rejectUnauthorized: true }
      : { rejectUnauthorized: false }
    : undefined,
})

async function migrar() {
  const cliente = await pool.connect()
  try {
    await cliente.query('SELECT pg_advisory_lock($1)', [CHAVE_LOCK_MIGRACAO])
    await cliente.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        nome TEXT PRIMARY KEY,
        aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )`)
    const arquivos = (await readdir(pastaMigrations)).filter((nome) => nome.endsWith('.sql')).sort()
    for (const arquivo of arquivos) {
      const { rows } = await cliente.query('SELECT 1 FROM _migrations WHERE nome = $1', [arquivo])
      if (rows.length > 0) {
        console.log(`Migration já aplicada: ${arquivo}`)
        continue
      }
      const sql = await readFile(join(pastaMigrations, arquivo), 'utf8')
      try {
        await cliente.query('BEGIN')
        await cliente.query(sql)
        await cliente.query('INSERT INTO _migrations (nome) VALUES ($1)', [arquivo])
        await cliente.query('COMMIT')
        console.log(`Migration aplicada: ${arquivo}`)
      } catch (erro) {
        await cliente.query('ROLLBACK').catch(() => {})
        throw erro
      }
    }
  } finally {
    await cliente.query('SELECT pg_advisory_unlock($1)', [CHAVE_LOCK_MIGRACAO]).catch(() => {})
    cliente.release()
  }
}

migrar()
  .then(() => pool.end())
  .catch(async (erro) => {
    // Código e arquivo bastam para diagnosticar; a mensagem crua
    // do driver pode trazer host/usuário e não vai para o log.
    console.error(`Falha ao migrar (${erro.code ?? 'erro'}). Confira a migration e rode novamente.`)
    await pool.end()
    process.exit(1)
  })
