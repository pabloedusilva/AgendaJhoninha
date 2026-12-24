/**
 * Avisos exibidos aos clientes ao abrir o app.
 *
 * O barbeiro cadastra no painel; o app do cliente só enxerga os
 * avisos ativos e vigentes na data local de hoje. A leitura pública
 * fica em cache curto com coalescência (abertura em massa vira uma
 * consulta) e toda escrita do painel invalida na hora, então aviso
 * novo, editado ou desativado aparece na próxima abertura.
 */
import { consultar } from '../../database/conexao.js'
import { cacheAplicacao } from '../../utilitarios/cache.js'
import { dataLocalDe } from '../../utilitarios/datas.js'
import { naoEncontrado } from '../../utilitarios/erros.js'

const CACHE_AVISOS_MS = 30_000

const COLUNAS = `
  id, titulo, descricao, modo_exibicao,
  data_inicio::text AS data_inicio,
  data_fim::text AS data_fim,
  ARRAY(SELECT to_char(dia, 'YYYY-MM-DD')
          FROM unnest(datas_especificas) AS dia ORDER BY dia) AS datas_especificas,
  ativo, criado_em, atualizado_em`

export function formatarAviso(linha) {
  return {
    id: linha.id,
    titulo: linha.titulo,
    descricao: linha.descricao,
    modoExibicao: linha.modo_exibicao,
    dataInicio: linha.data_inicio ?? null,
    dataFim: linha.data_fim ?? null,
    datasEspecificas: linha.datas_especificas ?? [],
    ativo: linha.ativo,
    criadoEm: linha.criado_em,
    atualizadoEm: linha.atualizado_em,
  }
}

function invalidarCacheAvisos() {
  cacheAplicacao.invalidar('avisos:')
}

/** Avisos que o cliente deve ver hoje, do mais recente ao mais antigo. */
export async function listarAvisosVigentes(executor = consultar) {
  const hoje = dataLocalDe(new Date())
  return cacheAplicacao.obter(`avisos:vigentes:${hoje}`, CACHE_AVISOS_MS, async () => {
    const { rows } = await executor(
      `SELECT ${COLUNAS}
         FROM avisos_clientes
        WHERE ativo = TRUE
          AND (
            (modo_exibicao = 'periodo' AND $1::date BETWEEN data_inicio AND data_fim)
            OR (modo_exibicao = 'dias_especificos' AND $1::date = ANY(datas_especificas))
          )
        ORDER BY atualizado_em DESC, criado_em DESC
        LIMIT 10`,
      [hoje],
    )
    return rows.map(formatarAviso)
  })
}

/** Lista completa para o painel, incluindo futuros, vencidos e inativos. */
export async function listarAvisosAdmin(executor = consultar) {
  const { rows } = await executor(
    `SELECT ${COLUNAS} FROM avisos_clientes
      ORDER BY ativo DESC, atualizado_em DESC, criado_em DESC
      LIMIT 100`,
  )
  return rows.map(formatarAviso)
}

function valoresDoAviso(dados) {
  const periodo = dados.modoExibicao === 'periodo'
  return [
    dados.titulo,
    dados.descricao,
    dados.modoExibicao,
    periodo ? dados.dataInicio : null,
    periodo ? dados.dataFim : null,
    periodo ? [] : [...new Set(dados.datasEspecificas)].sort(),
    dados.ativo ?? true,
  ]
}

export async function criarAviso(dados, executor = consultar) {
  const { rows } = await executor(
    `INSERT INTO avisos_clientes
       (titulo, descricao, modo_exibicao, data_inicio, data_fim, datas_especificas, ativo)
     VALUES ($1, $2, $3, $4, $5, $6::date[], $7)
     RETURNING ${COLUNAS}`,
    valoresDoAviso(dados),
  )
  invalidarCacheAvisos()
  return formatarAviso(rows[0])
}

export async function atualizarAviso(id, dados, executor = consultar) {
  const { rows } = await executor(
    `UPDATE avisos_clientes SET
       titulo = $2,
       descricao = $3,
       modo_exibicao = $4,
       data_inicio = $5,
       data_fim = $6,
       datas_especificas = $7::date[],
       ativo = $8,
       atualizado_em = now()
     WHERE id = $1
     RETURNING ${COLUNAS}`,
    [id, ...valoresDoAviso(dados)],
  )
  if (!rows[0]) throw naoEncontrado('Aviso')
  invalidarCacheAvisos()
  return formatarAviso(rows[0])
}

export async function removerAviso(id, executor = consultar) {
  const { rows } = await executor(
    'DELETE FROM avisos_clientes WHERE id = $1 RETURNING id',
    [id],
  )
  if (!rows[0]) throw naoEncontrado('Aviso')
  invalidarCacheAvisos()
  return { removido: true }
}
