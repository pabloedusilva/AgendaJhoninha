#!/usr/bin/env node
/**
 * Executor temporário e seguro: cria somente public.avisos_clientes no Neon
 * a partir da estrutura real do Supabase e insere apenas registros ausentes.
 * Não apaga nem sobrescreve registros existentes/divergentes.
 */
import pg from 'pg'

const { Client } = pg
const TABELA = 'avisos_clientes'
const origemUrl = process.env.DATABASE_URL
const destinoUrl = process.env.NEON_DATABASE_URL

if (!origemUrl || !destinoUrl) {
  console.error('ERRO: DATABASE_URL e NEON_DATABASE_URL são obrigatórias.')
  process.exit(1)
}

const q = (identificador) => `"${String(identificador).replaceAll('"', '""')}"`
const qualificado = (schema, nome) => `${q(schema)}.${q(nome)}`
const literal = (valor) => `'${String(valor).replaceAll("'", "''")}'`

function normalizarDefinicao(definicao) {
  let resultado = ''
  let i = 0
  while (i < definicao.length) {
    const trecho = definicao.slice(i)
    const m = trecho.match(/^(ANY|ALL)\s+ARRAY\[/i)
    if (!m) { resultado += definicao[i++]; continue }
    resultado += `${m[1].toUpperCase()} (ARRAY[`
    i += m[0].length
    let profundidade = 1
    let emString = false
    while (i < definicao.length && profundidade > 0) {
      const ch = definicao[i]
      resultado += ch
      if (emString) {
        if (ch === "'") {
          if (definicao[i + 1] === "'") { resultado += definicao[++i] } else emString = false
        }
      } else if (ch === "'") emString = true
      else if (ch === '[') profundidade++
      else if (ch === ']') profundidade--
      i++
    }
    resultado += ')'
  }
  return resultado
}

async function tabelasPublicas(cliente) {
  const { rows } = await cliente.query(`
    SELECT c.relname AS nome
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname
  `)
  return rows.map((r) => r.nome)
}

async function contagens(cliente, tabelas) {
  const resultado = {}
  for (const tabela of tabelas) {
    const { rows } = await cliente.query(
      `SELECT count(*)::bigint AS total FROM ${qualificado('public', tabela)}`,
    )
    resultado[tabela] = Number(rows[0].total)
  }
  return resultado
}

async function estruturaTabela(cliente) {
  const colunas = await cliente.query(`
    SELECT
      a.attname AS nome,
      format_type(a.atttypid, a.atttypmod) AS tipo,
      a.attnotnull AS nao_nulo,
      pg_get_expr(d.adbin, d.adrelid) AS padrao,
      a.attidentity AS identidade,
      a.attgenerated AS gerada,
      coll.collname AS collation
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    LEFT JOIN pg_collation coll ON coll.oid = a.attcollation AND a.attcollation <> 0
    WHERE n.nspname = 'public'
      AND c.relname = $1
      AND a.attnum > 0
      AND NOT a.attisdropped
    ORDER BY a.attnum
  `, [TABELA])

  const restricoes = await cliente.query(`
    SELECT con.conname AS nome, con.contype AS tipo,
           pg_get_constraintdef(con.oid, false) AS definicao
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = $1
    ORDER BY CASE con.contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'c' THEN 3 WHEN 'x' THEN 4 WHEN 'f' THEN 5 ELSE 6 END,
             con.conname
  `, [TABELA])

  const indices = await cliente.query(`
    SELECT i.relname AS nome, pg_get_indexdef(i.oid) AS definicao
    FROM pg_index ix
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = $1
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint con WHERE con.conindid = ix.indexrelid
      )
    ORDER BY i.relname
  `, [TABELA])

  const seguranca = await cliente.query(`
    SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS rls_forcada
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = $1
  `, [TABELA])

  const politicas = await cliente.query(`
    SELECT policyname AS nome, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = $1
    ORDER BY policyname
  `, [TABELA])

  const sequencias = await cliente.query(`
    SELECT
      seq.relname AS nome,
      col.attname AS coluna,
      pg_get_serial_sequence(format('%I.%I', 'public', $1::text), col.attname) AS sequencia_qualificada,
      s.seqtypid::regtype::text AS tipo,
      s.seqstart AS inicio,
      s.seqincrement AS incremento,
      s.seqmin AS minimo,
      s.seqmax AS maximo,
      s.seqcache AS cache,
      s.seqcycle AS ciclo
    FROM pg_depend dep
    JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S'
    JOIN pg_class tab ON tab.oid = dep.refobjid
    JOIN pg_namespace n ON n.oid = tab.relnamespace
    JOIN pg_attribute col ON col.attrelid = tab.oid AND col.attnum = dep.refobjsubid
    JOIN pg_sequence s ON s.seqrelid = seq.oid
    WHERE n.nspname = 'public'
      AND tab.relname = $1
      AND dep.deptype = 'a'
      AND col.attidentity = ''
    ORDER BY seq.relname
  `, [TABELA])

  const privilegios = await cliente.query(`
    SELECT
      CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(acl.grantee) END AS papel,
      acl.privilege_type AS privilegio,
      acl.is_grantable AS concedivel
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
    WHERE n.nspname = 'public' AND c.relname = $1
    ORDER BY papel, privilegio
  `, [TABELA])

  return {
    colunas: colunas.rows,
    restricoes: restricoes.rows,
    indices: indices.rows,
    rls: seguranca.rows[0]?.rls ?? false,
    rlsForcada: seguranca.rows[0]?.rls_forcada ?? false,
    politicas: politicas.rows,
    sequencias: sequencias.rows,
    privilegios: privilegios.rows,
  }
}

function definicaoColuna(coluna, incluirPadrao = true) {
  let sql = `${q(coluna.nome)} ${coluna.tipo}`
  if (coluna.collation && coluna.collation !== 'default') sql += ` COLLATE ${q(coluna.collation)}`
  if (coluna.identidade === 'a') sql += ' GENERATED ALWAYS AS IDENTITY'
  else if (coluna.identidade === 'd') sql += ' GENERATED BY DEFAULT AS IDENTITY'
  else if (coluna.gerada === 's' && coluna.padrao) sql += ` GENERATED ALWAYS AS (${coluna.padrao}) STORED`
  else if (incluirPadrao && coluna.padrao) sql += ` DEFAULT (${coluna.padrao})`
  if (coluna.nao_nulo) sql += ' NOT NULL'
  return sql
}

async function garantirSequencias(destino, estrutura) {
  for (const seq of estrutura.sequencias) {
    await destino.query(`
      CREATE SEQUENCE IF NOT EXISTS ${qualificado('public', seq.nome)}
      AS ${seq.tipo}
      START WITH ${Number(seq.inicio)}
      INCREMENT BY ${Number(seq.incremento)}
      MINVALUE ${Number(seq.minimo)}
      MAXVALUE ${Number(seq.maximo)}
      CACHE ${Number(seq.cache)}
      ${seq.ciclo ? 'CYCLE' : 'NO CYCLE'}
    `)
  }
}

async function garantirTabela(destino, estrutura) {
  const existe = await destino.query(
    `SELECT to_regclass($1) IS NOT NULL AS existe`,
    [`public.${TABELA}`],
  )

  await garantirSequencias(destino, estrutura)

  if (!existe.rows[0].existe) {
    const partes = estrutura.colunas.map((c) => definicaoColuna(c))
    // PK/UNIQUE/CHECK/EXCLUDE entram na criação; FK depois, já com a tabela presente.
    for (const restricao of estrutura.restricoes.filter((r) => !['f', 'n', 't'].includes(r.tipo))) {
      partes.push(`CONSTRAINT ${q(restricao.nome)} ${normalizarDefinicao(restricao.definicao)}`)
    }
    await destino.query(`CREATE TABLE ${qualificado('public', TABELA)} (${partes.join(', ')})`)
  } else {
    const atuais = await destino.query(`
      SELECT column_name AS nome
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
    `, [TABELA])
    const nomesAtuais = new Set(atuais.rows.map((r) => r.nome))
    for (const coluna of estrutura.colunas) {
      if (!nomesAtuais.has(coluna.nome)) {
        // Sem NOT NULL imediato para não falhar se já houver linhas; o padrão da origem é aplicado.
        const definicao = definicaoColuna({ ...coluna, nao_nulo: false })
        await destino.query(
          `ALTER TABLE ${qualificado('public', TABELA)} ADD COLUMN ${definicao}`,
        )
      }
    }
    for (const restricao of estrutura.restricoes.filter((r) => !['n', 't'].includes(r.tipo))) {
      const existeRestricao = await destino.query(`
        SELECT 1
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = $1 AND con.conname = $2
      `, [TABELA, restricao.nome])
      if (existeRestricao.rowCount === 0) {
        await destino.query(
          `ALTER TABLE ${qualificado('public', TABELA)} ADD CONSTRAINT ${q(restricao.nome)} ${normalizarDefinicao(restricao.definicao)}`,
        )
      }
    }
  }

  if (existe.rows[0].existe) {
    for (const restricao of estrutura.restricoes.filter((r) => r.tipo === 'f')) {
      const existeFk = await destino.query(`
        SELECT 1 FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = $1 AND con.conname = $2
      `, [TABELA, restricao.nome])
      if (existeFk.rowCount === 0) {
        await destino.query(
          `ALTER TABLE ${qualificado('public', TABELA)} ADD CONSTRAINT ${q(restricao.nome)} ${normalizarDefinicao(restricao.definicao)}`,
        )
      }
    }
  } else {
    for (const restricao of estrutura.restricoes.filter((r) => r.tipo === 'f')) {
      await destino.query(
        `ALTER TABLE ${qualificado('public', TABELA)} ADD CONSTRAINT ${q(restricao.nome)} ${normalizarDefinicao(restricao.definicao)}`,
      )
    }
  }

  for (const seq of estrutura.sequencias) {
    await destino.query(
      `ALTER SEQUENCE ${qualificado('public', seq.nome)} OWNED BY ${qualificado('public', TABELA)}.${q(seq.coluna)}`,
    )
  }

  for (const indice of estrutura.indices) {
    const definicao = indice.definicao.replace(
      /^CREATE (UNIQUE )?INDEX /i,
      (_m, unico) => `CREATE ${unico ?? ''}INDEX IF NOT EXISTS `,
    )
    await destino.query(definicao)
  }

  await destino.query(
    `ALTER TABLE ${qualificado('public', TABELA)} ${estrutura.rls ? 'ENABLE' : 'DISABLE'} ROW LEVEL SECURITY`,
  )
  await destino.query(
    `ALTER TABLE ${qualificado('public', TABELA)} ${estrutura.rlsForcada ? 'FORCE' : 'NO FORCE'} ROW LEVEL SECURITY`,
  )

  for (const politica of estrutura.politicas) {
    const existePolitica = await destino.query(`
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = $1 AND policyname = $2
    `, [TABELA, politica.nome])
    if (existePolitica.rowCount > 0) continue
    const papeis = (politica.roles ?? ['public'])
      .map((papel) => (papel === 'public' ? 'PUBLIC' : q(papel)))
      .join(', ')
    let sql = `CREATE POLICY ${q(politica.nome)} ON ${qualificado('public', TABELA)}`
    sql += ` AS ${politica.permissive === 'RESTRICTIVE' ? 'RESTRICTIVE' : 'PERMISSIVE'}`
    sql += ` FOR ${politica.cmd} TO ${papeis}`
    if (politica.qual) sql += ` USING (${politica.qual})`
    if (politica.with_check) sql += ` WITH CHECK (${politica.with_check})`
    await destino.query(sql)
  }

  // Fecha acesso público como na origem e concede somente privilégios de papéis existentes.
  await destino.query(`REVOKE ALL ON TABLE ${qualificado('public', TABELA)} FROM PUBLIC`)
  for (const item of estrutura.privilegios) {
    if (item.papel === 'PUBLIC') continue
    const papelExiste = await destino.query(
      'SELECT 1 FROM pg_roles WHERE rolname = $1',
      [item.papel],
    )
    if (papelExiste.rowCount === 0) continue
    await destino.query(
      `GRANT ${item.privilegio} ON TABLE ${qualificado('public', TABELA)} TO ${q(item.papel)}${item.concedivel ? ' WITH GRANT OPTION' : ''}`,
    )
  }
  for (const papel of ['anon', 'authenticated']) {
    const existePapel = await destino.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [papel])
    const concedidoNaOrigem = estrutura.privilegios.some((p) => p.papel === papel)
    if (existePapel.rowCount > 0 && !concedidoNaOrigem) {
      await destino.query(`REVOKE ALL ON TABLE ${qualificado('public', TABELA)} FROM ${q(papel)}`)
    }
  }
}

function canonico(valor) {
  if (valor instanceof Date) return valor.toISOString()
  if (Array.isArray(valor)) return valor.map(canonico)
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(Object.entries(valor).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonico(v)]))
  }
  return valor
}

async function executar() {
  const origem = new Client({ connectionString: origemUrl })
  const destino = new Client({ connectionString: destinoUrl })
  let transacaoDestino = false

  try {
    await origem.connect()
    await destino.connect()
    await origem.query('BEGIN TRANSACTION READ ONLY')
    await destino.query('BEGIN')
    transacaoDestino = true
    await destino.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`agenda-jhoninha-${TABELA}-neon`])

    const tabelasOrigem = await tabelasPublicas(origem)
    const tabelasDestinoAntes = await tabelasPublicas(destino)
    if (tabelasOrigem.length !== 15 || !tabelasOrigem.includes(TABELA)) {
      throw new Error(`Origem inesperada: ${tabelasOrigem.length} tabelas públicas; esperado 15 incluindo ${TABELA}.`)
    }

    const estrutura = await estruturaTabela(origem)
    if (estrutura.colunas.length === 0) throw new Error(`Estrutura de ${TABELA} não encontrada na origem.`)

    const colunas = estrutura.colunas.map((c) => c.nome)
    const pk = estrutura.restricoes.find((r) => r.tipo === 'p')
    if (!pk) throw new Error(`${TABELA} sem chave primária na origem; inserção segura interrompida.`)

    const registrosOrigem = await origem.query(
      `SELECT ${colunas.map(q).join(', ')} FROM ${qualificado('public', TABELA)}`,
    )
    const contagensOrigem = await contagens(origem, tabelasOrigem)
    const contagensDestinoAntes = await contagens(destino, tabelasDestinoAntes)

    await garantirTabela(destino, estrutura)

    const existentes = await destino.query(
      `SELECT ${colunas.map(q).join(', ')} FROM ${qualificado('public', TABELA)}`,
    )
    const porIdDestino = new Map(existentes.rows.map((r) => [String(r.id), r]))
    let divergentesPreservados = 0
    for (const registro of registrosOrigem.rows) {
      const atual = porIdDestino.get(String(registro.id))
      if (atual && JSON.stringify(canonico(atual)) !== JSON.stringify(canonico(registro))) {
        divergentesPreservados += 1
      }
    }

    let inseridos = 0
    if (registrosOrigem.rows.length > 0) {
      const placeholders = colunas.map((_, i) => `$${i + 1}`).join(', ')
      const sql = `
        INSERT INTO ${qualificado('public', TABELA)} (${colunas.map(q).join(', ')})
        VALUES (${placeholders})
        ON CONFLICT DO NOTHING
      `
      for (const registro of registrosOrigem.rows) {
        const resultado = await destino.query(sql, colunas.map((c) => registro[c]))
        inseridos += resultado.rowCount
      }
    }

    for (const seq of estrutura.sequencias) {
      const maximo = await destino.query(
        `SELECT max(${q(seq.coluna)}) AS maximo FROM ${qualificado('public', TABELA)}`,
      )
      if (maximo.rows[0].maximo !== null) {
        await destino.query(
          `SELECT setval($1::regclass, $2::bigint, true)`,
          [`public.${seq.nome}`, String(maximo.rows[0].maximo)],
        )
      }
    }

    const tabelasDestinoDepois = await tabelasPublicas(destino)
    const contagensDestinoDepois = await contagens(destino, tabelasDestinoDepois)
    const faltantes = tabelasOrigem.filter((t) => !tabelasDestinoDepois.includes(t))
    const extras = tabelasDestinoDepois.filter((t) => !tabelasOrigem.includes(t))
    const divergenciasContagem = tabelasOrigem
      .filter((t) => contagensOrigem[t] !== contagensDestinoDepois[t])
      .map((t) => ({ tabela: t, supabase: contagensOrigem[t], neon: contagensDestinoDepois[t] }))

    if (faltantes.length > 0 || divergenciasContagem.length > 0) {
      throw new Error(`Validação falhou; rollback aplicado. Faltantes=${faltantes.join(',') || 'nenhuma'}; contagens divergentes=${JSON.stringify(divergenciasContagem)}`)
    }

    const estruturaDestino = await estruturaTabela(destino)
    const validacaoEstrutura = {
      colunas: estruturaDestino.colunas.length,
      restricoes: estruturaDestino.restricoes.length,
      indices: estruturaDestino.indices.length,
      politicas: estruturaDestino.politicas.length,
      sequencias: estruturaDestino.sequencias.length,
      rls: estruturaDestino.rls,
      rls_forcada: estruturaDestino.rlsForcada,
    }
    if (
      validacaoEstrutura.colunas !== estrutura.colunas.length ||
      validacaoEstrutura.restricoes !== estrutura.restricoes.length ||
      validacaoEstrutura.indices !== estrutura.indices.length ||
      validacaoEstrutura.politicas !== estrutura.politicas.length ||
      validacaoEstrutura.sequencias !== estrutura.sequencias.length ||
      validacaoEstrutura.rls !== estrutura.rls ||
      validacaoEstrutura.rls_forcada !== estrutura.rlsForcada
    ) {
      throw new Error('Validação estrutural de avisos_clientes falhou; rollback aplicado.')
    }

    await destino.query('COMMIT')
    transacaoDestino = false
    await origem.query('COMMIT')

    const relatorio = {
      status: 'ok',
      tabela: TABELA,
      tabelas_supabase: tabelasOrigem.length,
      tabelas_neon_antes: tabelasDestinoAntes.length,
      tabelas_neon_depois: tabelasDestinoDepois.length,
      tabelas_extras_neon_preservadas: extras,
      avisos_supabase: registrosOrigem.rowCount,
      avisos_neon_antes: contagensDestinoAntes[TABELA] ?? 0,
      avisos_inseridos: inseridos,
      avisos_neon_depois: contagensDestinoDepois[TABELA],
      divergentes_preservados: divergentesPreservados,
      contagens_supabase: contagensOrigem,
      contagens_neon_depois: contagensDestinoDepois,
      estrutura: validacaoEstrutura,
    }
    console.log('RELATORIO_JSON_INICIO')
    console.log(JSON.stringify(relatorio))
    console.log('RELATORIO_JSON_FIM')
  } catch (erro) {
    if (transacaoDestino) {
      try { await destino.query('ROLLBACK') } catch {}
    }
    try { await origem.query('ROLLBACK') } catch {}
    console.error(`ERRO: ${erro.message}`)
    console.error(JSON.stringify({ codigo: erro.code ?? null, posicao: erro.position ?? null, detalhe: erro.detail ?? null, dica: erro.hint ?? null }))
    process.exitCode = 1
  } finally {
    await Promise.allSettled([origem.end(), destino.end()])
  }
}

await executar()
