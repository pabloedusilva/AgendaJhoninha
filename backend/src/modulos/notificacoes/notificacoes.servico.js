/**
 * Notificações internas do painel (o sino perto do botão de sair).
 *
 * Fluxo unificado: toda notificação criada aqui para o administrador
 * também dispara o push equivalente nos aparelhos dele
 * (`notificarPushAdmin`), com o mesmo título e a mesma mensagem do
 * modal. Quem cria não precisa lembrar de chamar o push separado, e
 * o dedupe por id da notificação impede envio duplicado.
 *
 * Remover do modal não apaga do banco na hora: arrastar para o lado
 * ou "remover todas" apenas marca `ocultada_em` e `lida_em`. A
 * notificação some da listagem e do badge; a limpeza automática
 * apaga fisicamente depois do prazo de retenção, em lotes.
 *
 * Segurança: as rotas que chamam este módulo ficam atrás do login de
 * administrador; SQL sempre parametrizado; ocultar é idempotente
 * (repetir a chamada não muda nada nem gera erro).
 */
import { consultar } from '../../database/conexao.js'
import { naoEncontrado } from '../../utilitarios/erros.js'
import { notificarPushAdmin } from '../notificacoes-push/notificacoes-push.servico.js'

/**
 * Cria a notificação interna do administrador e enfileira o push
 * equivalente. `executor` permite gravar dentro da transação de quem
 * chama (ex.: criação do agendamento); o push só sai depois, fora da
 * transação, via `dispararPush` — quem usa transação deve chamar
 * `dispararPushDaNotificacao` após o commit. Sem transação, o push é
 * disparado aqui mesmo.
 */
export async function criarNotificacaoAdmin(
  { tipo, titulo, mensagem, agendamentoId = null },
  { executor = consultar, dispararPush = true } = {},
) {
  const { rows } = await executor(
    `INSERT INTO notificacoes (tipo, titulo, mensagem, agendamento_id)
     VALUES ($1, $2, $3, $4)
     RETURNING id, tipo, titulo, mensagem, agendamento_id, lida, criado_em`,
    [tipo, titulo, mensagem, agendamentoId],
  )
  const notificacao = formatarNotificacao(rows[0])
  if (dispararPush) dispararPushDaNotificacao(notificacao)
  return notificacao
}

export function dispararPushDaNotificacao(notificacao) {
  console.log('[Notificações] Disparando push para notificação:', {
    id: notificacao.id,
    tipo: notificacao.tipo,
    titulo: notificacao.titulo,
    agendamentoId: notificacao.agendamentoId
  })
  return notificarPushAdmin({
    id: notificacao.id,
    titulo: notificacao.titulo,
    mensagem: notificacao.mensagem,
    agendamentoId: notificacao.agendamentoId,
  })
}

export function formatarNotificacao(linha) {
  return {
    id: linha.id,
    tipo: linha.tipo,
    titulo: linha.titulo,
    mensagem: linha.mensagem,
    agendamentoId: linha.agendamento_id ?? undefined,
    lida: linha.lida,
    criadoEm: new Date(linha.criado_em).toISOString(),
  }
}

/** Só as visíveis no modal: ocultadas nunca voltam para a listagem. */
export async function listarNotificacoes(limite = 50, executor = consultar) {
  const { rows } = await executor(
    `SELECT id, tipo, titulo, mensagem, agendamento_id, lida, criado_em
       FROM notificacoes
      WHERE ocultada_em IS NULL
      ORDER BY criado_em DESC
      LIMIT $1`,
    [limite],
  )
  return rows.map(formatarNotificacao)
}

/** Marca todas as não lidas visíveis de uma vez: uma consulta só. */
export async function marcarTodasNotificacoesLidas(executor = consultar) {
  const { rowCount } = await executor(
    'UPDATE notificacoes SET lida = TRUE, lida_em = COALESCE(lida_em, now()) WHERE lida = FALSE AND ocultada_em IS NULL',
  )
  return rowCount
}

export async function marcarNotificacaoLida(id, executor = consultar) {
  const { rowCount } = await executor(
    'UPDATE notificacoes SET lida = TRUE, lida_em = COALESCE(lida_em, now()) WHERE id = $1 AND ocultada_em IS NULL',
    [id],
  )
  if (rowCount === 0) throw naoEncontrado('Notificação')
}

/**
 * Remove uma notificação do modal (arrastar para o lado) sem apagar
 * do banco na hora. Idempotente: ocultar de novo mantém a primeira
 * marcação e responde igual; id inexistente continua sendo 404.
 */
export async function ocultarNotificacao(id, executor = consultar) {
  const { rows } = await executor(
    `UPDATE notificacoes
        SET ocultada_em = COALESCE(ocultada_em, now()), lida = TRUE,
            lida_em = COALESCE(lida_em, now())
      WHERE id = $1
      RETURNING id`,
    [id],
  )
  if (rows.length === 0) throw naoEncontrado('Notificação')
  return { ocultada: true }
}

/**
 * "Remover todas": limpa o modal inteiro numa única consulta, sem
 * DELETE físico imediato. Retorna quantas saíram da exibição agora.
 */
export async function ocultarTodasNotificacoes(executor = consultar) {
  const { rowCount } = await executor(
    `UPDATE notificacoes
        SET ocultada_em = now(), lida = TRUE,
            lida_em = COALESCE(lida_em, now())
      WHERE ocultada_em IS NULL`,
  )
  return rowCount
}
