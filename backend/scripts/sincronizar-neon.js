#!/usr/bin/env node
/**
 * Sincronização segura Supabase -> Neon.
 *
 * Modos:
 * - comparar: somente leitura nos dois bancos;
 * - executar: cria o que falta no Neon e insere somente registros ausentes.
 *
 * Nunca apaga nem sobrescreve registros divergentes ou extras do Neon.
 * As credenciais vêm apenas de DATABASE_URL e NEON_DATABASE_URL.
 */

import { readFileSync } from 'node:fs'
import pg from 'pg'

const { Client } = pg
let modoArquivo = ''
try {
  modoArquivo = readFileSync(new URL('./sincronizar-neon-modo.txt', import.meta.url), 'utf8').trim()
} catch {
  modoArquivo = ''
}
const modoBruto = (process.env.SYNC_MODO || modoArquivo || process.env.SYNC_MODE || 'comparar').toLowerCase()
const modo = ['executar', 'incremental', 'full'].includes(modoBruto) ? 'executar' : 'comparar'

if (!process.env.DATABASE_URL || !process.env.NEON_DATABASE_URL) {
  console.error('ERRO: DATABASE_URL e NEON_DATABASE_URL devem estar configuradas.')
  process.exit(1)
}

const citar = (nome) => `"${String(nome).replaceAll('"', '""')}"`
const qualificado = (nome) => `public.${citar(nome)}`

function configuracaoConexao(connectionString) {
  const url = new URL(connectionString)
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
  return {
    connectionString,
    connectionTimeoutMillis: 20_000,
    query_timeout: 120_000,
    ...(local ? {} : { ssl: { rejectUnauthorized: false } }),
  }
}

function canonico(valor) {
  if (valor === null || valor === undefined) return null
  if (valor instanceof Date) return { __data: valor.toISOString() }
  if (Buffer.isBuffer(valor)) return { __bytes: valor.toString('base64') }
  if (typeof valor === 'bigint') return { __bigint: valor.toString() }
  if (Array.isArray(valor)) return valor.map(canonico)
  if (typeof valor === 'object') {
    return Object.fromEntries(
      Object.keys(valor).sort().map((chave) => [chave, canonico(valor[chave])]),
    )
  }
  return valor
}

const chaveRegistro = (registro, colunas) =>
  JSON.stringify(colunas.map((coluna) => canonico(registro[coluna])))

async function lerCatalogo(cliente) {
  const tabelas = await cliente.query(`
    SELECT c.relname AS nome, c.relrowsecurity AS rls, c.relforcerowsecurity AS rls_forcado
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname
  `)
  const colunas = await cliente.query(`
    SELECT c.relname AS tabela, a.attname AS nome, a.attnum AS posicao,
           format_type(a.atttypid, a.atttypmod) AS tipo, a.attnotnull AS obrigatoria,
           pg_get_expr(d.adbin, d.adrelid) AS padrao,
           a.attidentity AS identidade, a.attgenerated AS gerada,
           coll.collname AS collation
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    LEFT JOIN pg_collation coll ON coll.oid = a.attcollation AND coll.collname <> 'default'
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname, a.attnum
  `)
  const restricoes = await cliente.query(`
    SELECT c.relname AS tabela, con.conname AS nome, con.contype AS tipo,
           pg_get_constraintdef(con.oid, true) AS definicao,
           ref.relname AS tabela_referenciada, con.convalidated AS validada
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_class ref ON ref.oid = con.confrelid
    WHERE n.nspname = 'public'
    ORDER BY c.relname, con.conname
  `)
  const indices = await cliente.query(`
    SELECT tabela.relname AS tabela, indice.relname AS nome,
           pg_get_indexdef(indice.oid) AS definicao, i.indisunique AS unico
    FROM pg_index i
    JOIN pg_class indice ON indice.oid = i.indexrelid
    JOIN pg_class tabela ON tabela.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = tabela.relnamespace
    WHERE n.nspname = 'public'
      AND NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = indice.oid)
    ORDER BY tabela.relname, indice.relname
  `)
  const politicas = await cliente.query(`
    SELECT c.relname AS tabela, p.polname AS nome, p.polpermissive AS permissiva,
           p.polcmd AS comando,
           ARRAY(SELECT rolname FROM pg_roles WHERE oid = ANY(p.polroles)) AS papeis,
           pg_get_expr(p.polqual, p.polrelid) AS usando,
           pg_get_expr(p.polwithcheck, p.polrelid) AS verificando
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
    ORDER BY c.relname, p.polname
  `)
  const sequencias = await cliente.query(`
    SELECT c.relname AS nome, format_type(s.seqtypid, NULL) AS tipo,
           s.seqstart AS inicio, s.seqincrement AS incremento,
           s.seqmin AS minimo, s.seqmax AS maximo, s.seqcache AS cache,
           s.seqcycle AS ciclica,
           tabela.relname AS tabela_dona, atributo.attname AS coluna_dona
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_sequence s ON s.seqrelid = c.oid
    LEFT JOIN pg_depend dep ON dep.objid = c.oid AND dep.deptype IN ('a', 'i')
    LEFT JOIN pg_class tabela ON tabela.oid = dep.refobjid
    LEFT JOIN pg_attribute atributo
      ON atributo.attrelid = dep.refobjid AND atributo.attnum = dep.refobjsubid
    WHERE n.nspname = 'public' AND c.relkind = 'S'
    ORDER BY c.relname
  `)
  const tipos = await cliente.query(`
    SELECT t.typname AS nome, t.typtype AS tipo,
           ARRAY(
             SELECT e.enumlabel FROM pg_enum e
             WHERE e.enumtypid = t.oid ORDER BY e.enumsortorder
           ) AS rotulos,
           format_type(t.typbasetype, t.typtypmod) AS tipo_base,
           t.typnotnull AS obrigatorio, t.typdefault AS padrao
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd')
    ORDER BY t.typname
  `)
  const extensoes = await cliente.query(
    `SELECT extname AS nome FROM pg_extension WHERE extname <> 'plpgsql' ORDER BY extname`,
  )
  const papeis = await cliente.query(`SELECT rolname AS nome FROM pg_roles ORDER BY rolname`)

  const catalogo = {
    tabelas: new Map(),
    sequencias: new Map(sequencias.rows.map((s) => [s.nome, s])),
    tipos: new Map(tipos.rows.map((t) => [t.nome, t])),
    extensoes: extensoes.rows.map((e) => e.nome),
    papeis: new Set(papeis.rows.map((p) => p.nome)),
  }
  for (const tabela of tabelas.rows) {
    catalogo.tabelas.set(tabela.nome, {
      ...tabela,
      colunas: [],
      restricoes: [],
      indices: [],
      politicas: [],
    })
  }
  for (const coluna of colunas.rows) catalogo.tabelas.get(coluna.tabela)?.colunas.push(coluna)
  for (const restricao of restricoes.rows) {
    catalogo.tabelas.get(restricao.tabela)?.restricoes.push(restricao)
  }
  for (const indice of indices.rows) catalogo.tabelas.get(indice.tabela)?.indices.push(indice)
  for (const politica of politicas.rows) {
    catalogo.tabelas.get(politica.tabela)?.politicas.push(politica)
  }
  return catalogo
}

function chavePrimaria(tabela) {
  const restricao = tabela.restricoes.find((r) => r.tipo === 'p')
  if (!restricao) return []
  const trecho = restricao.definicao.match(/\(([^)]+)\)/)?.[1] || ''
  return trecho.split(',').map((c) => c.trim().replace(/^"|"$/g, '')).filter(Boolean)
}

async function lerLinhas(cliente, tabela, colunas) {
  if (!colunas.length) return []
  const resultado = await cliente.query(
    `SELECT ${colunas.map(citar).join(', ')} FROM ${qualificado(tabela)}`,
  )
  return resultado.rows
}

async function comparar(origem, destino, catalogoOrigem, catalogoDestino) {
  const relatorio = {
    modo,
    tabelasOrigem: [...catalogoOrigem.tabelas.keys()],
    tabelasDestino: [...catalogoDestino.tabelas.keys()],
    tabelasFaltantes: [],
    tabelasExtrasDestino: [],
    colunasFaltantes: {},
    diferencasColunas: {},
    restricoesFaltantes: {},
    indicesFaltantes: {},
    politicasFaltantes: {},
    sequenciasFaltantes: [...catalogoOrigem.sequencias.keys()]
      .filter((nome) => !catalogoDestino.sequencias.has(nome)),
    tiposFaltantes: [...catalogoOrigem.tipos.keys()]
      .filter((nome) => !catalogoDestino.tipos.has(nome)),
    extensoesFaltantes: catalogoOrigem.extensoes
      .filter((nome) => !catalogoDestino.extensoes.includes(nome)),
    dados: {},
    totais: { faltantes: 0, divergentes: 0, extrasDestino: 0 },
  }

  for (const [nome, tabelaOrigem] of catalogoOrigem.tabelas) {
    const tabelaDestino = catalogoDestino.tabelas.get(nome)
    if (!tabelaDestino) relatorio.tabelasFaltantes.push(nome)

    const colunasDestino = new Map((tabelaDestino?.colunas || []).map((c) => [c.nome, c]))
    const faltantes = tabelaOrigem.colunas.filter((c) => !colunasDestino.has(c.nome))
    if (faltantes.length) relatorio.colunasFaltantes[nome] = faltantes.map((c) => c.nome)

    const diferencas = []
    for (const coluna of tabelaOrigem.colunas) {
      const outra = colunasDestino.get(coluna.nome)
      if (!outra) continue
      const campos = ['tipo', 'obrigatoria', 'padrao', 'identidade', 'gerada']
        .filter((campo) => String(coluna[campo] ?? '') !== String(outra[campo] ?? ''))
      if (campos.length) diferencas.push({ coluna: coluna.nome, campos })
    }
    if (diferencas.length) relatorio.diferencasColunas[nome] = diferencas

    const compararNomes = (origemItens, destinoItens) => {
      const existentes = new Set((destinoItens || []).map((item) => item.nome))
      return origemItens.filter((item) => !existentes.has(item.nome)).map((item) => item.nome)
    }
    const restricoes = compararNomes(tabelaOrigem.restricoes, tabelaDestino?.restricoes)
    const indices = compararNomes(tabelaOrigem.indices, tabelaDestino?.indices)
    const politicas = compararNomes(tabelaOrigem.politicas, tabelaDestino?.politicas)
    if (restricoes.length) relatorio.restricoesFaltantes[nome] = restricoes
    if (indices.length) relatorio.indicesFaltantes[nome] = indices
    if (politicas.length) relatorio.politicasFaltantes[nome] = politicas

    const nomesOrigem = tabelaOrigem.colunas.map((c) => c.nome)
    const comuns = tabelaDestino
      ? nomesOrigem.filter((coluna) => colunasDestino.has(coluna))
      : nomesOrigem
    const linhasOrigem = await lerLinhas(origem, nome, comuns)
    const linhasDestino = tabelaDestino ? await lerLinhas(destino, nome, comuns) : []
    const pk = chavePrimaria(tabelaOrigem).filter((coluna) => comuns.includes(coluna))
    let faltantesDados = []
    let divergentes = 0
    let extras = 0

    if (pk.length) {
      const mapaDestino = new Map(
        linhasDestino.map((linha) => [chaveRegistro(linha, pk), linha]),
      )
      const chavesOrigem = new Set()
      for (const linha of linhasOrigem) {
        const chave = chaveRegistro(linha, pk)
        chavesOrigem.add(chave)
        const existente = mapaDestino.get(chave)
        if (!existente) faltantesDados.push(linha)
        else if (chaveRegistro(linha, comuns) !== chaveRegistro(existente, comuns)) {
          divergentes += 1
        }
      }
      extras = linhasDestino.filter((linha) => !chavesOrigem.has(chaveRegistro(linha, pk))).length
    } else {
      const contagemDestino = new Map()
      for (const linha of linhasDestino) {
        const chave = chaveRegistro(linha, comuns)
        contagemDestino.set(chave, (contagemDestino.get(chave) || 0) + 1)
      }
      for (const linha of linhasOrigem) {
        const chave = chaveRegistro(linha, comuns)
        const quantidade = contagemDestino.get(chave) || 0
        if (quantidade > 0) contagemDestino.set(chave, quantidade - 1)
        else faltantesDados.push(linha)
      }
      extras = [...contagemDestino.values()].reduce((total, valor) => total + valor, 0)
    }

    relatorio.dados[nome] = {
      origem: linhasOrigem.length,
      destino: linhasDestino.length,
      faltantes: faltantesDados.length,
      divergentes,
      extrasDestino: extras,
      chavePrimaria: pk,
      colunasComuns: comuns,
      linhasFaltantes: faltantesDados,
    }
    relatorio.totais.faltantes += faltantesDados.length
    relatorio.totais.divergentes += divergentes
    relatorio.totais.extrasDestino += extras
  }

  relatorio.tabelasExtrasDestino = [...catalogoDestino.tabelas.keys()]
    .filter((nome) => !catalogoOrigem.tabelas.has(nome))
  return relatorio
}

function ordemTabelas(catalogo) {
  const dependencias = new Map()
  for (const [nome, tabela] of catalogo.tabelas) {
    dependencias.set(
      nome,
      new Set(
        tabela.restricoes
          .filter((r) => r.tipo === 'f' && r.tabela_referenciada && r.tabela_referenciada !== nome)
          .map((r) => r.tabela_referenciada),
      ),
    )
  }
  const ordem = []
  const restantes = new Set(catalogo.tabelas.keys())
  while (restantes.size) {
    const prontas = [...restantes]
      .filter((nome) => [...dependencias.get(nome)].every((dep) => !restantes.has(dep)))
      .sort()
    if (!prontas.length) {
      ordem.push(...[...restantes].sort())
      break
    }
    for (const nome of prontas) {
      ordem.push(nome)
      restantes.delete(nome)
    }
  }
  return ordem
}

function definicaoColuna(coluna) {
  let sql = `${citar(coluna.nome)} ${coluna.tipo}`
  if (coluna.collation) sql += ` COLLATE ${citar(coluna.collation)}`
  if (coluna.gerada === 's') sql += ` GENERATED ALWAYS AS (${coluna.padrao}) STORED`
  else if (coluna.identidade === 'a') sql += ' GENERATED ALWAYS AS IDENTITY'
  else if (coluna.identidade === 'd') sql += ' GENERATED BY DEFAULT AS IDENTITY'
  else if (coluna.padrao) sql += ` DEFAULT ${coluna.padrao}`
  if (coluna.obrigatoria) sql += ' NOT NULL'
  return sql
}

async function tentar(destino, falhas, descricao, sql, parametros = []) {
  await destino.query('SAVEPOINT sincronizacao_item')
  try {
    const resultado = await destino.query(sql, parametros)
    await destino.query('RELEASE SAVEPOINT sincronizacao_item')
    return resultado
  } catch (erro) {
    await destino.query('ROLLBACK TO SAVEPOINT sincronizacao_item')
    await destino.query('RELEASE SAVEPOINT sincronizacao_item')
    falhas.push({ item: descricao, erro: erro.message })
    return null
  }
}

async function inserirLinhas(destino, tabela, colunas, linhas, identidadeSempre) {
  if (!linhas.length || !colunas.length) return 0
  let inseridas = 0
  const pendentes = [...linhas]

  for (let passagem = 0; passagem < 5 && pendentes.length; passagem += 1) {
    const restantes = []
    for (let inicio = 0; inicio < pendentes.length; inicio += 100) {
      const lote = pendentes.slice(inicio, inicio + 100)
      const valores = []
      const marcadores = lote.map((linha) => {
        const campos = colunas.map((coluna) => {
          valores.push(linha[coluna])
          return `$${valores.length}`
        })
        return `(${campos.join(', ')})`
      })
      const sobrescrever = identidadeSempre ? ' OVERRIDING SYSTEM VALUE' : ''
      const sql = `INSERT INTO ${qualificado(tabela)} (${colunas.map(citar).join(', ')})${sobrescrever} VALUES ${marcadores.join(', ')} ON CONFLICT DO NOTHING`
      await destino.query('SAVEPOINT sincronizacao_lote')
      try {
        const resultado = await destino.query(sql, valores)
        await destino.query('RELEASE SAVEPOINT sincronizacao_lote')
        inseridas += resultado.rowCount
      } catch {
        await destino.query('ROLLBACK TO SAVEPOINT sincronizacao_lote')
        await destino.query('RELEASE SAVEPOINT sincronizacao_lote')
        if (lote.length === 1) restantes.push(lote[0])
        else pendentes.push(...lote)
      }
    }
    if (restantes.length === pendentes.length) break
    pendentes.length = 0
    pendentes.push(...restantes)
  }
  if (pendentes.length) {
    throw new Error(`Não foi possível inserir ${pendentes.length} registro(s) em ${tabela}.`)
  }
  return inseridas
}

async function executar(origem, destino, catalogoOrigem, catalogoDestino, relatorio) {
  const resultado = {
    tabelasCriadas: [],
    colunasCriadas: {},
    linhasInseridas: {},
    falhasEstrutura: [],
    bloqueios: [],
  }

  await destino.query('BEGIN')
  try {
    await destino.query(`SELECT pg_advisory_xact_lock(hashtext('agendajhoninha-sincronizar-neon'))`)

    for (const nome of relatorio.extensoesFaltantes) {
      await tentar(
        destino,
        resultado.falhasEstrutura,
        `extensão ${nome}`,
        `CREATE EXTENSION IF NOT EXISTS ${citar(nome)}`,
      )
    }

    for (const nome of relatorio.tiposFaltantes) {
      const tipo = catalogoOrigem.tipos.get(nome)
      const sql = tipo.tipo === 'e'
        ? `CREATE TYPE ${qualificado(nome)} AS ENUM (${tipo.rotulos.map((r) => `'${String(r).replaceAll("'", "''")}'`).join(', ')})`
        : `CREATE DOMAIN ${qualificado(nome)} AS ${tipo.tipo_base}${tipo.padrao ? ` DEFAULT ${tipo.padrao}` : ''}${tipo.obrigatorio ? ' NOT NULL' : ''}`
      await tentar(destino, resultado.falhasEstrutura, `tipo ${nome}`, sql)
    }

    for (const nome of relatorio.sequenciasFaltantes) {
      const s = catalogoOrigem.sequencias.get(nome)
      await tentar(
        destino,
        resultado.falhasEstrutura,
        `sequência ${nome}`,
        `CREATE SEQUENCE IF NOT EXISTS ${qualificado(nome)} AS ${s.tipo} START WITH ${s.inicio} INCREMENT BY ${s.incremento} MINVALUE ${s.minimo} MAXVALUE ${s.maximo} CACHE ${s.cache} ${s.ciclica ? 'CYCLE' : 'NO CYCLE'}`,
      )
    }

    for (const nome of ordemTabelas(catalogoOrigem)) {
      const tabelaOrigem = catalogoOrigem.tabelas.get(nome)
      const tabelaDestino = catalogoDestino.tabelas.get(nome)
      if (!tabelaDestino) {
        const colunas = tabelaOrigem.colunas.map(definicaoColuna)
        const restricoes = tabelaOrigem.restricoes
          .filter((r) => r.tipo !== 'f')
          .map((r) => `CONSTRAINT ${citar(r.nome)} ${r.definicao}`)
        const criado = await tentar(
          destino,
          resultado.falhasEstrutura,
          `tabela ${nome}`,
          `CREATE TABLE IF NOT EXISTS ${qualificado(nome)} (${[...colunas, ...restricoes].join(', ')})`,
        )
        if (criado) resultado.tabelasCriadas.push(nome)
      } else {
        const existentes = new Set(tabelaDestino.colunas.map((c) => c.nome))
        for (const coluna of tabelaOrigem.colunas.filter((c) => !existentes.has(c.nome))) {
          const criada = await tentar(
            destino,
            resultado.falhasEstrutura,
            `coluna ${nome}.${coluna.nome}`,
            `ALTER TABLE ${qualificado(nome)} ADD COLUMN IF NOT EXISTS ${definicaoColuna(coluna)}`,
          )
          if (criada) {
            resultado.colunasCriadas[nome] = [...(resultado.colunasCriadas[nome] || []), coluna.nome]
          }
        }
      }
    }

    for (const nome of ordemTabelas(catalogoOrigem)) {
      const tabelaOrigem = catalogoOrigem.tabelas.get(nome)
      const tabelaDestino = catalogoDestino.tabelas.get(nome)
      const dados = relatorio.dados[nome]
      const colunasInsercao = dados.colunasComuns.filter((coluna) => {
        const definicao = tabelaOrigem.colunas.find((c) => c.nome === coluna)
        return definicao?.gerada !== 's'
      })
      const bloqueantes = (tabelaDestino?.colunas || []).filter((coluna) =>
        !dados.colunasComuns.includes(coluna.nome)
        && coluna.obrigatoria
        && !coluna.padrao
        && !coluna.identidade
        && coluna.gerada !== 's')
      if (bloqueantes.length && dados.linhasFaltantes.length) {
        resultado.bloqueios.push({
          tabela: nome,
          motivo: `colunas obrigatórias só no Neon: ${bloqueantes.map((c) => c.nome).join(', ')}`,
        })
        resultado.linhasInseridas[nome] = 0
        continue
      }
      resultado.linhasInseridas[nome] = await inserirLinhas(
        destino,
        nome,
        colunasInsercao,
        dados.linhasFaltantes,
        tabelaOrigem.colunas.some((c) => c.identidade === 'a' && colunasInsercao.includes(c.nome)),
      )
    }

    for (const [nome, tabelaOrigem] of catalogoOrigem.tabelas) {
      const tabelaDestino = catalogoDestino.tabelas.get(nome)
      const existentes = new Set((tabelaDestino?.restricoes || []).map((r) => r.nome))
      for (const restricao of tabelaOrigem.restricoes) {
        if (existentes.has(restricao.nome)) continue
        if (!tabelaDestino && restricao.tipo !== 'f') continue
        await tentar(
          destino,
          resultado.falhasEstrutura,
          `restrição ${nome}.${restricao.nome}`,
          `ALTER TABLE ${qualificado(nome)} ADD CONSTRAINT ${citar(restricao.nome)} ${restricao.definicao}`,
        )
      }
      const indicesExistentes = new Set((tabelaDestino?.indices || []).map((i) => i.nome))
      for (const indice of tabelaOrigem.indices.filter((i) => !indicesExistentes.has(i.nome))) {
        const sql = indice.definicao.replace(
          /^CREATE (UNIQUE )?INDEX /i,
          (_trecho, unico) => `CREATE ${unico || ''}INDEX IF NOT EXISTS `,
        )
        await tentar(destino, resultado.falhasEstrutura, `índice ${nome}.${indice.nome}`, sql)
      }
      if (tabelaOrigem.rls) {
        await tentar(
          destino,
          resultado.falhasEstrutura,
          `RLS ${nome}`,
          `ALTER TABLE ${qualificado(nome)} ENABLE ROW LEVEL SECURITY`,
        )
      }
      if (tabelaOrigem.rls_forcado) {
        await tentar(
          destino,
          resultado.falhasEstrutura,
          `RLS forçado ${nome}`,
          `ALTER TABLE ${qualificado(nome)} FORCE ROW LEVEL SECURITY`,
        )
      }
      const politicasExistentes = new Set((tabelaDestino?.politicas || []).map((p) => p.nome))
      for (const politica of tabelaOrigem.politicas.filter((p) => !politicasExistentes.has(p.nome))) {
        const papeis = politica.papeis?.length ? politica.papeis : ['public']
        if (papeis.some((papel) => papel !== 'public' && !catalogoDestino.papeis.has(papel))) {
          resultado.falhasEstrutura.push({
            item: `política ${nome}.${politica.nome}`,
            erro: 'papel da política não existe no Neon',
          })
          continue
        }
        const comando = { r: 'SELECT', a: 'INSERT', w: 'UPDATE', d: 'DELETE', '*': 'ALL' }[politica.comando] || 'ALL'
        let sql = `CREATE POLICY ${citar(politica.nome)} ON ${qualificado(nome)} AS ${politica.permissiva ? 'PERMISSIVE' : 'RESTRICTIVE'} FOR ${comando} TO ${papeis.map(citar).join(', ')}`
        if (politica.usando) sql += ` USING (${politica.usando})`
        if (politica.verificando) sql += ` WITH CHECK (${politica.verificando})`
        await tentar(destino, resultado.falhasEstrutura, `política ${nome}.${politica.nome}`, sql)
      }
    }

    for (const [nome, sequencia] of catalogoOrigem.sequencias) {
      if (sequencia.tabela_dona && sequencia.coluna_dona) {
        await tentar(
          destino,
          resultado.falhasEstrutura,
          `dona da sequência ${nome}`,
          `ALTER SEQUENCE ${qualificado(nome)} OWNED BY ${qualificado(sequencia.tabela_dona)}.${citar(sequencia.coluna_dona)}`,
        )
      }
      let ultimoOrigem = null
      try {
        const estado = await origem.query(
          `SELECT last_value, is_called FROM ${qualificado(nome)}`,
        )
        ultimoOrigem = estado.rows[0]
      } catch {
        ultimoOrigem = null
      }
      let maiorDestino = null
      if (sequencia.tabela_dona && sequencia.coluna_dona) {
        const maior = await destino.query(
          `SELECT MAX(${citar(sequencia.coluna_dona)}) AS maior FROM ${qualificado(sequencia.tabela_dona)}`,
        )
        maiorDestino = maior.rows[0].maior
      }
      const candidatos = [maiorDestino, ultimoOrigem?.is_called ? ultimoOrigem.last_value : null]
        .filter((valor) => valor !== null && valor !== undefined)
        .map(BigInt)
      if (candidatos.length) {
        const maior = candidatos.reduce((a, b) => (a > b ? a : b))
        await tentar(
          destino,
          resultado.falhasEstrutura,
          `valor da sequência ${nome}`,
          `SELECT setval($1::regclass, $2::bigint, true)`,
          [`public.${nome}`, maior.toString()],
        )
      }
    }

    await destino.query('COMMIT')
    return resultado
  } catch (erro) {
    await destino.query('ROLLBACK')
    throw erro
  }
}

function relatorioPublico(relatorio) {
  const { dados, ...restante } = relatorio
  return {
    ...restante,
    dados: Object.fromEntries(
      Object.entries(dados).map(([tabela, item]) => {
        const { linhasFaltantes, colunasComuns, ...publico } = item
        return [tabela, publico]
      }),
    ),
  }
}

function imprimirResumo(titulo, relatorio, execucao = null, validacao = null) {
  const publico = relatorioPublico(relatorio)
  console.log(`\n===== ${titulo} =====`)
  console.log(`Modo: ${modo}`)
  console.log(`Tabelas Supabase: ${publico.tabelasOrigem.length} (${publico.tabelasOrigem.join(', ')})`)
  console.log(`Tabelas Neon: ${publico.tabelasDestino.length} (${publico.tabelasDestino.join(', ')})`)
  console.log(`Tabelas faltantes no Neon: ${publico.tabelasFaltantes.join(', ') || 'nenhuma'}`)
  console.log(`Registros faltantes: ${publico.totais.faltantes}`)
  console.log(`Registros divergentes preservados: ${publico.totais.divergentes}`)
  console.log(`Registros extras no Neon preservados: ${publico.totais.extrasDestino}`)
  for (const [tabela, item] of Object.entries(publico.dados)) {
    console.log(
      `- ${tabela}: origem=${item.origem} destino=${item.destino} faltantes=${item.faltantes} divergentes=${item.divergentes} extras=${item.extrasDestino}`,
    )
  }
  if (execucao) {
    console.log(`Tabelas criadas: ${execucao.tabelasCriadas.join(', ') || 'nenhuma'}`)
    console.log(`Linhas inseridas: ${JSON.stringify(execucao.linhasInseridas)}`)
    console.log(`Falhas de estrutura: ${JSON.stringify(execucao.falhasEstrutura)}`)
    console.log(`Bloqueios: ${JSON.stringify(execucao.bloqueios)}`)
  }
  if (validacao) {
    console.log(
      `Validação pós-execução: faltantes=${validacao.totais.faltantes} divergentes=${validacao.totais.divergentes} extras=${validacao.totais.extrasDestino} tabelasFaltantes=${validacao.tabelasFaltantes.length}`,
    )
  }
  console.log('RELATORIO_JSON_INICIO')
  console.log(JSON.stringify({ comparacao: publico, execucao, validacao: validacao ? relatorioPublico(validacao) : null }))
  console.log('RELATORIO_JSON_FIM')
}

async function principal() {
  const origem = new Client(configuracaoConexao(process.env.DATABASE_URL))
  const destino = new Client(configuracaoConexao(process.env.NEON_DATABASE_URL))
  await origem.connect()
  await destino.connect()
  try {
    await origem.query('BEGIN TRANSACTION READ ONLY')
    if (modo === 'comparar') await destino.query('BEGIN TRANSACTION READ ONLY')
    const catalogoOrigem = await lerCatalogo(origem)
    const catalogoDestino = await lerCatalogo(destino)
    const relatorio = await comparar(origem, destino, catalogoOrigem, catalogoDestino)
    await origem.query('ROLLBACK')
    if (modo === 'comparar') {
      await destino.query('ROLLBACK')
      imprimirResumo('COMPARAÇÃO SUPABASE -> NEON', relatorio)
      return
    }

    const execucao = await executar(origem, destino, catalogoOrigem, catalogoDestino, relatorio)

    await origem.query('BEGIN TRANSACTION READ ONLY')
    await destino.query('BEGIN TRANSACTION READ ONLY')
    const validacao = await comparar(
      origem,
      destino,
      await lerCatalogo(origem),
      await lerCatalogo(destino),
    )
    await origem.query('ROLLBACK')
    await destino.query('ROLLBACK')
    imprimirResumo('SINCRONIZAÇÃO SUPABASE -> NEON', relatorio, execucao, validacao)
    if (validacao.totais.faltantes > 0 || validacao.tabelasFaltantes.length > 0) {
      process.exitCode = 2
    }
  } finally {
    await origem.end().catch(() => {})
    await destino.end().catch(() => {})
  }
}

principal().catch((erro) => {
  console.error(`ERRO: ${erro.message}`)
  process.exit(1)
})
