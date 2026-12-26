#!/usr/bin/env node
/**
 * Executor temporário seguro Supabase -> Neon.
 * Cria estrutura faltante e insere somente registros ausentes.
 * Nunca apaga nem sobrescreve divergentes/extras do Neon.
 * Credenciais somente por DATABASE_URL e NEON_DATABASE_URL.
 */
import { pathToFileURL } from 'node:url'

export const MARCADOR = 'TEMP_SYNC_COMPLETO_V8_BACKEND_SCRIPTS_SINCRONIZAR_NEON'
const modo = 'executar'

export function normalizarDefinicao(definicao) {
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
          if (definicao[i + 1] === "'") resultado += definicao[++i]
          else emString = false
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

export function normalizarArrayPg(valor) {
  if (Array.isArray(valor)) return valor.map((item) => String(item))
  if (valor === null || valor === undefined || valor === '') return []
  if (typeof valor !== 'string') return [String(valor)]
  const texto = valor.trim()
  if (!texto.startsWith('{') || !texto.endsWith('}')) return [texto]
  const interno = texto.slice(1, -1)
  if (!interno) return []
  const itens = []
  let atual = ''
  let emAspas = false
  for (let i = 0; i < interno.length; i += 1) {
    const ch = interno[i]
    if (emAspas) {
      if (ch === '\\' && i + 1 < interno.length) atual += interno[++i]
      else if (ch === '"') emAspas = false
      else atual += ch
    } else if (ch === '"') emAspas = true
    else if (ch === '\\' && i + 1 < interno.length) atual += interno[++i]
    else if (ch === ',') { itens.push(atual); atual = '' }
    else atual += ch
  }
  itens.push(atual)
  return itens
}

export function normalizarTipoColuna(tipo) {
  return String(tipo ?? '')
    .trim()
    .toLowerCase()
    .replace(/\b(time|timestamp)(?:\(0\))?(?=\s+(?:without|with) time zone\b)/g, '$1(0)')
    .replace(/\b(time|timestamp)(?:\(0\))?$/g, '$1(0)')
    .replace(/\s+/g, ' ')
}

export function ehObrigatoria(coluna) {
  if (typeof coluna?.obrigatoria === 'boolean') return coluna.obrigatoria
  if (coluna?.nullable !== undefined) return String(coluna.nullable).toUpperCase() === 'NO'
  return ['true', 't', '1', 'sim', 'yes'].includes(String(coluna?.obrigatoria ?? '').toLowerCase())
}

export function normalizarDatetimePrecision(coluna) {
  const tipo = normalizarTipoColuna(coluna?.tipo ?? coluna?.data_type ?? '')
  const temporal = /\b(time|timestamp)(?:\(\d+\))?(?:\s+(?:without|with) time zone)?\b/.test(tipo)
  if (!temporal) return coluna?.datetime_precision ?? null
  const precisao = coluna?.datetime_precision
  if (precisao === null || precisao === undefined || precisao === '') return 0
  const numero = Number(precisao)
  return Number.isFinite(numero) ? numero : precisao
}

export function normalizarColunaComparacao(coluna) {
  return {
    ...coluna,
    tipo: normalizarTipoColuna(coluna?.tipo ?? coluna?.data_type ?? ''),
    nullable: ehObrigatoria(coluna) ? 'NO' : 'YES',
    obrigatoria: ehObrigatoria(coluna),
    datetime_precision: normalizarDatetimePrecision(coluna),
  }
}

export function diferencasColuna(origem, destino) {
  const a = normalizarColunaComparacao(origem)
  const b = normalizarColunaComparacao(destino)
  return ['tipo', 'nullable', 'datetime_precision', 'padrao', 'identidade', 'gerada']
    .filter((campo) => String(a[campo] ?? '') !== String(b[campo] ?? ''))
}

export function objetoExtensaoIgnorado(nome) {
  return /^pg_stat_statements(?:_|$)/.test(String(nome ?? ''))
}

export function normalizarDefinicaoEstrutura(definicao) {
  return normalizarDefinicao(String(definicao ?? ''))
    .replace(/\bpublic\./gi, '')
    .replace(/"([a-z_][a-z0-9_]*)"/gi, '$1')
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),])\s*/g, '$1')
    .trim()
    .replace(/;$/, '')
    .toLowerCase()
}

function nucleoExclusaoOuIndice(definicao, tabela = null) {
  const texto = normalizarDefinicaoEstrutura(definicao)
  let m = texto.match(/^exclude using (\w+)\((.*)\)(?: where \((.*)\))?$/)
  if (m) return { metodo: m[1], elementos: m[2], predicado: m[3] || '' }
  m = texto.match(/^create (unique )?index (?:if not exists )?[^ ]+ on (?:only )?([^ ]+) using (\w+)\((.*)\)(?: where \((.*)\))?$/)
  if (!m) return null
  if (tabela && m[2].replace(/^public\./, '') !== String(tabela).toLowerCase()) return null
  return { metodo: m[3], elementos: m[4], predicado: m[5] || '', unico: Boolean(m[1]) }
}

export function definicoesEstruturaEquivalentes(origem, destino, tabela = null) {
  if (!origem || !destino) return false
  if (normalizarDefinicaoEstrutura(origem) === normalizarDefinicaoEstrutura(destino)) return true
  const a = nucleoExclusaoOuIndice(origem, tabela)
  const b = nucleoExclusaoOuIndice(destino, tabela)
  return Boolean(a && b && a.metodo === b.metodo && a.elementos === b.elementos && a.predicado === b.predicado)
}

export function objetoEstruturaEquivalenteExistente(itemOrigem, itensDestino, tabela = null) {
  return (itensDestino || []).some((item) =>
    item.nome === itemOrigem.nome
    && definicoesEstruturaEquivalentes(itemOrigem.definicao, item.definicao, tabela))
}

export function validarSincronizacao(antes, execucao, depois) {
  const erros = []
  if (depois.tabelasFaltantes.length) erros.push(`tabelas faltantes: ${depois.tabelasFaltantes.join(', ')}`)
  const objetos = [
    ['colunasFaltantes', 'colunas'], ['restricoesFaltantes', 'restrições'],
    ['indicesFaltantes', 'índices'], ['politicasFaltantes', 'políticas'],
    ['privilegiosFaltantes', 'privilégios'],
  ]
  for (const [campo, rotulo] of objetos) {
    const total = Object.values(depois[campo] || {}).reduce((n, itens) => n + itens.length, 0)
    if (total) erros.push(`${rotulo} faltantes: ${total}`)
  }
  if (depois.sequenciasFaltantes.length) erros.push(`sequências faltantes: ${depois.sequenciasFaltantes.join(', ')}`)
  if (depois.tiposFaltantes.length) erros.push(`tipos faltantes: ${depois.tiposFaltantes.join(', ')}`)
  if (depois.extensoesFaltantes.length) erros.push(`extensões faltantes: ${depois.extensoesFaltantes.join(', ')}`)
  if (depois.rlsFaltante?.length) erros.push(`RLS faltante: ${depois.rlsFaltante.join(', ')}`)
  // Divergências preservadas (ex.: destino mais permissivo em NOT NULL quando há nulos,
  // definições equivalentes e objetos extras de extensão) são reportadas, não são
  // registros/estrutura faltantes e não devem causar rollback.
  const totalOrfaos = execucao.totalOrfaos || 0
  if (depois.totais.faltantes !== totalOrfaos) erros.push(`registros faltantes inseríveis: ${depois.totais.faltantes - totalOrfaos}`)
  if (execucao.falhasEstrutura.length) erros.push(`falhas de estrutura: ${execucao.falhasEstrutura.length}`)
  const bloqueiosNaoContabilizados = (execucao.bloqueios || []).filter((b) => !b.contabilizadoComoNaoInserivel)
  if (bloqueiosNaoContabilizados.length) erros.push(`bloqueios: ${bloqueiosNaoContabilizados.length}`)
  const inseridas = Object.values(execucao.linhasInseridas).reduce((n, v) => n + v, 0)
  if (inseridas !== antes.totais.faltantes - totalOrfaos) {
    erros.push(`inseridas (${inseridas}) diferentes dos faltantes inseríveis (${antes.totais.faltantes - totalOrfaos})`)
  }
  return erros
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
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend dep
        WHERE dep.classid = 'pg_class'::regclass AND dep.objid = c.oid AND dep.deptype = 'e'
      )
    ORDER BY c.relname
  `)
  const objetosIgnorados = await cliente.query(`
    SELECT c.relname AS nome,
           CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' ELSE c.relkind END AS tipo
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')
      AND (
        c.relname LIKE 'pg_stat_statements%'
        OR EXISTS (
          SELECT 1 FROM pg_depend dep
          WHERE dep.classid = 'pg_class'::regclass AND dep.objid = c.oid AND dep.deptype = 'e'
        )
      )
    UNION ALL
    SELECT p.proname AS nome, 'function' AS tipo
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (
        p.proname LIKE 'pg_stat_statements%'
        OR EXISTS (
          SELECT 1 FROM pg_depend dep
          WHERE dep.classid = 'pg_proc'::regclass AND dep.objid = p.oid AND dep.deptype = 'e'
        )
      )
    ORDER BY tipo, nome
  `)
  const colunas = await cliente.query(`
    SELECT c.relname AS tabela, a.attname AS nome, a.attnum AS posicao,
           format_type(a.atttypid, a.atttypmod) AS tipo, a.attnotnull AS obrigatoria,
           CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS nullable,
           CASE
             WHEN tipo_coluna.typname IN ('time', 'timetz', 'timestamp', 'timestamptz')
               THEN CASE WHEN a.atttypmod = -1 THEN NULL ELSE a.atttypmod END
             ELSE NULL
           END AS datetime_precision,
           pg_get_expr(d.adbin, d.adrelid) AS padrao,
           a.attidentity AS identidade, a.attgenerated AS gerada,
           coll.collname AS collation
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    JOIN pg_type tipo_coluna ON tipo_coluna.oid = a.atttypid
    LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    LEFT JOIN pg_collation coll ON coll.oid = a.attcollation AND coll.collname <> 'default'
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname, a.attnum
  `)
  const restricoes = await cliente.query(`
    SELECT c.relname AS tabela, con.conname AS nome, con.contype AS tipo,
           pg_get_constraintdef(con.oid, false) AS definicao,
           ref.relname AS tabela_referenciada, con.convalidated AS validada,
           ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum ORDER BY k.ord)::text[] AS colunas_fk,
           ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum ORDER BY k.ord)::text[] AS colunas_referenciadas
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_class ref ON ref.oid = con.confrelid
    WHERE n.nspname = 'public'
    ORDER BY c.relname, con.conname
  `)
  const indices = await cliente.query(`
    SELECT tabela.relname AS tabela, indice.relname AS nome,
           pg_get_indexdef(indice.oid) AS definicao, i.indisunique AS unico,
           con.conname AS restricao_dona, con.contype AS tipo_restricao_dona
    FROM pg_index i
    JOIN pg_class indice ON indice.oid = i.indexrelid
    JOIN pg_class tabela ON tabela.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = tabela.relnamespace
    LEFT JOIN pg_constraint con ON con.conindid = indice.oid
    WHERE n.nspname = 'public'
    ORDER BY tabela.relname, indice.relname
  `)
  const politicas = await cliente.query(`
    SELECT c.relname AS tabela, p.polname AS nome, p.polpermissive AS permissiva,
           p.polcmd AS comando,
           ARRAY(SELECT rolname::text FROM pg_roles WHERE oid = ANY(p.polroles))::text[] AS papeis,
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
           )::text[] AS rotulos,
           format_type(t.typbasetype, t.typtypmod) AS tipo_base,
           t.typnotnull AS obrigatorio, t.typdefault AS padrao
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd')
    ORDER BY t.typname
  `)
  const extensoes = await cliente.query(
    `SELECT extname AS nome FROM pg_extension WHERE extname IN ('pgcrypto', 'btree_gist') ORDER BY extname`,
  )
  const papeis = await cliente.query(`SELECT rolname AS nome FROM pg_roles ORDER BY rolname`)
  const privilegios = await cliente.query(`
    SELECT c.relname AS tabela,
           CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(acl.grantee) END AS papel,
           acl.privilege_type AS privilegio, acl.is_grantable AS concedivel
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname, papel, acl.privilege_type
  `)

  for (const restricao of restricoes.rows) {
    restricao.colunas_fk = normalizarArrayPg(restricao.colunas_fk)
    restricao.colunas_referenciadas = normalizarArrayPg(restricao.colunas_referenciadas)
  }
  for (const politica of politicas.rows) politica.papeis = normalizarArrayPg(politica.papeis)
  for (const tipo of tipos.rows) tipo.rotulos = normalizarArrayPg(tipo.rotulos)

  const catalogo = {
    tabelas: new Map(),
    sequencias: new Map(sequencias.rows.map((s) => [s.nome, s])),
    tipos: new Map(tipos.rows.map((t) => [t.nome, t])),
    extensoes: extensoes.rows.map((e) => e.nome),
    papeis: new Set(papeis.rows.map((p) => p.nome)),
    objetosIgnorados: objetosIgnorados.rows.filter((o) => objetoExtensaoIgnorado(o.nome) || true),
  }
  for (const tabela of tabelas.rows) {
    catalogo.tabelas.set(tabela.nome, {
      ...tabela,
      colunas: [],
      restricoes: [],
      indices: [],
      indicesTodos: [],
      politicas: [],
      privilegios: [],
    })
  }
  for (const coluna of colunas.rows) catalogo.tabelas.get(coluna.tabela)?.colunas.push(coluna)
  for (const restricao of restricoes.rows) {
    catalogo.tabelas.get(restricao.tabela)?.restricoes.push(restricao)
  }
  for (const indice of indices.rows) {
    const tabela = catalogo.tabelas.get(indice.tabela)
    tabela?.indicesTodos.push(indice)
    if (!indice.restricao_dona) tabela?.indices.push(indice)
  }
  for (const politica of politicas.rows) {
    catalogo.tabelas.get(politica.tabela)?.politicas.push(politica)
  }
  for (const privilegio of privilegios.rows) {
    catalogo.tabelas.get(privilegio.tabela)?.privilegios.push(privilegio)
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
    objetosExtensaoIgnorados: {
      origem: catalogoOrigem.objetosIgnorados || [],
      destino: catalogoDestino.objetosIgnorados || [],
    },
    colunasFaltantes: {},
    diferencasColunas: {},
    restricoesFaltantes: {},
    indicesFaltantes: {},
    politicasFaltantes: {},
    privilegiosFaltantes: {},
    rlsFaltante: [],
    diferencasEstrutura: {},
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
      const campos = diferencasColuna(coluna, outra)
      if (campos.length) diferencas.push({ coluna: coluna.nome, campos })
    }
    if (diferencas.length) relatorio.diferencasColunas[nome] = diferencas

    const compararNomes = (origemItens, destinoItens) => {
      const existentes = new Set((destinoItens || []).map((item) => item.nome))
      return origemItens.filter((item) => !existentes.has(item.nome)).map((item) => item.nome)
    }
    const restricoes = tabelaOrigem.restricoes
      .filter((item) => !objetoEstruturaEquivalenteExistente(item, tabelaDestino?.restricoes, nome)
        && !objetoEstruturaEquivalenteExistente(item, tabelaDestino?.indicesTodos, nome))
      .map((item) => item.nome)
    const indices = tabelaOrigem.indices
      .filter((item) => !objetoEstruturaEquivalenteExistente(item, tabelaDestino?.indicesTodos, nome)
        && !objetoEstruturaEquivalenteExistente(item, tabelaDestino?.restricoes, nome))
      .map((item) => item.nome)
    const politicas = compararNomes(tabelaOrigem.politicas.filter((p) => normalizarArrayPg(p.papeis).every((papel) => papel === 'public' || catalogoDestino.papeis.has(papel))), tabelaDestino?.politicas)
    if (restricoes.length) relatorio.restricoesFaltantes[nome] = restricoes
    if (indices.length) relatorio.indicesFaltantes[nome] = indices
    if (politicas.length) relatorio.politicasFaltantes[nome] = politicas
    const chavePrivilegio = (p) => `${p.papel}:${p.privilegio}:${p.concedivel ? 'grant' : 'simples'}`
    const privilegiosDestino = new Set((tabelaDestino?.privilegios || []).map(chavePrivilegio))
    const privilegios = tabelaOrigem.privilegios
      .filter((p) => (p.papel === 'PUBLIC' || catalogoDestino.papeis.has(p.papel)) && !privilegiosDestino.has(chavePrivilegio(p)))
      .map(chavePrivilegio)
    if (privilegios.length) relatorio.privilegiosFaltantes[nome] = privilegios
    if ((tabelaOrigem.rls && !tabelaDestino?.rls) || (tabelaOrigem.rls_forcado && !tabelaDestino?.rls_forcado)) {
      relatorio.rlsFaltante.push(nome)
    }
    const diferencasEstrutura = []
    const compararDefinicoes = (rotulo, itensOrigem, itensDestino) => {
      const mapa = new Map((itensDestino || []).map((item) => [item.nome, item.definicao]))
      for (const item of itensOrigem) {
        if (mapa.has(item.nome) && normalizarDefinicao(item.definicao) !== normalizarDefinicao(mapa.get(item.nome))) {
          diferencasEstrutura.push(`${rotulo}:${item.nome}`)
        }
      }
    }
    compararDefinicoes('restricao', tabelaOrigem.restricoes, tabelaDestino?.restricoes)
    compararDefinicoes('indice', tabelaOrigem.indices, tabelaDestino?.indices)
    if (diferencasEstrutura.length) relatorio.diferencasEstrutura[nome] = diferencasEstrutura

    const nomesOrigem = tabelaOrigem.colunas.map((c) => c.nome)
    const comuns = tabelaDestino
      ? nomesOrigem.filter((coluna) => colunasDestino.has(coluna))
      : nomesOrigem
    const linhasOrigem = await lerLinhas(origem, nome, nomesOrigem)
    const linhasDestino = tabelaDestino ? await lerLinhas(destino, nome, comuns) : []
    const pk = chavePrimaria(tabelaOrigem)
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
      colunasOrigem: nomesOrigem,
      linhasFaltantes: faltantesDados,
      linhasOrigem,
      linhasDestino,
    }
    relatorio.totais.faltantes += faltantesDados.length
    relatorio.totais.divergentes += divergentes
    relatorio.totais.extrasDestino += extras
  }

  relatorio.tabelasExtrasDestino = [...catalogoDestino.tabelas.keys()]
    .filter((nome) => !catalogoOrigem.tabelas.has(nome))
  return relatorio
}


export function planejarOrfaos(relatorio, catalogoOrigem) {
  const orfaos = []
  const chavesOrfaos = new Set()
  const identidade = (tabela, linha, indice) => {
    const pk = relatorio.dados[tabela]?.chavePrimaria || []
    return `${tabela}\0${pk.length ? chaveRegistro(linha, pk) : `${indice}\0${chaveRegistro(linha, relatorio.dados[tabela].colunasOrigem)}`}`
  }
  const itens = []
  for (const [tabela, dados] of Object.entries(relatorio.dados)) {
    dados.linhasFaltantes.forEach((linha, indice) => itens.push({ tabela, linha, id: identidade(tabela, linha, indice), estado: 'pendente' }))
  }
  const tupla = (linha, colunas) => JSON.stringify(colunas.map((c) => canonico(linha[c])))
  const existentesDestino = new Map()
  const faltantesPai = new Map()
  const chaveMapaFk = (fk) => JSON.stringify([fk.tabela_referenciada, normalizarArrayPg(fk.colunas_referenciadas)])
  for (const item of itens) {
    for (const fk of catalogoOrigem.tabelas.get(item.tabela)?.restricoes.filter((r) => r.tipo === 'f') || []) {
      const chaveMapa = chaveMapaFk(fk)
      if (!existentesDestino.has(chaveMapa)) {
        existentesDestino.set(chaveMapa, new Set((relatorio.dados[fk.tabela_referenciada]?.linhasDestino || []).map((l) => tupla(l, normalizarArrayPg(fk.colunas_referenciadas)))))
        faltantesPai.set(chaveMapa, {
          tabelaRef: fk.tabela_referenciada,
          colunasRef: normalizarArrayPg(fk.colunas_referenciadas),
          mapa: new Map(),
        })
      }
    }
  }
  for (const item of itens) {
    for (const paiInfo of faltantesPai.values()) {
      if (item.tabela === paiInfo.tabelaRef) {
        paiInfo.mapa.set(tupla(item.linha, paiInfo.colunasRef), item)
      }
    }
  }
  let mudou = true
  while (mudou) {
    mudou = false
    for (const item of itens.filter((i) => i.estado === 'pendente')) {
      const fks = catalogoOrigem.tabelas.get(item.tabela)?.restricoes.filter((r) => r.tipo === 'f') || []
      let orfao = null
      let aguardando = false
      for (const fk of fks) {
        const colunas = normalizarArrayPg(fk.colunas_fk)
        if (!colunas.length || colunas.some((c) => item.linha[c] === null || item.linha[c] === undefined)) continue
        const valor = tupla(item.linha, colunas)
        const chaveMapa = chaveMapaFk(fk)
        if (existentesDestino.get(chaveMapa)?.has(valor)) continue
        const pai = faltantesPai.get(chaveMapa)?.mapa.get(valor)
        if (!pai || pai.estado === 'orfao') { orfao = fk; break }
        if (pai.estado === 'pendente') aguardando = true
      }
      if (orfao) {
        item.estado = 'orfao'; item.fk = orfao; mudou = true
      } else if (!aguardando) {
        item.estado = 'inserivel'; mudou = true
      }
    }
  }
  for (const item of itens.filter((i) => i.estado !== 'inserivel')) {
    const fk = item.fk || (catalogoOrigem.tabelas.get(item.tabela)?.restricoes.find((r) => r.tipo === 'f'))
    chavesOrfaos.add(item.id)
    const existente = orfaos.find((o) => o.tabela === item.tabela && o.restricao === (fk?.nome || null))
    if (existente) existente.quantidade += 1
    else orfaos.push({ tabela: item.tabela, restricao: fk?.nome || null, colunas: normalizarArrayPg(fk?.colunas_fk), tabelaReferenciada: fk?.tabela_referenciada || null, quantidade: 1 })
  }
  const inseriveis = {}
  for (const [tabela, dados] of Object.entries(relatorio.dados)) {
    inseriveis[tabela] = dados.linhasFaltantes.filter((linha, indice) => !chavesOrfaos.has(identidade(tabela, linha, indice)))
  }
  return { orfaos, totalOrfaos: chavesOrfaos.size, inseriveis, chavesOrfaos }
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
  else if (coluna.padrao) sql += ` DEFAULT (${normalizarDefinicao(coluna.padrao)})`
  if (coluna.obrigatoria) sql += ' NOT NULL'
  return sql
}

async function tentar(destino, falhas, descricao, sql, parametros = [], opcoes = {}) {
  await destino.query('SAVEPOINT sincronizacao_item')
  try {
    const resultado = await destino.query(sql, parametros)
    await destino.query('RELEASE SAVEPOINT sincronizacao_item')
    return resultado
  } catch (erro) {
    await destino.query('ROLLBACK TO SAVEPOINT sincronizacao_item')
    await destino.query('RELEASE SAVEPOINT sincronizacao_item')
    if (['42P07', '42710'].includes(erro.code) && opcoes.verificarEquivalente) {
      const equivalente = await opcoes.verificarEquivalente().catch(() => false)
      if (equivalente) {
        opcoes.aoJaExistirEquivalente?.(erro)
        return { rows: [], rowCount: 0, jaExistiaEquivalente: true }
      }
    }
    falhas.push({ item: descricao, codigo: erro.code ?? null })
    return null
  }
}

async function estruturaEquivalenteNoDestino(destino, tabela, itemOrigem) {
  const catalogo = await lerCatalogo(destino)
  const tabelaDestino = catalogo.tabelas.get(tabela)
  return objetoEstruturaEquivalenteExistente(itemOrigem, tabelaDestino?.restricoes, tabela)
    || objetoEstruturaEquivalenteExistente(itemOrigem, tabelaDestino?.indicesTodos, tabela)
}

async function inserirLinhas(destino, tabela, colunas, linhas, identidadeSempre) {
  if (!linhas.length || !colunas.length) return { inseridas: 0, orfaos: 0, falhas: [] }
  let inseridas = 0
  let pendentes = linhas.map((linha) => ({ linha, codigo: null, restricao: null }))

  async function tentarLote(loteItens) {
    const lote = loteItens.map((item) => item.linha)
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
      return { inseridas: resultado.rowCount, falhas: [] }
    } catch (erro) {
      await destino.query('ROLLBACK TO SAVEPOINT sincronizacao_lote')
      await destino.query('RELEASE SAVEPOINT sincronizacao_lote')
      if (loteItens.length === 1) {
        return { inseridas: 0, falhas: [{ ...loteItens[0], codigo: erro.code ?? null, restricao: erro.constraint ?? null }] }
      }
      const meio = Math.ceil(loteItens.length / 2)
      const esquerda = await tentarLote(loteItens.slice(0, meio))
      const direita = await tentarLote(loteItens.slice(meio))
      return {
        inseridas: esquerda.inseridas + direita.inseridas,
        falhas: [...esquerda.falhas, ...direita.falhas],
      }
    }
  }

  for (let passagem = 0; passagem <= pendentes.length && pendentes.length; passagem += 1) {
    const restantes = []
    let progresso = 0
    for (let inicio = 0; inicio < pendentes.length; inicio += 100) {
      const resultado = await tentarLote(pendentes.slice(inicio, inicio + 100))
      inseridas += resultado.inseridas
      progresso += resultado.inseridas
      restantes.push(...resultado.falhas)
    }
    pendentes = restantes
    if (pendentes.length && progresso === 0) break
  }
  const naoInseriveis = pendentes.filter((item) => ['23503', '23P01'].includes(item.codigo))
  const falhasReais = pendentes.filter((item) => !['23503', '23P01'].includes(item.codigo))
  if (falhasReais.length) {
    const erro = new Error(`Não foi possível inserir ${falhasReais.length} registro(s) em ${tabela}; rollback aplicado.`)
    erro.code = falhasReais[0].codigo
    throw erro
  }
  return { inseridas, orfaos: naoInseriveis.length, falhas: naoInseriveis }
}

async function executar(origem, destino, catalogoOrigem, catalogoDestino, relatorio) {
  const resultado = {
    tabelasCriadas: [],
    colunasCriadas: {},
    linhasInseridas: {},
    falhasEstrutura: [],
    bloqueios: [],
    orfaos: [],
    totalOrfaos: 0,
    papeisAusentesIgnorados: [],
    colunasNotNullAlinhadas: {},
    execucoesEstrutura: [],
    divergenciasPreservadas: [],
  }

  {
    await destino.query(`SELECT pg_advisory_xact_lock(hashtext('agendajhoninha-sincronizar-neon'))`)
    const plano = planejarOrfaos(relatorio, catalogoOrigem)
    resultado.orfaos = plano.orfaos
    resultado.totalOrfaos = plano.totalOrfaos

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
        ? `CREATE TYPE ${qualificado(nome)} AS ENUM (${normalizarArrayPg(tipo.rotulos).map((r) => `'${String(r).replaceAll("'", "''")}'`).join(', ')})`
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
          .filter((r) => !['f', 'n', 't'].includes(r.tipo))
          .map((r) => `CONSTRAINT ${citar(r.nome)} ${normalizarDefinicao(r.definicao)}`)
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

    // Insere em passagens e recalcula órfãos a partir do estado real do destino.
    // Assim, filho de pai que falhou/foi pulado vira órfão em cascata antes da
    // validação, em vez de sobrar como faltante inserível.
    let relatorioAtual = relatorio
    let planoAtual = plano
    const falhasInsercao = []
    for (let passagem = 0; passagem < 20; passagem += 1) {
      let progresso = 0
      falhasInsercao.length = 0
      for (const nome of ordemTabelas(catalogoOrigem)) {
        const tabelaOrigem = catalogoOrigem.tabelas.get(nome)
        const tabelaDestino = catalogoDestino.tabelas.get(nome)
        const dados = relatorioAtual.dados[nome]
        const colunasInsercao = dados.colunasOrigem.filter((coluna) => {
          const definicao = tabelaOrigem.colunas.find((c) => c.nome === coluna)
          return definicao?.gerada !== 's'
        })
        const bloqueantes = (tabelaDestino?.colunas || []).filter((coluna) =>
          !dados.colunasOrigem.includes(coluna.nome)
          && coluna.obrigatoria
          && !coluna.padrao
          && !coluna.identidade
          && coluna.gerada !== 's')
        if (bloqueantes.length && planoAtual.inseriveis[nome].length) {
          if (!resultado.bloqueios.some((b) => b.tabela === nome)) {
            resultado.bloqueios.push({
              tabela: nome,
              motivo: `colunas obrigatórias só no Neon: ${bloqueantes.map((c) => c.nome).join(', ')}`,
              quantidade: planoAtual.inseriveis[nome].length,
              contabilizadoComoNaoInserivel: true,
            })
          }
          resultado.linhasInseridas[nome] = resultado.linhasInseridas[nome] || 0
          falhasInsercao.push(...planoAtual.inseriveis[nome].map((linha) => ({
            tabela: nome, linha, codigo: 'BLOQUEIO_COLUNA_DESTINO', restricao: null,
          })))
          continue
        }
        const insercao = await inserirLinhas(
          destino,
          nome,
          colunasInsercao,
          planoAtual.inseriveis[nome],
          tabelaOrigem.colunas.some((c) => c.identidade === 'a' && colunasInsercao.includes(c.nome)),
        )
        resultado.linhasInseridas[nome] = (resultado.linhasInseridas[nome] || 0) + insercao.inseridas
        progresso += insercao.inseridas
        falhasInsercao.push(...insercao.falhas.map((falha) => ({ tabela: nome, ...falha })))
      }
      relatorioAtual = await comparar(origem, destino, catalogoOrigem, await lerCatalogo(destino))
      planoAtual = planejarOrfaos(relatorioAtual, catalogoOrigem)
      const inseriveisRestantes = Object.values(planoAtual.inseriveis).reduce((n, linhas) => n + linhas.length, 0)
      if (!inseriveisRestantes || progresso === 0) break
    }
    // Restantes tentados e rejeitados por FK/exclusão/bloqueio são não inseríveis,
    // mesmo quando o plano inicial os considerava inseríveis por dependerem de um
    // pai que também não entrou. Conta cada registro uma única vez.
    const identidadeAtual = (tabela, linha, indice) => {
      const pk = relatorioAtual.dados[tabela]?.chavePrimaria || []
      return `${tabela}\0${pk.length ? chaveRegistro(linha, pk) : `${indice}\0${chaveRegistro(linha, relatorioAtual.dados[tabela].colunasOrigem)}`}`
    }
    const chavesNaoInseriveis = new Set(planoAtual.chavesOrfaos)
    const orfaosFinais = [...planoAtual.orfaos]
    for (const falha of falhasInsercao) {
      const faltantes = relatorioAtual.dados[falha.tabela]?.linhasFaltantes || []
      const indice = faltantes.findIndex((linha) => chaveRegistro(linha, relatorioAtual.dados[falha.tabela].colunasOrigem)
        === chaveRegistro(falha.linha, relatorioAtual.dados[falha.tabela].colunasOrigem))
      if (indice < 0) continue
      const chave = identidadeAtual(falha.tabela, faltantes[indice], indice)
      if (chavesNaoInseriveis.has(chave)) continue
      chavesNaoInseriveis.add(chave)
      const existente = orfaosFinais.find((o) => o.tabela === falha.tabela
        && o.restricao === (falha.restricao || null) && o.codigo === falha.codigo)
      if (existente) existente.quantidade += 1
      else orfaosFinais.push({
        tabela: falha.tabela, restricao: falha.restricao || null, colunas: [],
        tabelaReferenciada: null, quantidade: 1, codigo: falha.codigo,
      })
    }
    resultado.orfaos = orfaosFinais
    resultado.totalOrfaos = chavesNaoInseriveis.size
    resultado.faltantesInseriveisRestantes = Math.max(0, relatorioAtual.totais.faltantes - resultado.totalOrfaos)

    // Alinha NOT NULL somente quando é seguro: origem exige, destino permite
    // e não existe nenhum nulo no destino após inserir os faltantes. Se houver
    // nulos (ou falta de permissão), preserva e reporta sem falhar a sincronização.
    for (const [nome, tabelaOrigem] of catalogoOrigem.tabelas) {
      const tabelaDestino = catalogoDestino.tabelas.get(nome)
      if (!tabelaDestino) continue
      const destinoPorNome = new Map(tabelaDestino.colunas.map((c) => [c.nome, c]))
      for (const coluna of tabelaOrigem.colunas) {
        const colunaDestino = destinoPorNome.get(coluna.nome)
        if (!ehObrigatoria(coluna) || !colunaDestino || ehObrigatoria(colunaDestino)) continue
        const contagem = await destino.query(
          `SELECT COUNT(*)::bigint AS nulos FROM ${qualificado(nome)} WHERE ${citar(coluna.nome)} IS NULL`,
        )
        const nulos = Number(contagem.rows[0]?.nulos || 0)
        if (nulos > 0) {
          const preservada = {
            tabela: nome, coluna: coluna.nome, tipo: 'not_null', nulosDestino: nulos,
            nullableOrigem: 'NO', nullableDestino: 'YES', aplicado: false,
            motivo: 'há valores nulos no destino',
          }
          resultado.divergenciasPreservadas.push(preservada)
          resultado.execucoesEstrutura.push({ acao: 'SET_NOT_NULL', ...preservada })
          continue
        }
        await destino.query('SAVEPOINT sincronizacao_not_null')
        try {
          await destino.query(
            `ALTER TABLE ${qualificado(nome)} ALTER COLUMN ${citar(coluna.nome)} SET NOT NULL`,
          )
          await destino.query('RELEASE SAVEPOINT sincronizacao_not_null')
          resultado.colunasNotNullAlinhadas[nome] = [
            ...(resultado.colunasNotNullAlinhadas[nome] || []), coluna.nome,
          ]
          resultado.execucoesEstrutura.push({
            acao: 'SET_NOT_NULL', tabela: nome, coluna: coluna.nome,
            nullableOrigem: 'NO', nullableDestinoAntes: 'YES',
            nullableDestinoDepois: 'NO', nulosDestino: 0, aplicado: true,
          })
        } catch (erro) {
          await destino.query('ROLLBACK TO SAVEPOINT sincronizacao_not_null')
          await destino.query('RELEASE SAVEPOINT sincronizacao_not_null')
          const preservada = {
            tabela: nome, coluna: coluna.nome, tipo: 'not_null',
            nullableOrigem: 'NO', nullableDestino: 'YES', aplicado: false,
            motivo: 'não foi possível aplicar SET NOT NULL',
            nulosDestino: 0, codigo: erro.code ?? null,
          }
          resultado.divergenciasPreservadas.push(preservada)
          resultado.execucoesEstrutura.push({ acao: 'SET_NOT_NULL', ...preservada })
        }
      }
    }

    for (const [nome, tabelaOrigem] of catalogoOrigem.tabelas) {
      const tabelaDestino = catalogoDestino.tabelas.get(nome)
      for (const restricao of tabelaOrigem.restricoes) {
        if (objetoEstruturaEquivalenteExistente(restricao, tabelaDestino?.restricoes, nome)
          || objetoEstruturaEquivalenteExistente(restricao, tabelaDestino?.indicesTodos, nome)) {
          resultado.execucoesEstrutura.push({
            acao: 'RESTRICAO_JA_EXISTENTE_EQUIVALENTE', tabela: nome, nome: restricao.nome,
          })
          continue
        }
        if (['n', 't'].includes(restricao.tipo)) continue
        if (!tabelaDestino && restricao.tipo !== 'f') continue
        await tentar(
          destino,
          resultado.falhasEstrutura,
          `restrição ${nome}.${restricao.nome}`,
          `ALTER TABLE ${qualificado(nome)} ADD CONSTRAINT ${citar(restricao.nome)} ${normalizarDefinicao(restricao.definicao)}`,
          [],
          {
            verificarEquivalente: () => estruturaEquivalenteNoDestino(destino, nome, restricao),
            aoJaExistirEquivalente: (erro) => resultado.execucoesEstrutura.push({
              acao: 'RESTRICAO_JA_EXISTENTE_EQUIVALENTE', tabela: nome,
              nome: restricao.nome, codigo: erro.code,
            }),
          },
        )
      }
      for (const indice of tabelaOrigem.indices.filter((i) =>
        !objetoEstruturaEquivalenteExistente(i, tabelaDestino?.indicesTodos, nome)
        && !objetoEstruturaEquivalenteExistente(i, tabelaDestino?.restricoes, nome))) {
        const sql = indice.definicao.replace(
          /^CREATE (UNIQUE )?INDEX /i,
          (_trecho, unico) => `CREATE ${unico || ''}INDEX IF NOT EXISTS `,
        )
        await tentar(destino, resultado.falhasEstrutura, `índice ${nome}.${indice.nome}`, sql, [], {
          verificarEquivalente: () => estruturaEquivalenteNoDestino(destino, nome, indice),
          aoJaExistirEquivalente: (erro) => resultado.execucoesEstrutura.push({
            acao: 'INDICE_JA_EXISTENTE_EQUIVALENTE', tabela: nome,
            nome: indice.nome, codigo: erro.code,
          }),
        })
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
        const papeisNormalizados = normalizarArrayPg(politica.papeis)
        const papeis = papeisNormalizados.length ? papeisNormalizados : ['public']
        if (papeis.some((papel) => papel !== 'public' && !catalogoDestino.papeis.has(papel))) {
          resultado.papeisAusentesIgnorados.push(`política ${nome}.${politica.nome}`)
          continue
        }
        const comando = { r: 'SELECT', a: 'INSERT', w: 'UPDATE', d: 'DELETE', '*': 'ALL' }[politica.comando] || 'ALL'
        let sql = `CREATE POLICY ${citar(politica.nome)} ON ${qualificado(nome)} AS ${politica.permissiva ? 'PERMISSIVE' : 'RESTRICTIVE'} FOR ${comando} TO ${papeis.map(citar).join(', ')}`
        if (politica.usando) sql += ` USING (${politica.usando})`
        if (politica.verificando) sql += ` WITH CHECK (${politica.verificando})`
        await tentar(destino, resultado.falhasEstrutura, `política ${nome}.${politica.nome}`, sql)
      }
    }

    for (const [nome, tabelaOrigem] of catalogoOrigem.tabelas) {
      const tabelaDestino = catalogoDestino.tabelas.get(nome)
      const chave = (p) => `${p.papel}:${p.privilegio}:${p.concedivel ? 'grant' : 'simples'}`
      const existentes = new Set((tabelaDestino?.privilegios || []).map(chave))
      for (const privilegio of tabelaOrigem.privilegios) {
        if (existentes.has(chave(privilegio))) continue
        if (privilegio.papel !== 'PUBLIC' && !catalogoDestino.papeis.has(privilegio.papel)) {
          resultado.papeisAusentesIgnorados.push(`privilégio ${nome}.${privilegio.papel}`)
          continue
        }
        const papel = privilegio.papel === 'PUBLIC' ? 'PUBLIC' : citar(privilegio.papel)
        await tentar(
          destino,
          resultado.falhasEstrutura,
          `privilégio ${nome}.${privilegio.papel}.${privilegio.privilegio}`,
          `GRANT ${privilegio.privilegio} ON TABLE ${qualificado(nome)} TO ${papel}${privilegio.concedivel ? ' WITH GRANT OPTION' : ''}`,
        )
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
      let ultimoDestino = null
      try {
        const estadoDestino = await destino.query(`SELECT last_value, is_called FROM ${qualificado(nome)}`)
        ultimoDestino = estadoDestino.rows[0]
      } catch { ultimoDestino = null }
      const candidatos = [maiorDestino, ultimoOrigem?.is_called ? ultimoOrigem.last_value : null, ultimoDestino?.is_called ? ultimoDestino.last_value : null]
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

    return resultado
  }
}

function relatorioPublico(relatorio) {
  const { dados, ...restante } = relatorio
  return {
    ...restante,
    dados: Object.fromEntries(
      Object.entries(dados).map(([tabela, item]) => {
        const { linhasFaltantes, linhasOrigem, linhasDestino, colunasComuns, colunasOrigem, ...publico } = item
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
    console.log(`Órfãos pulados: ${JSON.stringify(execucao.orfaos)}`)
    console.log(`NOT NULL alinhadas: ${JSON.stringify(execucao.colunasNotNullAlinhadas || {})}`)
    console.log(`Execuções de estrutura: ${JSON.stringify(execucao.execucoesEstrutura || [])}`)
    console.log(`Divergências preservadas: ${JSON.stringify(execucao.divergenciasPreservadas || [])}`)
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
  console.log(`EXECUTOR_TEMPORARIO=${MARCADOR}`)
  if (process.env.SYNC_MODE !== 'incremental') {
    throw new Error('SYNC_MODE deve ser exatamente incremental; execução interrompida sem escrita.')
  }
  if (!process.env.DATABASE_URL || !process.env.NEON_DATABASE_URL) {
    throw new Error('DATABASE_URL e NEON_DATABASE_URL são obrigatórias.')
  }
  const { default: pg } = await import('pg')
  const { Client } = pg
  const origem = new Client(configuracaoConexao(process.env.DATABASE_URL))
  const destino = new Client(configuracaoConexao(process.env.NEON_DATABASE_URL))
  let transacaoDestino = false
  await origem.connect()
  await destino.connect()
  try {
    await origem.query('BEGIN TRANSACTION READ ONLY')
    await destino.query('BEGIN')
    transacaoDestino = true
    const catalogoOrigem = await lerCatalogo(origem)
    const catalogoDestino = await lerCatalogo(destino)
    const relatorio = await comparar(origem, destino, catalogoOrigem, catalogoDestino)
    const execucao = await executar(origem, destino, catalogoOrigem, catalogoDestino, relatorio)
    const validacao = await comparar(
      origem,
      destino,
      catalogoOrigem,
      await lerCatalogo(destino),
    )
    const erros = validarSincronizacao(relatorio, execucao, validacao)
    imprimirResumo('SINCRONIZAÇÃO SUPABASE -> NEON', relatorio, execucao, validacao)
    if (erros.length) {
      throw new Error(`Validação falhou; rollback aplicado. ${erros.join('; ')}`)
    }
    await destino.query('COMMIT')
    transacaoDestino = false
    await origem.query('COMMIT')
  } catch (erro) {
    if (transacaoDestino) await destino.query('ROLLBACK').catch(() => {})
    await origem.query('ROLLBACK').catch(() => {})
    throw erro
  } finally {
    await origem.end().catch(() => {})
    await destino.end().catch(() => {})
  }
}

const executadoDiretamente = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (executadoDiretamente) {
  principal().catch((erro) => {
    console.error(`ERRO: ${erro.message}`)
    console.error(JSON.stringify({ codigo: erro.code ?? null }))
    process.exit(1)
  })
}
