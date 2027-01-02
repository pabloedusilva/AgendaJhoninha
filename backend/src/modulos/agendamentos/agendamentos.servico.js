/**
 * Regras de agendamento.
 *
 * Preço, nome e duração são resolvidos no servidor a partir do serviço
 * gravado no banco; nada disso é aceito do cliente. A criação roda em
 * transação e a constraint de exclusão do banco é a garantia final
 * contra dois clientes pegarem o mesmo horário ao mesmo tempo.
 */
import { consultar, comTransacao } from '../../database/conexao.js'
import { dataLocalDe, horaLocalDe, localParaUtc } from '../../utilitarios/datas.js'
import { conflito, naoEncontrado, requisicaoInvalida } from '../../utilitarios/erros.js'
import { buscarBarbeiroEServicoAtivos, validarIntervaloAgendavel } from '../disponibilidade/disponibilidade.servico.js'
import { invalidarCacheDisponibilidade } from '../catalogo/catalogo.servico.js'
import {
 notificarEventoAgendamento,
 vincularInscricoesAoCliente,
} from '../notificacoes-push/notificacoes-push.servico.js'
import {
 sincronizarLembretesAgendamento,
 sincronizarLembretesSemBloquear,
} from '../notificacoes-push/lembretes.servico.js'
import {
 criarNotificacaoAdmin,
 dispararPushDaNotificacao,
} from '../notificacoes/notificacoes.servico.js'

const ANTECEDENCIA_MINIMA_MINUTOS = 30
const ANTECEDENCIA_MAXIMA_DIAS = 60

export function formatarAgendamento(linha) {
 const inicio = new Date(linha.inicio)
 return {
 id: linha.id,
 barbeiroId: linha.barbeiro_id,
 barbeiroNome: linha.barbeiro_nome,
 servicoId: linha.servico_id,
 servicoNome: linha.servico_nome,
 clienteNome: linha.cliente_nome,
 clienteTelefone: linha.cliente_telefone,
 data: dataLocalDe(inicio),
 hora: horaLocalDe(inicio),
 inicio: inicio.toISOString(),
 fim: new Date(linha.fim).toISOString(),
 precoCentavos: linha.preco_centavos,
 preco: linha.preco_centavos / 100,
 status: linha.status,
 // Autor do cancelamento gravado pelo servidor no ato da transição.
 // Cancelados anteriores à migration 008 ficam sem autor: a tela
 // não inventa quem cancelou nesses registros antigos.
 canceladoPor: linha.status === 'cancelado' ? (linha.cancelado_por ?? null) : null,
 canceladoPorNome: linha.status === 'cancelado' ? (linha.cancelado_por_nome ?? null) : null,
 canceladoEm: linha.status === 'cancelado' && linha.cancelado_em
 ? new Date(linha.cancelado_em).toISOString()
 : null,
 // Preenchido só quando o cron concluiu um vencido sem marcação
 // manual; conclusão pelo painel mantém este campo vazio.
 concluidoAutomaticamenteEm: linha.status === 'concluido' && linha.concluido_automaticamente_em
 ? new Date(linha.concluido_automaticamente_em).toISOString()
 : null,
 observacoes: linha.observacoes ?? undefined,
 criadoEm: new Date(linha.criado_em).toISOString(),
 }
}

const SELECAO_AGENDAMENTO = `
 SELECT a.id, a.barbeiro_id, b.nome AS barbeiro_nome,
 a.servico_id, s.nome AS servico_nome,
 c.nome AS cliente_nome, c.telefone AS cliente_telefone,
 a.inicio, a.fim, a.preco_centavos, a.status, a.observacoes, a.criado_em,
 a.cancelado_por, a.cancelado_por_nome, a.cancelado_em,
 a.concluido_automaticamente_em
 FROM agendamentos a
 JOIN barbeiros b ON b.id = a.barbeiro_id
 JOIN servicos s ON s.id = a.servico_id
 JOIN clientes c ON c.id = a.cliente_id`

export async function criarAgendamento({ barbeiroId, servicoId, data, hora, clienteNome, clienteTelefone, observacoes }, { origem = 'cliente' } = {}) {
 // Validações de data antes de qualquer consulta: requisição
 // inválida não gasta conexão do pool.
 const inicioPretendido = localParaUtc(data, hora)
 const agora = new Date()
 if (inicioPretendido.getTime() < agora.getTime() + ANTECEDENCIA_MINIMA_MINUTOS * 60_000) {
 throw requisicaoInvalida('Escolha um horário com pelo menos 30 minutos de antecedência.')
 }
 if (inicioPretendido.getTime() > agora.getTime() + ANTECEDENCIA_MAXIMA_DIAS * 24 * 60 * 60 * 1000) {
 throw requisicaoInvalida(`Agendamentos podem ser feitos com até ${ANTECEDENCIA_MAXIMA_DIAS} dias de antecedência.`)
 }
 const { servico } = await buscarBarbeiroEServicoAtivos(barbeiroId, servicoId)

 let notificacaoAdmin = null
 const agendamento = await comTransacao(async (cliente) => {
 const validacao = await validarIntervaloAgendavel(cliente, {
 barbeiroId,
 data,
 hora,
 duracaoMinutos: servico.duracao_minutos,
 })
 if (!validacao.ok) {
 throw conflito(
 validacao.motivo === 'bloqueado'
 ? 'Este horário está bloqueado na agenda. Escolha outro horário.'
 : 'Este horário está fora do funcionamento da barbearia.',
 )
 }
 const { rows: clientes } = await cliente.query(
 `INSERT INTO clientes (nome, telefone) VALUES ($1, $2)
 ON CONFLICT (telefone) DO UPDATE SET nome = EXCLUDED.nome, atualizado_em = now()
 RETURNING id`,
 [clienteNome, clienteTelefone],
 )
 // Se outra requisição pegar o horário ao mesmo tempo, a constraint
 // de exclusão recusa esta inserção (erro 23P01 -> HTTP 409).
 const { rows } = await cliente.query(
 `INSERT INTO agendamentos (barbeiro_id, servico_id, cliente_id, inicio, fim, preco_centavos, observacoes)
 VALUES ($1, $2, $3, $4, $5, $6, $7)
 RETURNING id`,
 [barbeiroId, servicoId, clientes[0].id, validacao.inicio, validacao.fim, servico.preco_centavos, observacoes ?? null],
 )
 // Notificação do sino do painel, na mesma transação. O push
 // equivalente sai depois do commit (fluxo unificado).
 notificacaoAdmin = await criarNotificacaoAdmin(
 {
 tipo: 'novo_agendamento',
 titulo: 'Novo agendamento ',
 mensagem: `${clienteNome} agendou ${servico.nome} para ${data.split('-').reverse().join('/')} às ${hora}.`,
 agendamentoId: rows[0].id,
 },
 { executor: (sql, parametros) => cliente.query(sql, parametros), dispararPush: false },
 )
 // Lembretes de 1 hora e 10 minutos na mesma transação: agendamento
 // confirmado nunca nasce sem a fila programada.
 await sincronizarLembretesAgendamento(rows[0].id, {
 executor: (sql, parametros) => cliente.query(sql, parametros),
 })
 const { rows: completos } = await cliente.query(`${SELECAO_AGENDAMENTO} WHERE a.id = $1`, [rows[0].id])
 return formatarAgendamento(completos[0])
 }).then((agendamento) => {
 invalidarCacheDisponibilidade()
 return agendamento
 })

 // Push fora da transação e sem bloquear a resposta: confirmação
 // para o cliente e aviso de novo agendamento para o barbeiro.
 vincularInscricoesAoCliente(clienteTelefone).catch(() => {})
 // Push do cliente (confirmação) pelo evento; push do administrador
 // nasce da notificação interna, só quando quem agendou foi o
 // cliente — o admin não precisa ser avisado do próprio ato.
 notificarEventoAgendamento('agendamento_criado', agendamento)
 if (origem === 'cliente' && notificacaoAdmin) {
 dispararPushDaNotificacao(notificacaoAdmin)
 }
 return agendamento
}

/**
 * Lista os agendamentos do cliente ordenados por proximidade:
 * 1. Próximos agendamentos (futuros) ordenados do mais próximo ao mais distante
 * 2. Agendamentos passados ordenados do mais recente ao mais antigo
 * 
 * Isso garante que o cliente veja primeiro o que está por vir.
 * Usa duas CTEs para separar futuros e passados, resolvendo o problema de tipos.
 */
export async function listarAgendamentosDoCliente(telefone) {
 const agora = new Date().toISOString()
 const { rows } = await consultar(
 `WITH futuros AS (
 ${SELECAO_AGENDAMENTO} 
 WHERE c.telefone = $1 AND a.inicio >= $2::timestamptz
 ORDER BY a.inicio ASC
 LIMIT 100
 ),
 passados AS (
 ${SELECAO_AGENDAMENTO} 
 WHERE c.telefone = $1 AND a.inicio < $2::timestamptz
 ORDER BY a.inicio DESC
 LIMIT 100
 )
 SELECT * FROM futuros
 UNION ALL
 SELECT * FROM passados
 LIMIT 100`,
 [telefone, agora],
 )
 return rows.map(formatarAgendamento)
}

/** Cancelamento pelo cliente: exige o telefone dono do agendamento. */
export async function cancelarAgendamentoDoCliente(id, telefone) {
 const { rows } = await consultar(
 `${SELECAO_AGENDAMENTO} WHERE a.id = $1 AND c.telefone = $2`,
 [id, telefone],
 )
 const agendamento = rows[0]
 if (!agendamento) throw naoEncontrado('Agendamento')
 if (agendamento.status === 'cancelado') return formatarAgendamento(agendamento)
 if (agendamento.status !== 'confirmado') {
 throw conflito('Este agendamento não pode mais ser cancelado.')
 }
 if (new Date(agendamento.inicio).getTime() <= Date.now()) {
 throw conflito('Este horário já passou e não pode ser cancelado.')
 }
 
 // A transição só acontece a partir de 'confirmado', numa única
 // escrita: requisição repetida ou simultânea não troca o autor
 // já gravado nem gera segunda notificação. O nome guardado é o
 // do cliente dono do agendamento, lido do banco, nunca o que
 // veio no corpo da requisição.
 const { rows: atualizados } = await consultar(
 `UPDATE agendamentos
 SET status = 'cancelado', cancelado_por = 'cliente',
 cancelado_por_nome = $2, cancelado_em = now(), atualizado_em = now()
 WHERE id = $1 AND status = 'confirmado' RETURNING id`,
 [id, agendamento.cliente_nome],
 )
 if (atualizados.length === 0) {
 // Outra requisição concluiu a transição primeiro: se o
 // resultado final é o cancelamento, responde o estado atual
 // sem notificar de novo; qualquer outro status é conflito.
 const { rows: atuais } = await consultar(
 `${SELECAO_AGENDAMENTO} WHERE a.id = $1 AND c.telefone = $2`,
 [id, telefone],
 )
 if (atuais[0]?.status === 'cancelado') return formatarAgendamento(atuais[0])
 throw conflito('Este agendamento já foi alterado. Atualize a página.')
 }
 await sincronizarLembretesSemBloquear(id)
 // Notificação interna + push equivalente ao administrador, num
 // fluxo só (sem disparo separado que duplicaria o aviso).
 await criarNotificacaoAdmin({
 tipo: 'cancelamento',
 titulo: 'Agendamento cancelado',
 mensagem: `${agendamento.cliente_nome} cancelou ${agendamento.servico_nome}.`,
 agendamentoId: id,
 })
 const { rows: completos } = await consultar(`${SELECAO_AGENDAMENTO} WHERE a.id = $1`, [id])
 const cancelado = formatarAgendamento(completos[0])
 invalidarCacheDisponibilidade()
 return cancelado
}

// ---------------------------------------------------------------------
// Administração
// ---------------------------------------------------------------------

export async function listarAgendamentosAdmin({ data, status, barbeiroId, limite = 100, deslocamento = 0 }) {
 const condicoes = []
 const parametros = []
 if (data) {
 parametros.push(localParaUtc(data, '00:00'), new Date(localParaUtc(data, '00:00').getTime() + 24 * 60 * 60 * 1000))
 condicoes.push(`a.inicio >= $${parametros.length - 1} AND a.inicio < $${parametros.length}`)
 }
 if (status) {
 parametros.push(status)
 condicoes.push(`a.status = $${parametros.length}`)
 }
 if (barbeiroId) {
 parametros.push(barbeiroId)
 condicoes.push(`a.barbeiro_id = $${parametros.length}`)
 }
 parametros.push(limite, deslocamento)
 const { rows } = await consultar(
 `${SELECAO_AGENDAMENTO}
 ${condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : ''}
 ORDER BY a.inicio ASC
 LIMIT $${parametros.length - 1} OFFSET $${parametros.length}`,
 parametros,
 )
 return rows.map(formatarAgendamento)
}

export async function buscarAgendamentoAdmin(id) {
 const { rows } = await consultar(`${SELECAO_AGENDAMENTO} WHERE a.id = $1`, [id])
 if (!rows[0]) throw naoEncontrado('Agendamento')
 return formatarAgendamento(rows[0])
}

const TRANSICOES = {
 concluido: ['confirmado'],
 cancelado: ['confirmado'],
 faltou: ['confirmado'],
 confirmado: ['cancelado'],
}

export async function alterarStatusAgendamento(id, novoStatus) {
 const origens = TRANSICOES[novoStatus]
 if (!origens) throw requisicaoInvalida('Status inválido.')
 // Cancelar pelo painel grava o profissional como autor na mesma
 // escrita da transição; reativar limpa autor, nome e instante
 // para um cancelamento futuro começar do zero. Os demais status
 // partem de 'confirmado', onde esses campos já estão vazios.
 const { rows } = await consultar(
 `UPDATE agendamentos
 SET status = $1,
 cancelado_por = CASE WHEN $1 = 'cancelado' THEN 'profissional' ELSE NULL END,
 cancelado_por_nome = NULL,
 cancelado_em = CASE WHEN $1 = 'cancelado' THEN now() ELSE NULL END,
 concluido_automaticamente_em = NULL,
 atualizado_em = now()
 WHERE id = $2 AND status = ANY($3) RETURNING id`,
 [novoStatus, id, origens],
 )
 if (rows.length === 0) {
 const existente = await consultar('SELECT status FROM agendamentos WHERE id = $1', [id])
 if (!existente.rows[0]) throw naoEncontrado('Agendamento')
 throw conflito(`Não é possível mudar um agendamento ${existente.rows[0].status} para ${novoStatus}.`)
 }
 
 const atualizado = await buscarAgendamentoAdmin(id)
 // Cancelar/concluir/faltar cancela a fila; reativar reprograma.
 await sincronizarLembretesSemBloquear(id)
 invalidarCacheDisponibilidade()
 
 // Avisos ao cliente conforme a ação do barbeiro. Concluir o
 // atendimento não gera push (cliente presente, sem ruído).
 const eventoPorStatus = {
 cancelado: 'agendamento_cancelado_pela_barbearia',
 faltou: 'cliente_faltou',
 confirmado: 'agendamento_reativado',
 }
 if (eventoPorStatus[novoStatus]) {
 notificarEventoAgendamento(eventoPorStatus[novoStatus], atualizado)
 }
 return atualizado
}
