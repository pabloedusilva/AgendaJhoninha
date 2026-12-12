/**
 * Aplica as migrations SQL em ordem, uma única vez cada.
 * Uso: npm run migrar   (requer DATABASE_URL no ambiente)
 */
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pool } from '../src/database/conexao.js'

const pastaMigrations = join(dirname(fileURLToPath(import.meta.url)), '../src/database/migrations')

async function migrar() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      nome TEXT PRIMARY KEY,
      aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
    )`)
  const arquivos = (await readdir(pastaMigrations)).filter((nome) => nome.endsWith('.sql')).sort()
  for (const arquivo of arquivos) {
    const { rows } = await pool.query('SELECT 1 FROM _migrations WHERE nome = $1', [arquivo])
    if (rows.length > 0) {
      console.log(`Migration já aplicada: ${arquivo}`)
      continue
    }
    const sql = await readFile(join(pastaMigrations, arquivo), 'utf8')
    const cliente = await pool.connect()
    try {
      await cliente.query('BEGIN')
      await cliente.query(sql)
      await cliente.query('INSERT INTO _migrations (nome) VALUES ($1)', [arquivo])
      await cliente.query('COMMIT')
      console.log(`Migration aplicada: ${arquivo}`)
    } catch (erro) {
      await cliente.query('ROLLBACK')
      throw erro
    } finally {
      cliente.release()
    }
  }
}

migrar()
  .then(() => pool.end())
  .catch(async (erro) => {
    console.error('Falha ao migrar:', erro.message)
    await pool.end()
    process.exit(1)
  })
