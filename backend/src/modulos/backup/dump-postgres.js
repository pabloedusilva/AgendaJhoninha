/**
 * Geração do backup completo do PostgreSQL com a ferramenta
 * oficial pg_dump, no formato customizado (comprimido, restaurável
 * seletivamente com pg_restore).
 *
 * A senha nunca vai na linha de comando (visível em `ps`): a URL é
 * quebrada em variáveis PG* do processo filho.
 */
import { spawn } from 'node:child_process'

export function ambientePg(databaseUrl) {
  const url = new URL(databaseUrl)
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get('sslmode') || 'require',
    // Backup não pode travar o banco de produção indefinidamente.
    PGOPTIONS: '-c statement_timeout=600000 -c lock_timeout=30000',
  }
}

function executar(comando, argumentos, env, timeoutMs) {
  return new Promise((resolver, rejeitar) => {
    const processo = spawn(comando, argumentos, { env: { ...process.env, ...env } })
    const saida = []
    let erroTexto = ''
    const timer = setTimeout(() => {
      processo.kill('SIGKILL')
      rejeitar(new Error(`${comando} excedeu o tempo limite de ${timeoutMs}ms`))
    }, timeoutMs)
    processo.stdout.on('data', (d) => saida.push(d))
    processo.stderr.on('data', (d) => { erroTexto += d })
    processo.on('error', (erro) => {
      clearTimeout(timer)
      if (erro.code === 'ENOENT') {
        rejeitar(new Error(`${comando} não encontrado. Instale o cliente PostgreSQL (postgresql-client) no ambiente que executa o backup.`))
      } else rejeitar(erro)
    })
    processo.on('close', (codigo) => {
      clearTimeout(timer)
      if (codigo === 0) resolver(Buffer.concat(saida))
      else rejeitar(new Error(`${comando} falhou (código ${codigo}): ${erroTexto.trim().slice(0, 500)}`))
    })
  })
}

export async function versaoPgDump() {
  const saida = await executar('pg_dump', ['--version'], {}, 15_000)
  return saida.toString('utf8').trim()
}

/**
 * Dump completo: estrutura, dados, índices, constraints, sequences,
 * views, funções e triggers. --no-owner/--no-privileges para o
 * backup restaurar em outro projeto/usuário sem depender das roles
 * do Supabase (roles e extensões do provedor são recriadas pelo
 * próprio Supabase/migrations — ver docs/BACKUP-E-RECUPERACAO.md).
 */
export async function gerarDump(databaseUrl, { timeoutMs = 600_000 } = {}) {
  const dump = await executar(
    'pg_dump',
    ['--format=custom', '--compress=6', '--no-owner', '--no-privileges', '--encoding=UTF8'],
    ambientePg(databaseUrl),
    timeoutMs,
  )
  if (dump.length < 1024) throw new Error('pg_dump gerou arquivo vazio ou truncado; backup abortado')
  // Assinatura do formato customizado do pg_dump.
  if (dump.subarray(0, 5).toString('latin1') !== 'PGDMP') {
    throw new Error('Saída do pg_dump não é um dump válido; backup abortado')
  }
  return dump
}

export async function restaurarDump(dump, databaseUrlDestino, { timeoutMs = 600_000 } = {}) {
  // pg_restore lê o dump da entrada padrão.
  await new Promise((resolver, rejeitar) => {
    const processo = spawn(
      'pg_restore',
      ['--no-owner', '--no-privileges', '--clean', '--if-exists', '--exit-on-error'],
      { env: { ...process.env, ...ambientePg(databaseUrlDestino) } },
    )
    let erroTexto = ''
    const timer = setTimeout(() => { processo.kill('SIGKILL'); rejeitar(new Error('pg_restore excedeu o tempo limite')) }, timeoutMs)
    processo.stderr.on('data', (d) => { erroTexto += d })
    processo.on('error', (erro) => {
      clearTimeout(timer)
      rejeitar(erro.code === 'ENOENT'
        ? new Error('pg_restore não encontrado. Instale o cliente PostgreSQL (postgresql-client).')
        : erro)
    })
    processo.on('close', (codigo) => {
      clearTimeout(timer)
      if (codigo === 0) resolver()
      else rejeitar(new Error(`pg_restore falhou (código ${codigo}): ${erroTexto.trim().slice(0, 500)}`))
    })
    processo.stdin.end(dump)
  })
}
