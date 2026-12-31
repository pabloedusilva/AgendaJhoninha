/**
 * Conclusão automática de agendamentos vencidos.
 *
 * Se o atendimento terminou (agendamentos.fim já passou) e o painel
 * não marcou falta, cancelamento nem conclusão, o status continua
 * 'confirmado'. Este processador conclui somente esses registros.
 *
 * Segurança da transição:
 * - a seleção e a atualização acontecem numa única instrução SQL;
 * - FOR UPDATE SKIP LOCKED evita duas execuções disputarem a mesma
 *   linha e nunca espera por uma ação manual em andamento;
 * - o UPDATE confere de novo status='confirmado' e fim vencido, logo
 *   uma marcação manual simultânea nunca é sobrescrita;
 * - repetir a chamada é idempotente: concluído não volta à seleção;
 * - lembretes ainda pendentes/processando são cancelados na mesma
 *   instrução, sem push atrasado para atendimento já encerrado.
 *
 * Horários: inicio/fim são timestamptz gravados a partir do horário
 * local America/Sao_Paulo. Comparar o instante UTC com fim é exato,
 * sem depender do fuso do servidor ou do cron externo.
 */
import { consultar } from '../../database/conexao.js'
import { invalidarCacheDisponibilidade } from '../catalogo/catalogo.servico.js'

const LIMITE_PADRAO_LOTE = 100
const LIMITE_MAXIMO_LOTE = 500
const MAX_LOTES_POR_EXECUCAO = 10

const executorPadrao = (sql, parametros) => consultar(sql, parametros)

function limiteSeguro(limite) {
  return Math.min(
    Math.max(Number.isInteger(limite) ? limite : LIMITE_PADRAO_LOTE, 1),
    LIMITE_MAXIMO_LOTE,
  )
}

async function concluirLote(executor, agora, limite) {
  const { rows } = await executor(
    `WITH vencidos AS (
       SELECT id
       FROM agendamentos
       WHERE status = 'confirmado'
         AND fim <= $1::timestamptz
       ORDER BY fim ASC, id ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED
     ), concluidos AS (
       UPDATE agendamentos a
       SET status = 'concluido',
           concluido_automaticamente_em = $1::timestamptz,
           atualizado_em = now()
       FROM vencidos v
       WHERE a.id = v.id
         AND a.status = 'confirmado'
         AND a.fim <= $1::timestamptz
       RETURNING a.id
     ), lembretes_cancelados AS (
       UPDATE lembretes_push_agendamento l
       SET status = 'cancelada',
           motivo = 'agendamento_concluido_automaticamente',
           processando_desde = NULL,
           proxima_tentativa_em = NULL,
           atualizado_em = now()
       FROM concluidos c
       WHERE l.agendamento_id = c.id
         AND l.status IN ('pendente', 'processando')
       RETURNING l.id
     )
     SELECT
       (SELECT count(*)::int FROM concluidos) AS concluidos,
       (SELECT count(*)::int FROM lembretes_cancelados) AS lembretes_cancelados`,
    [agora.toISOString(), limite],
  )
  return {
    concluidos: rows[0]?.concluidos ?? 0,
    lembretesCancelados: rows[0]?.lembretes_cancelados ?? 0,
  }
}

/**
 * Processa os vencidos em lotes curtos. O teto por execução impede
 * uma chamada de segurar o banco se houver um acúmulo antigo muito
 * grande; o próximo minuto continua de onde parou.
 */
export async function concluirAgendamentosVencidos({
  agora = new Date(),
  limite = LIMITE_PADRAO_LOTE,
  executor = executorPadrao,
  invalidarCache = invalidarCacheDisponibilidade,
} = {}) {
  const lote = limiteSeguro(limite)
  const resumo = {
    concluidos: 0,
    lembretesCancelados: 0,
    lotes: 0,
    temMais: false,
  }

  for (let indice = 0; indice < MAX_LOTES_POR_EXECUCAO; indice += 1) {
    const resultado = await concluirLote(executor, agora, lote)
    resumo.lotes += 1
    resumo.concluidos += resultado.concluidos
    resumo.lembretesCancelados += resultado.lembretesCancelados

    if (resultado.concluidos < lote) break
    if (indice === MAX_LOTES_POR_EXECUCAO - 1) resumo.temMais = true
  }

  // Estatísticas e disponibilidade não podem continuar mostrando o
  // atendimento como apenas confirmado depois da transição.
  if (resumo.concluidos > 0) invalidarCache()
  return resumo
}

let relogioConclusaoAutomatica = null
let processandoRelogio = false

/**
 * Relógio interno de apoio, a cada minuto enquanto a API estiver
 * acordada. No Render gratuito a garantia principal é o cron
 * externo chamando o endpoint protegido; a transição atômica torna
 * os dois caminhos seguros ao mesmo tempo.
 */
export function iniciarConclusaoAutomaticaAgendamentos() {
  if (relogioConclusaoAutomatica) {
    return () => pararConclusaoAutomaticaAgendamentos()
  }
  const executar = async () => {
    if (processandoRelogio) return
    processandoRelogio = true
    try {
      await concluirAgendamentosVencidos()
    } catch {
      // Sem detalhe interno nem dado pessoal no log. A próxima
      // execução tenta de novo; nenhum status é alterado pela metade
      // porque cada lote é uma única instrução SQL.
      console.error('Falha ao concluir agendamentos vencidos automaticamente.')
    } finally {
      processandoRelogio = false
    }
  }
  const primeiro = setTimeout(executar, 7_000)
  primeiro.unref?.()
  relogioConclusaoAutomatica = setInterval(executar, 60_000)
  relogioConclusaoAutomatica.unref?.()
  return () => pararConclusaoAutomaticaAgendamentos()
}

export function pararConclusaoAutomaticaAgendamentos() {
  if (relogioConclusaoAutomatica) clearInterval(relogioConclusaoAutomatica)
  relogioConclusaoAutomatica = null
}
