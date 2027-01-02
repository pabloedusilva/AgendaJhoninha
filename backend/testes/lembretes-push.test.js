/**
 * Testes dos lembretes push de 1 hora e 10 minutos:
 * fila persistente, skip silencioso sem push, duplicidade,
 * cancelamento, inscrição expirada e retry transitório.
 * Não dependem do banco: executor e envio são injetados.
 */
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pool } from '../src/database/conexao.js'
import { notificacaoDoLembrete } from '../src/modulos/notificacoes-push/eventos.js'
import {
 processarLembretesPush,
 sincronizarLembretesAgendamento,
} from '../src/modulos/notificacoes-push/lembretes.servico.js'
import { segredoCronValido } from '../src/rotas/internas.js'

after(async () => {
 await pool.end()
})

const AGORA = new Date('2026-12-31T15:00:00.000Z') // 12:00 em São Paulo
const INICIO = '2026-12-31T16:00:00.000Z' // 13:00 em São Paulo

function linhaLembrete(sobreposicoes = {}) {
 return {
 id: 'lembrete-1',
 agendamento_id: '11111111-1111-1111-1111-111111111111',
 tipo: 'lembrete_1_hora',
 inicio_agendamento: INICIO,
 enviar_em: AGORA.toISOString(),
 tentativas: 1,
 inicio: INICIO,
 agendamento_status: 'confirmado',
 cliente_telefone: '31999999999',
 servico_nome: 'Corte',
 barbeiro_nome: 'Jhoninha',
 ...sobreposicoes,
 }
}

function executorProcessamento(linhas) {
 const finalizacoes = []
 const consultas = []
 const executor = async (sql, parametros) => {
 consultas.push({ sql, parametros })
 if (
 sql.includes("SET status = 'ignorada', motivo = 'janela_passada'") ||
 sql.includes("motivo = 'tentativas_esgotadas'")
 ) {
 return { rows: [], rowCount: 0 }
 }
 if (sql.includes('WITH devidos AS')) return { rows: linhas, rowCount: linhas.length }
 if (sql.includes('UPDATE lembretes_push_agendamento')) {
 finalizacoes.push(parametros)
 return { rows: [], rowCount: 1 }
 }
 throw new Error(`SQL inesperado no teste: ${sql.slice(0, 80)}`)
 }
 return { executor, finalizacoes, consultas }
}

describe('textos dos lembretes', () => {
 const agendamento = {
 id: '11111111-1111-1111-1111-111111111111',
 data: '2026-12-31',
 hora: '13:00',
 servicoNome: 'Corte',
 barbeiroNome: 'Jhoninha',
 }

 it('1 hora antes avisa com serviço, barbeiro e hora local', () => {
 const notificacao = notificacaoDoLembrete('lembrete_1_hora', agendamento)
 assert.equal(notificacao.titulo, 'Seu horário é daqui a 1 hora')
 assert.match(notificacao.corpo, /Corte com Jhoninha em 31\/12 às 13:00/)
 assert.equal(notificacao.url, '/#/agendamentos')
 })

 it('10 minutos antes reforça sem repetir a mesma tag', () => {
 const umaHora = notificacaoDoLembrete('lembrete_1_hora', agendamento)
 const dezMinutos = notificacaoDoLembrete('lembrete_10_minutos', agendamento)
 assert.equal(dezMinutos.titulo, 'Faltam 10 minutos para seu horário')
 assert.notEqual(dezMinutos.tag, umaHora.tag)
 })
})

describe('sincronização da fila', () => {
 it('cria os dois lembretes com unicidade por agendamento e tipo', async () => {
 const consultas = []
 const executor = async (sql, parametros) => {
 consultas.push({ sql, parametros })
 return { rows: [], rowCount: 2 }
 }
 await sincronizarLembretesAgendamento('agendamento-1', { executor, agora: AGORA })
 assert.match(consultas[0].sql, /lembrete_1_hora/)
 assert.match(consultas[0].sql, /lembrete_10_minutos/)
 assert.match(consultas[0].sql, /ON CONFLICT \(agendamento_id, tipo\)/)
 assert.match(consultas[0].sql, /agendamento_nao_confirmado/)
 assert.deepEqual(consultas[0].parametros, ['agendamento-1', AGORA.toISOString()])
 })

 it('migration 011 é idempotente, com RLS e backfill só de futuros', () => {
 const sql = readFileSync(
 new URL('../src/database/migrations/011_lembretes_push_agendamento.sql', import.meta.url),
 'utf8',
 )
 assert.match(sql, /CREATE TABLE IF NOT EXISTS lembretes_push_agendamento/)
 assert.match(sql, /UNIQUE \(agendamento_id, tipo\)/)
 assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
 assert.match(sql, /a\.status = 'confirmado'/)
 assert.match(sql, /ON CONFLICT \(agendamento_id, tipo\) DO NOTHING/)
 const comandos = sql.replace(/--.*$/gm, '')
 assert.doesNotMatch(comandos, /DROP TABLE|TRUNCATE/i)
 })
})

describe('processamento dos lembretes devidos', () => {
 it('sem push ativo apenas ignora, sem enviar e sem erro', async () => {
 const { executor, finalizacoes } = executorProcessamento([linhaLembrete()])
 let envios = 0
 const resumo = await processarLembretesPush({
 agora: AGORA,
 executor,
 configurado: () => true,
 buscarInscricoes: async () => [],
 enviar: async () => { envios += 1; return [] },
 })
 assert.equal(envios, 0)
 assert.equal(resumo.ignoradas, 1)
 assert.equal(finalizacoes[0][1], 'ignorada')
 assert.equal(finalizacoes[0][2], 'sem_push_ativo')
 })

 it('entrega para o cliente certo e marca enviada', async () => {
 const { executor, finalizacoes } = executorProcessamento([linhaLembrete()])
 let telefoneBuscado
 let notificacaoEnviada
 const resumo = await processarLembretesPush({
 agora: AGORA,
 executor,
 configurado: () => true,
 buscarInscricoes: async (telefone) => {
 telefoneBuscado = telefone
 return [{ id: 'aparelho-1' }]
 },
 enviar: async (_inscricoes, notificacao) => {
 notificacaoEnviada = notificacao
 return [{ entregue: true, expirada: false, transitorio: false }]
 },
 })
 assert.equal(telefoneBuscado, '31999999999')
 assert.equal(notificacaoEnviada.evento, 'lembrete_1_hora')
 assert.equal(notificacaoEnviada.tentativasEnvio, 1)
 assert.equal(resumo.enviadas, 1)
 assert.equal(finalizacoes[0][1], 'enviada')
 })

 it('agendamento cancelado não envia e cancela o lembrete', async () => {
 const { executor, finalizacoes } = executorProcessamento([
 linhaLembrete({ agendamento_status: 'cancelado' }),
 ])
 const resumo = await processarLembretesPush({
 agora: AGORA,
 executor,
 configurado: () => true,
 buscarInscricoes: async () => { throw new Error('não deveria buscar') },
 enviar: async () => { throw new Error('não deveria enviar') },
 })
 assert.equal(resumo.canceladas, 1)
 assert.equal(finalizacoes[0][1], 'cancelada')
 })

 it('inscrições expiradas viram ignorada, sem retry', async () => {
 const { executor, finalizacoes } = executorProcessamento([linhaLembrete()])
 const resumo = await processarLembretesPush({
 agora: AGORA,
 executor,
 configurado: () => true,
 buscarInscricoes: async () => [{ id: 'aparelho-1' }],
 enviar: async () => [{ entregue: false, expirada: true, transitorio: false, status: 410 }],
 })
 assert.equal(resumo.ignoradas, 1)
 assert.equal(finalizacoes[0][2], 'inscricoes_expiradas')
 })

 it('falha transitória reagenda com espera e não marca falha final', async () => {
 const { executor, finalizacoes } = executorProcessamento([linhaLembrete()])
 const resumo = await processarLembretesPush({
 agora: AGORA,
 executor,
 configurado: () => true,
 buscarInscricoes: async () => [{ id: 'aparelho-1' }],
 enviar: async () => [{ entregue: false, expirada: false, transitorio: true, status: 503 }],
 })
 assert.equal(resumo.reagendadas, 1)
 assert.equal(finalizacoes[0][1], 'pendente')
 assert.equal(finalizacoes[0][4], '2026-12-31T15:01:00.000Z')
 })

 it('lembrete de 1 hora atrasado não duplica o reforço de 10 minutos', async () => {
 const { executor, finalizacoes } = executorProcessamento([linhaLembrete()])
 const resumo = await processarLembretesPush({
 agora: new Date('2026-12-31T15:50:00.000Z'),
 executor,
 configurado: () => true,
 buscarInscricoes: async () => { throw new Error('não deveria buscar') },
 enviar: async () => { throw new Error('não deveria enviar') },
 })
 assert.equal(resumo.ignoradas, 1)
 assert.equal(finalizacoes[0][2], 'substituido_pelo_reforco')
 })

 it('reivindicação é atômica e recupera processando expirado', async () => {
 const { executor, consultas } = executorProcessamento([])
 await processarLembretesPush({
 agora: AGORA,
 executor,
 configurado: () => true,
 buscarInscricoes: async () => [],
 enviar: async () => [],
 })
 const reivindicacao = consultas.find(({ sql }) => sql.includes('WITH devidos AS'))
 assert.match(reivindicacao.sql, /FOR UPDATE OF l SKIP LOCKED/)
 assert.match(reivindicacao.sql, /processando_desde <=/)
 assert.match(reivindicacao.sql, /tentativas = l\.tentativas \+ 1/)
 })
})

describe('endpoint interno do cron', () => {
 it('só aceita o segredo exato no Bearer', () => {
 const segredo = 'segredo-de-teste-com-mais-de-32-caracteres'
 assert.equal(segredoCronValido(`Bearer ${segredo}`, segredo), true)
 assert.equal(segredoCronValido('Bearer errado', segredo), false)
 assert.equal(segredoCronValido(segredo, segredo), false)
 assert.equal(segredoCronValido(`Bearer ${segredo}`, undefined), false)
 })

 it('service worker do cliente lê title/body enviados pela API', () => {
 const sw = readFileSync(new URL('../../frontend/app/public/sw.js', import.meta.url), 'utf8')
 assert.match(sw, /dados\.title \|\| dados\.titulo/)
 assert.match(sw, /dados\.body \|\| dados\.corpo/)
 })
})
