/**
 * Limpeza automática de notificações antigas.
 *
 * Estrutura real encontrada no projeto:
 * - `notificacoes` guarda os avisos internos do painel. Ela tinha
 *   `lida`, `criado_em` e `ocultada_em`, mas nenhuma data de leitura
 *   nem de expiração; a migration 013 adiciona `lida_em`.
 * - Remover do modal apenas marca `ocultada_em` e `lida`. Portanto,
 *   neste sistema, a notificação "expirada" é a que já saiu do painel:
 *   ela é apagada 7 dias depois de ocultada.
 * - Notificação lida e ainda visível é apagada 30 dias depois da
 *   leitura (`lida_em`), nunca apenas por ter sido criada há muito
 *   tempo e lida agora.
 * - Notificação não lida nunca entra na limpeza, mesmo se um registro
 *   antigo estiver ocultado sem a marca de leitura.
 * - `lembretes_push_agendamento` é a fila persistente dos lembretes.
 *   Somente linhas terminais (enviada/ignorada/cancelada/falhou) de
 *   agendamentos encerrados há mais de 7 dias são apagadas. Pendentes
 *   e processando nunca são tocadas.
 * - `avisos_clientes` não é apagada: é conteúdo configurado pelo
 *   administrador, pode ser reativado/editado e não é uma fila.
 * - `inscricoes_push` também não é apagada aqui: inscrição expirada
 *   já é removida quando o serviço de push responde 404/410, e uma
 *   inscrição inativa pode ser reativada pelo mesmo aparelho.
 *
 * Execução:
 * - cron externo diário de madrugada chama o endpoint interno
 *   protegido; é ele que acorda a API gratuita do Render;
 * - um relógio interno agenda o mesmo horário enquanto a API estiver
 *   acordada, apenas como apoio;
 * - uma trava com prazo gravada atomicamente em `configuracoes`
 *   impede duas instâncias/execuções ao mesmo tempo. Ela foi
 *   escolhida em vez de advisory lock de sessão porque a API usa o
 *   pooler do Supabase em modo transaction, onde uma trava de
 *   sessão não é confiável entre consultas. Quem não obtém a trava
 *   termina sem apagar nada; se o processo cair, o prazo expira;
 * - exclusões em lotes de até 500, com teto de lotes por execução e
 *   pequena pausa entre lotes. O restante fica para o dia seguinte;
 * - cada lote é uma instrução SQL parametrizada, com a política
 *   conferida novamente no DELETE e `SKIP LOCKED`, sem esperar por
 *   uma ação simultânea do painel;
 * - falha em um lote interrompe esta execução, mas não altera os
 *   lotes já confirmados nem interfere em agendamento/autenticação.
 *   A próxima execução continua de onde parou (idempotente).
 *
 * O espaço físico liberado é reaproveitado pelo autovacuum do
 * PostgreSQL. A aplicação não roda VACUUM nem VACUUM FULL, que
 * poderiam pesar ou bloquear a tabela em produção.
 */
import { randomUUID } from 'node:crypto'
import { pool } from '../../database/conexao.js'
import { ambiente } from '../../config/ambiente.js'

const LIMITE_PADRAO_LOTE = 500
const LIMITE_MAXIMO_LOTE = 500
const MAX_LOTES_POR_TABELA = 20
const PAUSA_ENTRE_LOTES_MS = 50
const CHAVE_TRAVA = 'interno:limpeza-notificacoes-antigas'
const PRAZO_TRAVA_MINUTOS = 30

// Horário de baixo movimento no fuso da barbearia. O minuto quebrado
// evita coincidir com outros jobs marcados na hora cheia.
export const HORARIO_LIMPEZA_NOTIFICACOES = Object.freeze({ hora: 3, minuto: 17 })

function limiteSeguro(limite) {
  return Math.min(
    Math.max(Number.isInteger(limite) ? limite : LIMITE_PADRAO_LOTE, 1),
    LIMITE_MAXIMO_LOTE,
  )
}

function maxLotesSeguro(maxLotes) {
  return Math.min(
    Math.max(Number.isInteger(maxLotes) ? maxLotes : MAX_LOTES_POR_TABELA, 1),
    MAX_LOTES_POR_TABELA,
  )
}

const aguardar = (ms) => new Promise((resolver) => setTimeout(resolver, ms))

async function excluirLoteNotificacoes(cliente, agora, limite) {
  const { rows } = await cliente.query(
    `WITH candidatas AS (
       SELECT id,
              CASE WHEN ocultada_em IS NOT NULL THEN 'ocultadas' ELSE 'lidas' END AS categoria,
              CASE WHEN ocultada_em IS NOT NULL THEN ocultada_em ELSE lida_em END AS referencia
         FROM notificacoes
        WHERE lida = TRUE
          AND (
            ocultada_em <= $1::timestamptz - INTERVAL '7 days'
            OR (
              ocultada_em IS NULL
              AND lida_em IS NOT NULL
              AND lida_em <= $1::timestamptz - INTERVAL '30 days'
            )
          )
        ORDER BY referencia ASC, id ASC
        LIMIT $2
        FOR UPDATE SKIP LOCKED
     ), excluidas AS (
       DELETE FROM notificacoes n
        USING candidatas c
        WHERE n.id = c.id
          AND n.lida = TRUE
          AND (
            n.ocultada_em <= $1::timestamptz - INTERVAL '7 days'
            OR (
              n.ocultada_em IS NULL
              AND n.lida_em IS NOT NULL
              AND n.lida_em <= $1::timestamptz - INTERVAL '30 days'
            )
          )
       RETURNING c.categoria
     )
     SELECT
       count(*) FILTER (WHERE categoria = 'lidas')::int AS lidas,
       count(*) FILTER (WHERE categoria = 'ocultadas')::int AS ocultadas
       FROM excluidas`,
    [agora.toISOString(), limite],
  )
  return {
    lidas: rows[0]?.lidas ?? 0,
    ocultadas: rows[0]?.ocultadas ?? 0,
  }
}

async function excluirLoteLembretes(cliente, agora, limite) {
  const { rowCount } = await cliente.query(
    `WITH candidatos AS (
       SELECT id
         FROM lembretes_push_agendamento
        WHERE status IN ('enviada', 'ignorada', 'cancelada', 'falhou')
          AND inicio_agendamento <= $1::timestamptz - INTERVAL '7 days'
          AND atualizado_em <= $1::timestamptz - INTERVAL '7 days'
        ORDER BY inicio_agendamento ASC, atualizado_em ASC, id ASC
        LIMIT $2
        FOR UPDATE SKIP LOCKED
     )
     DELETE FROM lembretes_push_agendamento l
      USING candidatos c
      WHERE l.id = c.id
        AND l.status IN ('enviada', 'ignorada', 'cancelada', 'falhou')
        AND l.inicio_agendamento <= $1::timestamptz - INTERVAL '7 days'
        AND l.atualizado_em <= $1::timestamptz - INTERVAL '7 days'`,
    [agora.toISOString(), limite],
  )
  return rowCount ?? 0
}

async function contarRestantes(cliente) {
  const { rows } = await cliente.query(
    `SELECT
       (SELECT count(*)::int FROM notificacoes) AS notificacoes,
       (SELECT count(*)::int FROM lembretes_push_agendamento) AS lembretes_push`,
  )
  return {
    notificacoes: rows[0]?.notificacoes ?? 0,
    lembretesPush: rows[0]?.lembretes_push ?? 0,
  }
}

/**
 * Executa uma rodada completa da limpeza.
 *
 * `obterCliente`, `pausar` e `agora` são injetáveis para os testes
 * provarem trava, lotes e falhas sem banco real. Em produção, a
 * trava com prazo fica no banco durante a rodada e o cliente do
 * pool é devolvido mesmo em caso de erro.
 */
export async function limparNotificacoesAntigas({
  agora = new Date(),
  limite = LIMITE_PADRAO_LOTE,
  maxLotes = MAX_LOTES_POR_TABELA,
  obterCliente = () => pool.connect(),
  pausar = aguardar,
} = {}) {
  const inicio = Date.now()
  const lote = limiteSeguro(limite)
  const tetoLotes = maxLotesSeguro(maxLotes)
  const resumo = {
    iniciadoEm: agora.toISOString(),
    executado: false,
    motivo: null,
    excluidas: 0,
    notificacoesLidasExcluidas: 0,
    notificacoesOcultadasExcluidas: 0,
    lembretesPushExcluidos: 0,
    lotes: 0,
    temMais: false,
    restantes: null,
    duracaoMs: 0,
  }

  const cliente = await obterCliente()
  const tokenTrava = randomUUID()
  let travaObtida = false
  try {
    // Reivindicação atômica da trava: insere se não existe ou troca
    // somente se o prazo da execução anterior já expirou. O token
    // impede uma execução liberar a trava de outra.
    const { rows } = await cliente.query(
      `INSERT INTO configuracoes (chave, valor, atualizado_em)
       VALUES (
         $1,
         jsonb_build_object(
           'token', $2::text,
           'expira_em', now() + ($3::int * INTERVAL '1 minute')
         ),
         now()
       )
       ON CONFLICT (chave) DO UPDATE
          SET valor = EXCLUDED.valor,
              atualizado_em = now()
        WHERE (configuracoes.valor ->> 'expira_em')::timestamptz <= now()
       RETURNING chave`,
      [CHAVE_TRAVA, tokenTrava, PRAZO_TRAVA_MINUTOS],
    )
    travaObtida = rows.length === 1
    if (!travaObtida) {
      resumo.motivo = 'outra_execucao_em_andamento'
      return resumo
    }

    resumo.executado = true

    for (let indice = 0; indice < tetoLotes; indice += 1) {
      const resultado = await excluirLoteNotificacoes(cliente, agora, lote)
      const excluidasNoLote = resultado.lidas + resultado.ocultadas
      resumo.lotes += 1
      resumo.notificacoesLidasExcluidas += resultado.lidas
      resumo.notificacoesOcultadasExcluidas += resultado.ocultadas
      if (excluidasNoLote < lote) break
      if (indice === tetoLotes - 1) resumo.temMais = true
      else if (PAUSA_ENTRE_LOTES_MS > 0) await pausar(PAUSA_ENTRE_LOTES_MS)
    }

    for (let indice = 0; indice < tetoLotes; indice += 1) {
      const excluidosNoLote = await excluirLoteLembretes(cliente, agora, lote)
      resumo.lotes += 1
      resumo.lembretesPushExcluidos += excluidosNoLote
      if (excluidosNoLote < lote) break
      if (indice === tetoLotes - 1) resumo.temMais = true
      else if (PAUSA_ENTRE_LOTES_MS > 0) await pausar(PAUSA_ENTRE_LOTES_MS)
    }

    resumo.excluidas =
      resumo.notificacoesLidasExcluidas +
      resumo.notificacoesOcultadasExcluidas +
      resumo.lembretesPushExcluidos
    resumo.restantes = await contarRestantes(cliente)
    return resumo
  } finally {
    resumo.duracaoMs = Date.now() - inicio
    try {
      if (travaObtida) {
        await cliente.query(
          `DELETE FROM configuracoes
            WHERE chave = $1
              AND valor ->> 'token' = $2`,
          [CHAVE_TRAVA, tokenTrava],
        )
      }
    } catch {
      // Se liberar falhar, a trava expira sozinha pelo prazo. Não
      // mascarar o resultado/erro principal da limpeza por isso.
    } finally {
      cliente.release()
    }
  }
}

/**
 * Próximo instante de 03:17 no fuso informado.
 *
 * A conversão usa Intl para respeitar o fuso da barbearia sem
 * depender do fuso do servidor. O cálculo por deslocamento é
 * suficiente para America/Sao_Paulo, que não usa horário de verão
 * atualmente; se o instante calculado já passou, soma um dia.
 */
export function proximaExecucaoLimpezaNotificacoes(
  agora = new Date(),
  fusoHorario = ambiente.FUSO_HORARIO,
) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: fusoHorario,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(agora)
  const valor = Object.fromEntries(partes.map((parte) => [parte.type, Number(parte.value)]))
  const instanteLocalComoUtc = Date.UTC(
    valor.year,
    valor.month - 1,
    valor.day,
    valor.hour,
    valor.minute,
    valor.second,
  )
  const deslocamentoMs = instanteLocalComoUtc - agora.getTime()
  let proxima = new Date(
    Date.UTC(
      valor.year,
      valor.month - 1,
      valor.day,
      HORARIO_LIMPEZA_NOTIFICACOES.hora,
      HORARIO_LIMPEZA_NOTIFICACOES.minuto,
      0,
    ) - deslocamentoMs,
  )
  if (proxima <= agora) proxima = new Date(proxima.getTime() + 24 * 60 * 60 * 1000)
  return proxima
}

let relogioLimpeza = null
let executandoRelogio = false

/**
 * Relógio interno de apoio. A garantia principal em produção é o
 * cron externo diário, porque a API gratuita pode estar dormindo às
 * 03:17. Se os dois chamarem juntos, a trava com prazo decide.
 */
export function iniciarLimpezaNotificacoesAntigas({
  limpar = limparNotificacoesAntigas,
  registrar = console,
  agora = () => new Date(),
} = {}) {
  if (relogioLimpeza) return () => pararLimpezaNotificacoesAntigas()

  const agendar = () => {
    const esperaMs = Math.max(
      proximaExecucaoLimpezaNotificacoes(agora()).getTime() - agora().getTime(),
      1_000,
    )
    relogioLimpeza = setTimeout(executar, esperaMs)
    relogioLimpeza.unref?.()
  }

  const executar = async () => {
    if (!executandoRelogio) {
      executandoRelogio = true
      try {
        const resumo = await limpar()
        registrar.log(
          JSON.stringify({ nivel: 'info', evento: 'limpeza-notificacoes-antigas', ...resumo }),
        )
      } catch (erro) {
        registrar.error(
          JSON.stringify({
            nivel: 'erro',
            evento: 'limpeza-notificacoes-antigas',
            mensagem: String(erro?.message ?? 'erro desconhecido').slice(0, 200),
          }),
        )
      } finally {
        executandoRelogio = false
      }
    }
    agendar()
  }

  agendar()
  return () => pararLimpezaNotificacoesAntigas()
}

export function pararLimpezaNotificacoesAntigas() {
  if (relogioLimpeza) clearTimeout(relogioLimpeza)
  relogioLimpeza = null
}
