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

const criarPool = (connectionString) => new pg.Pool({
  connectionString,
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

async function migrarBanco(pool, nomeBanco) {
  const cliente = await pool.connect()
  try {
    console.log(`\nIniciando migrações no banco: ${nomeBanco}`)
    await cliente.query('SELECT pg_advisory_lock($1)', [CHAVE_LOCK_MIGRACAO])
    await cliente.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        nome TEXT PRIMARY KEY,
        aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )`)
    const arquivos = (await readdir(pastaMigrations)).filter((nome) => nome.endsWith('.sql')).sort()
    let aplicadas = 0
    for (const arquivo of arquivos) {
      const { rows } = await cliente.query('SELECT 1 FROM _migrations WHERE nome = $1', [arquivo])
      if (rows.length > 0) {
        console.log(`  [OK] ${arquivo} (já aplicada)`)
        continue
      }
      const sql = await readFile(join(pastaMigrations, arquivo), 'utf8')
      try {
        await cliente.query('BEGIN')
        await cliente.query(sql)
        await cliente.query('INSERT INTO _migrations (nome) VALUES ($1)', [arquivo])
        await cliente.query('COMMIT')
        console.log(`  [OK] ${arquivo} (aplicada agora)`)
        aplicadas++
      } catch (erro) {
        await cliente.query('ROLLBACK').catch(() => {})
        throw erro
      }
    }
    console.log(`\n[SUCESSO] ${nomeBanco}: ${aplicadas} nova(s) migration(s) aplicada(s), ${arquivos.length - aplicadas} já existiam`)
  } finally {
    await cliente.query('SELECT pg_advisory_unlock($1)', [CHAVE_LOCK_MIGRACAO]).catch(() => {})
    cliente.release()
  }
}

async function migrar() {
  const pools = []
  const bancos = []

  if (ambiente.DATABASE_URL) {
    const poolSupabase = criarPool(ambiente.DATABASE_URL)
    pools.push(poolSupabase)
    bancos.push({ pool: poolSupabase, nome: 'Supabase (Principal)' })
  }

  if (process.env.NEON_DATABASE_URL) {
    const poolNeon = criarPool(process.env.NEON_DATABASE_URL)
    pools.push(poolNeon)
    bancos.push({ pool: poolNeon, nome: 'Neon (Réplica)' })
  }

  if (bancos.length === 0) {
    throw new Error('Nenhuma DATABASE_URL configurada')
  }

  for (const { pool, nome } of bancos) {
    await migrarBanco(pool, nome)
  }

  for (const pool of pools) {
    await pool.end()
  }
}

migrar()
  .catch(async (erro) => {
    console.error(`\n[ERRO] Falha ao migrar (${erro.code ?? 'erro'}): ${erro.message}`)
    console.error('Confira a migration e rode novamente.')
    process.exit(1)
  })
