/**
 * Lembretes push programados do cliente: 1 hora antes do horário e
 * reforço faltando 10 minutos.
 *
 * A fila é persistente (tabela lembretes_push_agendamento):
 * - criar, cancelar, reativar ou mudar o início sincroniza os dois
 * lembretes sem duplicar (unicidade por agendamento + tipo);
 * - o processador reivindica cada lembrete de forma atômica, então
 * cron externo e relógio interno podem rodar juntos sem enviar duas
 * vezes;
 * - cliente sem push ativo é apenas ignorado, sem erro e sem retry;
 * - inscrição expirada é removida pelo envio existente; falha
 * transitória volta para a fila com espera crescente e teto;
 * - cancelamento é conferido de novo imediatamente antes do envio.
 *
 * Horários: agendamentos.inicio já é timestamptz (instante UTC do
 * horário local America/Sao_Paulo). Subtrair 1 hora/10 minutos do
 * instante é exato em qualquer fuso; data/hora exibidas no texto
 * voltam para o fuso da barbearia pelos utilitários existentes.
 */
import { consultar } from '../../database/conexao.js'
import { dataLocalDe, horaLocalDe } from '../../utilitarios/datas.js'
import { notificacaoDoLembrete } from './eventos.js'
import {
 buscarInscricoesCliente,
 enviarParaInscricoes,
 garantirVapid,
} from './notificacoes-push.servico.js'

export const LEMBRETES_AGENDAMENTO = Object.freeze([
 { tipo: 'lembrete_1_hora', antecedenciaMinutos: 60 },
 { tipo: 'lembrete_10_minutos', antecedenciaMinutos: 10 },
])

const MAX_TENTATIVAS = 5
const ESPERAS_RETRY_SEGUNDOS = [60, 120, 240, 480]
const PROCESSANDO_EXPIRA_MS = 5 * 60_000
const LIMITE_PADRAO_LOTE = 20
const LIMITE_MAXIMO_LOTE = 50

const executorPadrao = (sql, parametros) => consultar(sql, parametros)

/**
 * Cria ou recalcula os dois lembretes a partir do estado atual do
 * agendamento. Pode rodar dentro da transação de criação passando
 * o executor da transação.
 *
 * Regras de preservação:
 * - mesmo início e lembrete já enviado: nunca reenvia;
 * - cancelado/concluído/faltou: pendente vira cancelada;
 * - reativado para o mesmo início: cancelada volta a pendente se a
 * janela ainda não passou;
 * - início diferente (remarcação): recalcula do zero;
 * - janela já passada na criação/reativação: ignorada, sem aviso
 * atrasado duplicando a confirmação que o cliente acabou de ver.
 */
export async function sincronizarLembretesAgendamento(
 agendamentoId,
 { executor = executorPadrao, agora = new Date() } = {},
) {
 const { rows } = await executor(
 `WITH agendamento AS (
 SELECT id, inicio, status FROM agendamentos WHERE id = $1
 ), desejados AS (
 SELECT
 a.id AS agendamento_id,
 lembrete.tipo,
 a.inicio AS inicio_agendamento,
 a.inicio - (lembrete.antecedencia_minutos * INTERVAL '1 minute') AS enviar_em,
 CASE
 WHEN a.status <> 'confirmado' THEN 'cancelada'
 WHEN a.inicio <= $2::timestamptz THEN 'ignorada'
 WHEN a.inicio - (lembrete.antecedencia_minutos * INTERVAL '1 minute')
 <= $2::timestamptz THEN 'ignorada'
 ELSE 'pendente'
 END AS status,
 CASE
 WHEN a.status <> 'confirmado' THEN 'agendamento_nao_confirmado'
 WHEN a.inicio <= $2::timestamptz THEN 'janela_passada'
 WHEN a.inicio - (lembrete.antecedencia_minutos * INTERVAL '1 minute')
 <= $2::timestamptz THEN 'janela_passada'
 ELSE NULL
 END AS motivo
 FROM agendamento a
 CROSS JOIN (
 VALUES ('lembrete_1_hora', 60), ('lembrete_10_minutos', 10)
 ) AS lembrete(tipo, antecedencia_minutos)
 )
 INSERT INTO lembretes_push_agendamento (
 agendamento_id, tipo, inicio_agendamento, enviar_em, status, motivo
 )
 SELECT agendamento_id, tipo, inicio_agendamento, enviar_em, status, motivo
 FROM desejados
 ON CONFLICT (agendamento_id, tipo) DO UPDATE SET
 inicio_agendamento = EXCLUDED.inicio_agendamento,
 enviar_em = EXCLUDED.enviar_em,
 status = CASE
 WHEN EXCLUDED.status IN ('cancelada', 'ignorada')
 AND lembretes_push_agendamento.status = 'enviada'
 AND lembretes_push_agendamento.inicio_agendamento
 = EXCLUDED.inicio_agendamento THEN 'enviada'
 WHEN EXCLUDED.status IN ('cancelada', 'ignorada') THEN EXCLUDED.status
 WHEN lembretes_push_agendamento.inicio_agendamento
 <> EXCLUDED.inicio_agendamento THEN EXCLUDED.status
 WHEN lembretes_push_agendamento.status = 'cancelada' THEN EXCLUDED.status
 ELSE lembretes_push_agendamento.status
 END,
 tentativas = CASE
 WHEN lembretes_push_agendamento.inicio_agendamento
 <> EXCLUDED.inicio_agendamento THEN 0
 WHEN lembretes_push_agendamento.status = 'cancelada'
 AND EXCLUDED.status = 'pendente' THEN 0
 ELSE lembretes_push_agendamento.tentativas
 END,
 proxima_tentativa_em = CASE
 WHEN lembretes_push_agendamento.inicio_agendamento
 <> EXCLUDED.inicio_agendamento THEN NULL
 WHEN lembretes_push_agendamento.status = 'cancelada' THEN NULL
 WHEN EXCLUDED.status <> 'pendente' THEN NULL
 ELSE lembretes_push_agendamento.proxima_tentativa_em
 END,
 processando_desde = CASE
 WHEN EXCLUDED.status IN ('cancelada', 'ignorada')
 AND NOT (
 lembretes_push_agendamento.status = 'enviada'
 AND lembretes_push_agendamento.inicio_agendamento
 = EXCLUDED.inicio_agendamento
 ) THEN NULL
 WHEN lembretes_push_agendamento.inicio_agendamento
 <> EXCLUDED.inicio_agendamento THEN NULL
 ELSE lembretes_push_agendamento.processando_desde
 END,
 enviada_em = CASE
 WHEN lembretes_push_agendamento.status = 'enviada'
 AND lembretes_push_agendamento.inicio_agendamento
 = EXCLUDED.inicio_agendamento THEN lembretes_push_agendamento.enviada_em
 ELSE NULL
 END,
 motivo = CASE
 WHEN lembretes_push_agendamento.status = 'enviada'
 AND lembretes_push_agendamento.inicio_agendamento
 = EXCLUDED.inicio_agendamento
 AND EXCLUDED.status IN ('cancelada', 'ignorada')
 THEN lembretes_push_agendamento.motivo
 WHEN EXCLUDED.status IN ('cancelada', 'ignorada') THEN EXCLUDED.motivo
 WHEN lembretes_push_agendamento.inicio_agendamento
 <> EXCLUDED.inicio_agendamento THEN NULL
 WHEN lembretes_push_agendamento.status = 'cancelada' THEN NULL
 ELSE lembretes_push_agendamento.motivo
 END,
 ultimo_erro = CASE
 WHEN lembretes_push_agendamento.inicio_agendamento
 <> EXCLUDED.inicio_agendamento THEN NULL
 WHEN lembretes_push_agendamento.status = 'cancelada' THEN NULL
 ELSE lembretes_push_agendamento.ultimo_erro
 END,
 atualizado_em = now()
 RETURNING tipo, status, enviar_em`,
 [agendamentoId, agora.toISOString()],
 )
 return rows
}

/** Atalho seguro para transições: sincronizar nunca derruba a ação principal. */
export async function sincronizarLembretesSemBloquear(agendamentoId) {
 try {
 await sincronizarLembretesAgendamento(agendamentoId)
 } catch {
 // O processador confere o status do agendamento antes de enviar,
 // então uma falha aqui não gera aviso para horário cancelado.
 console.error('Falha ao sincronizar lembretes push do agendamento.')
 }
}

async function finalizarLembrete(executor, lembrete, { status, motivo = null, ultimoErro = null, proximaTentativaEm = null, enviadaEm = null }) {
 const { rowCount } = await executor(
 `UPDATE lembretes_push_agendamento
 SET status = $2,
 motivo = $3,
 ultimo_erro = $4,
 proxima_tentativa_em = $5,
 processando_desde = NULL,
 enviada_em = $6,
 atualizado_em = now()
 WHERE id = $1 AND status = 'processando' AND tentativas = $7`,
 [
 lembrete.id,
 status,
 motivo,
 ultimoErro,
 proximaTentativaEm,
 enviadaEm,
 lembrete.tentativas,
 ],
 )
 return rowCount > 0
}

async function reivindicarLembretes(executor, agora, limite) {
 const processandoExpirado = new Date(agora.getTime() - PROCESSANDO_EXPIRA_MS)
 const { rows } = await executor(
 `WITH devidos AS (
 SELECT l.id
 FROM lembretes_push_agendamento l
 JOIN agendamentos a ON a.id = l.agendamento_id
 WHERE a.inicio > $1::timestamptz
 AND l.tentativas < 5
 AND (
 (
 l.status = 'pendente'
 AND l.enviar_em <= $1::timestamptz
 AND (l.proxima_tentativa_em IS NULL
 OR l.proxima_tentativa_em <= $1::timestamptz)
 )
 OR (
 l.status = 'processando'
 AND l.processando_desde <= $2::timestamptz
 )
 )
 ORDER BY l.enviar_em ASC, l.criado_em ASC
 LIMIT $3
 FOR UPDATE OF l SKIP LOCKED
 ), reivindicados AS (
 UPDATE lembretes_push_agendamento l
 SET status = 'processando',
 processando_desde = $1::timestamptz,
 proxima_tentativa_em = NULL,
 tentativas = l.tentativas + 1,
 atualizado_em = now()
 FROM devidos d
 WHERE l.id = d.id
 RETURNING l.*
 )
 SELECT
 r.id, r.agendamento_id, r.tipo, r.inicio_agendamento, r.enviar_em,
 r.tentativas, a.inicio, a.status AS agendamento_status,
 c.telefone AS cliente_telefone,
 s.nome AS servico_nome, b.nome AS barbeiro_nome
 FROM reivindicados r
 JOIN agendamentos a ON a.id = r.agendamento_id
 JOIN clientes c ON c.id = a.cliente_id
 JOIN servicos s ON s.id = a.servico_id
 JOIN barbeiros b ON b.id = a.barbeiro_id
 ORDER BY r.enviar_em ASC`,
 [agora.toISOString(), processandoExpirado.toISOString(), limite],
 )
 return rows
}

async function expirarLembretesPassados(executor, agora) {
 const { rowCount } = await executor(
 `UPDATE lembretes_push_agendamento l
 SET status = 'ignorada', motivo = 'janela_passada',
 processando_desde = NULL, proxima_tentativa_em = NULL,
 atualizado_em = now()
 FROM agendamentos a
 WHERE a.id = l.agendamento_id
 AND a.inicio <= $1::timestamptz
 AND l.status IN ('pendente', 'processando')`,
 [agora.toISOString()],
 )
 const expirados = rowCount ?? 0
 // Execução interrompida já na última tentativa não volta para a
 // fila: encerra como falha em vez de reivindicar para sempre.
 const { rowCount: esgotados } = await executor(
 `UPDATE lembretes_push_agendamento
 SET status = 'falhou', motivo = 'tentativas_esgotadas',
 ultimo_erro = 'processamento_interrompido',
 processando_desde = NULL, proxima_tentativa_em = NULL,
 atualizado_em = now()
 WHERE status = 'processando'
 AND tentativas >= 5
 AND processando_desde <= $1::timestamptz`,
 [new Date(agora.getTime() - PROCESSANDO_EXPIRA_MS).toISOString()],
 )
 return { ignoradas: expirados, falhas: esgotados ?? 0 }
}

function agendamentoDoLembrete(linha) {
 const inicio = new Date(linha.inicio)
 return {
 id: linha.agendamento_id,
 clienteTelefone: linha.cliente_telefone,
 servicoNome: linha.servico_nome,
 barbeiroNome: linha.barbeiro_nome,
 data: dataLocalDe(inicio),
 hora: horaLocalDe(inicio),
 inicio: inicio.toISOString(),
 }
}

/**
 * Processa um lote de lembretes devidos. Dependências injetáveis
 * para teste; em produção usa banco e Web Push reais.
 */
export async function processarLembretesPush({
 agora = new Date(),
 limite = LIMITE_PADRAO_LOTE,
 executor = executorPadrao,
 configurado = garantirVapid,
 buscarInscricoes = buscarInscricoesCliente,
 enviar = enviarParaInscricoes,
} = {}) {
 const resumo = {
 configurado: false,
 reivindicados: 0,
 enviadas: 0,
 ignoradas: 0,
 canceladas: 0,
 reagendadas: 0,
 falhas: 0,
 }
 const expirados = await expirarLembretesPassados(executor, agora)
 resumo.ignoradas += expirados.ignoradas
 resumo.falhas += expirados.falhas
 if (!configurado()) return resumo
 resumo.configurado = true

 const limiteSeguro = Math.min(
 Math.max(Number.isInteger(limite) ? limite : LIMITE_PADRAO_LOTE, 1),
 LIMITE_MAXIMO_LOTE,
 )
 const lembretes = await reivindicarLembretes(executor, agora, limiteSeguro)
 resumo.reivindicados = lembretes.length

 for (const lembrete of lembretes) {
 const inicio = new Date(lembrete.inicio)
 if (lembrete.agendamento_status !== 'confirmado') {
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'cancelada',
 motivo: 'agendamento_nao_confirmado',
 })
 if (ok) resumo.canceladas += 1
 continue
 }
 if (inicio.getTime() <= agora.getTime()) {
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'ignorada',
 motivo: 'janela_passada',
 })
 if (ok) resumo.ignoradas += 1
 continue
 }
 // Se a API ficou fora do ar até perto do reforço, não manda os
 // dois avisos colados: o de 10 minutos assume sozinho.
 if (
 lembrete.tipo === 'lembrete_1_hora' &&
 agora.getTime() >= inicio.getTime() - 15 * 60_000
 ) {
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'ignorada',
 motivo: 'substituido_pelo_reforco',
 })
 if (ok) resumo.ignoradas += 1
 continue
 }

 const inscricoes = await buscarInscricoes(lembrete.cliente_telefone)
 if (inscricoes.length === 0) {
 // Caso normal, não é erro: cliente simplesmente não ativou push.
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'ignorada',
 motivo: 'sem_push_ativo',
 })
 if (ok) resumo.ignoradas += 1
 continue
 }

 const notificacao = {
 ...notificacaoDoLembrete(lembrete.tipo, agendamentoDoLembrete(lembrete)),
 // A fila persistente controla o retry; o envio de cada aparelho
 // faz uma tentativa por processamento para não multiplicar.
 tentativasEnvio: 1,
 }
 const resultados = await enviar(inscricoes, notificacao)
 if (resultados.some((resultado) => resultado.entregue)) {
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'enviada',
 enviadaEm: agora.toISOString(),
 })
 if (ok) resumo.enviadas += 1
 continue
 }
 if (resultados.length > 0 && resultados.every((resultado) => resultado.expirada)) {
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'ignorada',
 motivo: 'inscricoes_expiradas',
 })
 if (ok) resumo.ignoradas += 1
 continue
 }

 const transitorio = resultados.some((resultado) => resultado.transitorio)
 const statusHttp = resultados.find((resultado) => resultado.status)?.status
 const ultimoErro = statusHttp ? `http_${statusHttp}` : 'erro_envio_push'
 if (transitorio && lembrete.tentativas < MAX_TENTATIVAS) {
 const espera = ESPERAS_RETRY_SEGUNDOS[lembrete.tentativas - 1] ?? 480
 const proxima = new Date(agora.getTime() + espera * 1000)
 if (proxima.getTime() < inicio.getTime() - 30_000) {
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'pendente',
 motivo: 'nova_tentativa_agendada',
 ultimoErro,
 proximaTentativaEm: proxima.toISOString(),
 })
 if (ok) resumo.reagendadas += 1
 continue
 }
 }
 const ok = await finalizarLembrete(executor, lembrete, {
 status: 'falhou',
 motivo: transitorio ? 'tentativas_esgotadas' : 'erro_permanente_push',
 ultimoErro,
 })
 if (ok) resumo.falhas += 1
 }

 return resumo
}

let relogioLembretes = null
let processandoRelogio = false

/**
 * Relógio interno de apoio, a cada minuto. Ele não é a garantia
 * principal no Render gratuito (a instância pode dormir): o cron
 * externo chama o endpoint protegido e acorda a API. A reivindicação
 * atômica torna os dois caminhos seguros ao mesmo tempo.
 */
export function iniciarProcessadorLembretesPush() {
 if (relogioLembretes) return () => pararProcessadorLembretesPush()
 const executar = async () => {
 if (processandoRelogio) return
 processandoRelogio = true
 try {
 await processarLembretesPush()
 } catch {
 console.error('Falha ao processar lembretes push agendados.')
 } finally {
 processandoRelogio = false
 }
 }
 const primeiro = setTimeout(executar, 5_000)
 primeiro.unref?.()
 relogioLembretes = setInterval(executar, 60_000)
 relogioLembretes.unref?.()
 return () => pararProcessadorLembretesPush()
}

export function pararProcessadorLembretesPush() {
 if (relogioLembretes) clearInterval(relogioLembretes)
 relogioLembretes = null
}
