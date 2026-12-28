/**
 * Camada de acesso à API pública da barbearia.
 *
 * A base é configurável por VITE_API_URL (ver .env.example); sem a
 * variável, aponta para o backend local de desenvolvimento.
 * Erros da API chegam no formato { erro: { codigo, mensagem } } e são
 * convertidos em ErroApi, para a tela exibir a mensagem do servidor.
 */

import { notificarFalhaDeRede } from './saudeBackend'

const URL_BASE = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '')

export class ErroApi extends Error {
  readonly status: number
  readonly codigo?: string

  constructor(mensagem: string, status: number, codigo?: string) {
    super(mensagem)
    this.name = 'ErroApi'
    this.status = status
    this.codigo = codigo
  }
}

export interface PeriodoFuncionamento {
  abre: string // HH:mm
  fecha: string // HH:mm
}

export interface HorarioFuncionamento {
  diaSemana: number // 0 = domingo ... 6 = sábado
  periodos: PeriodoFuncionamento[]
}

export interface Loja {
  nome: string
  slogan: string
  telefone: string
  whatsapp: string
  instagram: string
  endereco: string
  abertaAgora: boolean
  horarios: HorarioFuncionamento[]
}

export interface AvisoCliente {
  id: string
  titulo: string
  descricao: string
  modoExibicao: 'periodo' | 'dias_especificos'
  dataInicio: string | null
  dataFim: string | null
  datasEspecificas: string[]
  ativo: boolean
  atualizadoEm: string
}

export interface Barbeiro {
  id: string
  nome: string
  especialidade?: string
  fotoUrl?: string
}

export interface Servico {
  id: string
  nome: string
  descricao?: string
  precoCentavos: number
  preco: number
  duracaoMinutos: number
  imagemUrl?: string
}

export interface HorarioDisponibilidade {
  hora: string // HH:mm
  disponivel: boolean
}

export interface Disponibilidade {
  data: string // AAAA-MM-DD
  duracaoMinutos: number
  horarios: HorarioDisponibilidade[]
  motivo?: string | null
}

export type StatusAgendamento = 'confirmado' | 'concluido' | 'cancelado' | 'faltou'

export interface Agendamento {
  id: string
  barbeiroId: string
  barbeiroNome: string
  servicoId: string
  servicoNome: string
  clienteNome: string
  clienteTelefone: string
  data: string // AAAA-MM-DD
  hora: string // HH:mm
  inicio: string // ISO
  fim: string // ISO
  precoCentavos: number
  preco: number
  status: StatusAgendamento
  // Autor gravado pelo servidor; null em cancelamentos antigos,
  // anteriores ao registro de quem cancelou.
  canceladoPor: 'profissional' | 'cliente' | null
  canceladoPorNome: string | null
  canceladoEm: string | null
  observacoes?: string
  criadoEm: string // ISO
}

export interface NovoAgendamento {
  barbeiroId: string
  servicoId: string
  data: string // AAAA-MM-DD
  hora: string // HH:mm
  clienteNome: string
  clienteTelefone: string
  observacoes?: string
}

// Cache curto + coalescência de GETs idênticos: navegar entre telas
// ou clicar rápido em várias datas não dispara uma enxurrada de
// requisições iguais para a API (e, atrás dela, para o banco).
// Dados estáveis (loja/catálogo) valem 60s; disponibilidade, 5s;
// agendamentos do cliente só coalescem chamadas simultâneas.
const cacheLeituras = new Map<string, { valor: unknown; expiraEm: number }>()
const leiturasEmAndamento = new Map<string, Promise<unknown>>()

async function requisitarComCache<T>(chave: string, ttlMs: number, buscar: () => Promise<T>): Promise<T> {
  const entrada = cacheLeituras.get(chave)
  if (entrada && entrada.expiraEm > Date.now()) return entrada.valor as T
  const pendente = leiturasEmAndamento.get(chave)
  if (pendente) return pendente as Promise<T>
  const promessa = buscar()
    .then((valor) => {
      if (ttlMs > 0) cacheLeituras.set(chave, { valor, expiraEm: Date.now() + ttlMs })
      return valor
    })
    .finally(() => leiturasEmAndamento.delete(chave))
  leiturasEmAndamento.set(chave, promessa)
  return promessa
}

function invalidarCache(prefixo: string): void {
  for (const chave of cacheLeituras.keys()) {
    if (chave.startsWith(prefixo)) cacheLeituras.delete(chave)
  }
}

/** Invalida o cache da loja, forçando busca fresca na próxima chamada */
export function invalidarCacheLoja(): void {
  invalidarCache('loja')
}

async function requisitar<T>(caminho: string, opcoes?: RequestInit): Promise<T> {
  let resposta: Response
  try {
    resposta = await fetch(`${URL_BASE}${caminho}`, {
      ...opcoes,
      headers: {
        ...(opcoes?.body ? { 'Content-Type': 'application/json' } : {}),
        ...opcoes?.headers,
      },
    })
  } catch {
    // Backend caiu durante o uso: a tela de carregamento
    // reaparece imediatamente e volta a consultar /health.
    notificarFalhaDeRede()
    throw new ErroApi('Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.', 0)
  }

  const corpo = (await resposta.json().catch(() => null)) as
    | { erro?: { codigo?: string; mensagem?: string } }
    | null

  if (!resposta.ok) {
    if (resposta.status >= 502) notificarFalhaDeRede()
    throw new ErroApi(
      corpo?.erro?.mensagem ?? 'Algo deu errado. Tente novamente em instantes.',
      resposta.status,
      corpo?.erro?.codigo,
    )
  }

  return corpo as T
}

/** Dados da loja: nome, contatos, se está aberta agora e horários da semana. */
export function buscarLoja(): Promise<Loja> {
  // Cache curto de 5s para refletir mudanças de toggles rapidamente
  return requisitarComCache('loja', 5_000, () => requisitar<Loja>('/api/publico/loja'))
}

export function buscarBarbeiros(): Promise<Barbeiro[]> {
  return requisitarComCache('barbeiros', 60_000, async () => {
    const { barbeiros } = await requisitar<{ barbeiros: Barbeiro[] }>('/api/publico/barbeiros')
    return barbeiros
  })
}

export function buscarServicos(): Promise<Servico[]> {
  return requisitarComCache('servicos', 60_000, async () => {
    const { servicos } = await requisitar<{ servicos: Servico[] }>('/api/publico/servicos')
    return servicos
  })
}

/** Grade de horários do dia, já marcando ocupados e horários passados. */
export function buscarDisponibilidade(
  barbeiroId: string,
  servicoId: string,
  data: string,
): Promise<Disponibilidade> {
  const parametros = new URLSearchParams({ barbeiroId, servicoId, data })
  return requisitarComCache(`disponibilidade:${barbeiroId}:${servicoId}:${data}`, 5_000, () =>
    requisitar<Disponibilidade>(`/api/publico/disponibilidade?${parametros}`),
  )
}

/** Avisos ativos e vigentes hoje, para o modal de abertura. */
export function buscarAvisos(): Promise<AvisoCliente[]> {
  // Sem cache de prazo: aviso novo/desativado aparece na próxima
  // abertura. Chamadas simultâneas ainda são coalescidas.
  return requisitarComCache('avisos', 0, async () => {
    const { avisos } = await requisitar<{ avisos: AvisoCliente[] }>('/api/publico/avisos')
    return avisos
  })
}

/** Cria o agendamento; horário ocupado volta como ErroApi com status 409. */
export async function criarAgendamento(dados: NovoAgendamento): Promise<Agendamento> {
  try {
    const { agendamento } = await requisitar<{ agendamento: Agendamento }>('/api/publico/agendamentos', {
      method: 'POST',
      body: JSON.stringify(dados),
    })
    return agendamento
  } finally {
    // A grade mudou (ou o horário foi ocupado por outro cliente):
    // a próxima consulta de disponibilidade busca dados frescos.
    invalidarCache('disponibilidade:')
  }
}

/** Agendamentos do cliente pelo telefone, mais recentes primeiro. */
export function buscarAgendamentos(telefone: string): Promise<Agendamento[]> {
  // Sem cache de prazo (dado pessoal e mutável), só coalescência de
  // chamadas simultâneas idênticas (Home + Meus agendamentos).
  return requisitarComCache(`agendamentos:${telefone}`, 0, async () => {
    const parametros = new URLSearchParams({ telefone })
    const { agendamentos } = await requisitar<{ agendamentos: Agendamento[] }>(
      `/api/publico/agendamentos?${parametros}`,
    )
    return agendamentos
  })
}

export async function cancelarAgendamento(id: string, telefone: string): Promise<Agendamento> {
  try {
    const { agendamento } = await requisitar<{ agendamento: Agendamento }>(
      `/api/publico/agendamentos/${encodeURIComponent(id)}/cancelar`,
      { method: 'PATCH', body: JSON.stringify({ telefone }) },
    )
    return agendamento
  } finally {
    invalidarCache('disponibilidade:')
  }
}

// --- Notificações push --------------------------------------------------

export interface InscricaoPush {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** Chave pública VAPID do servidor (null se o push não estiver configurado). */
export function buscarChavePublicaPush(): Promise<{
  configurado: boolean
  chavePublica: string | null
}> {
  return requisitar('/api/publico/notificacoes-push/chave-publica')
}

export function registrarInscricaoPush(
  telefone: string,
  inscricao: InscricaoPush,
): Promise<{ inscrito: boolean; configurado: boolean }> {
  return requisitar('/api/publico/notificacoes-push/inscricoes', {
    method: 'POST',
    body: JSON.stringify({ telefone, inscricao }),
  })
}

export function consultarInscricaoPush(
  telefone: string,
  endpoint: string,
): Promise<{ inscrito: boolean; configurado: boolean }> {
  return requisitar('/api/publico/notificacoes-push/inscricoes/status', {
    method: 'POST',
    body: JSON.stringify({ telefone, endpoint }),
  })
}

export function removerInscricaoPush(
  telefone: string,
  endpoint: string,
): Promise<{ removida: boolean }> {
  return requisitar('/api/publico/notificacoes-push/inscricoes', {
    method: 'DELETE',
    body: JSON.stringify({ telefone, endpoint }),
  })
}
