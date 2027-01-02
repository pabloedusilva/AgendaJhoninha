/**
 * Camada de API do painel administrativo.
 *
 * - Base vem de VITE_API_URL (ex.: http://localhost:3000). Sem a variável,
 *   as chamadas são relativas à origem atual.
 * - O access token vive SOMENTE em memória (variável deste módulo);
 *   nunca é gravado em localStorage/sessionStorage.
 * - O refresh token é um cookie httpOnly do backend, por isso toda
 *   chamada usa credentials: 'include'.
 * - Em 401 numa chamada autenticada, tenta renovar a sessão uma única
 *   vez (POST /autenticacao/renovar) e repete a chamada original.
 * - Erros do backend têm o formato { erro: { codigo, mensagem } } e são
 *   expostos como ErroApi com a mensagem pronta para exibição.
 */
import type { Booking } from '../types/bookings'
import { notificarFalhaDeRede } from './saudeBackend'

const BASE_API = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

// ---------------------------------------------------------------------------
// Tipos da API (mesmos nomes de campos que o backend devolve)
// ---------------------------------------------------------------------------

export interface Administrador {
  id: string
  usuario: string
  papel: string
}

export interface Sessao {
  accessToken: string
  administrador: Administrador
}

export type StatusAgendamentoApi = 'confirmado' | 'concluido' | 'cancelado' | 'faltou'

export interface AgendamentoApi {
  id: string
  barbeiroId: string
  barbeiroNome: string
  servicoId: string
  servicoNome: string
  clienteNome: string
  clienteTelefone: string
  data: string // AAAA-MM-DD
  hora: string // HH:MM
  inicio: string
  fim: string
  precoCentavos: number
  preco: number
  status: StatusAgendamentoApi
  // Autor gravado pelo servidor; null em cancelamentos antigos,
  // anteriores ao registro de quem cancelou.
  canceladoPor: 'profissional' | 'cliente' | null
  canceladoPorNome: string | null
  canceladoEm: string | null
  observacoes?: string
  criadoEm: string
}

export interface NovoAgendamento {
  barbeiroId: string
  servicoId: string
  data: string
  hora: string
  clienteNome: string
  clienteTelefone: string
  observacoes?: string
}

export interface FiltrosAgendamentos {
  data?: string
  status?: StatusAgendamentoApi
  barbeiroId?: string
  limite?: number
  deslocamento?: number
}

export interface BarbeiroApi {
  id: string
  nome: string
  especialidade?: string
  fotoUrl?: string
  // enviada = arquivo do aparelho no banco; externa = URL antiga;
  // sem-imagem = tela mostra a imagem padrão do profissional.
  fotoOrigem?: 'enviada' | 'externa' | 'sem-imagem'
  ativo: boolean
}

export interface DadosBarbeiro {
  nome: string
  especialidade?: string
  // null limpa a foto (opção "sem imagem" do modal).
  fotoUrl?: string | null
  ordem?: number
  ativo?: boolean
}

export interface ServicoApi {
  id: string
  nome: string
  descricao?: string
  precoCentavos: number
  preco: number
  duracaoMinutos: number
  imagemUrl?: string
  ativo: boolean
}

export interface DadosServico {
  nome: string
  descricao?: string
  precoCentavos: number
  duracaoMinutos: number
  imagemUrl?: string
  ordem?: number
  ativo?: boolean
}

export interface PeriodoFuncionamento {
  diaSemana: number // 0 = domingo ... 6 = sábado
  abre: string // HH:MM
  fecha: string // HH:MM
}

export interface BloqueioApi {
  id: string
  barbeiroId?: string
  barbeiroNome?: string
  inicio: string
  fim: string
  /** Compatibilidade: primeiro dia local do bloqueio. */
  data: string
  dataInicio: string
  /** Data local do instante final; em dia inteiro, é o dia seguinte. */
  dataFim: string
  ultimoDiaBloqueado: string
  horaInicio: string
  horaFim: string
  periodo: boolean
  diaInteiro: boolean
  quantidadeDias: number
  motivo?: string
}

export interface NovoBloqueio {
  barbeiroId?: string
  /** Formato antigo de um dia; a tela nova usa dataInicio/dataFim. */
  data?: string
  dataInicio?: string
  dataFim?: string
  horaInicio: string
  horaFim: string
  motivo?: string
  confirmarConflitos?: boolean
}

export interface PerfilApi {
  nome: string
  slogan: string
  telefone: string
  whatsapp: string
  instagram: string
  instagramAtivo?: boolean
  whatsappAtivo?: boolean
  endereco: string
}

export interface NotificacaoApi {
  id: string
  tipo: string
  titulo: string
  mensagem: string
  agendamentoId?: string
  lida: boolean
  criadoEm: string
}

export interface AvisoApi {
  id: string
  titulo: string
  descricao: string
  modoExibicao: 'periodo' | 'dias_especificos'
  dataInicio: string | null
  dataFim: string | null
  datasEspecificas: string[]
  ativo: boolean
  criadoEm: string
  atualizadoEm: string
}

export interface DadosAviso {
  titulo: string
  descricao: string
  modoExibicao: 'periodo' | 'dias_especificos'
  dataInicio: string | null
  dataFim: string | null
  datasEspecificas: string[]
  ativo: boolean
}

export interface EstatisticasApi {
  hojeConfirmados: number
  hojeConcluidos: number
  mesConcluidos: number
  mesReceitaCentavos: number
  proximos: number
}

export interface ResumoRelatorioApi {
  total: number
  confirmados: number
  concluidos: number
  cancelados: number
  faltas: number
  receitaEstimadaCentavos: number
  ticketMedioCentavos: number
  taxaFalta: number
  taxaCancelamento: number
  minutosOcupados: number
}

export interface RelatorioApi {
  periodo: {
    dataInicio: string
    dataFim: string
    dias: number
    anterior: {
      dataInicio: string
      dataFim: string
      dias: number
    }
  }
  resumo: ResumoRelatorioApi & {
    comparacao: {
      total: number | null
      concluidos: number | null
      receitaEstimadaCentavos: number | null
      ticketMedioCentavos: number | null
      faltas: number | null
    }
    anterior: ResumoRelatorioApi
  }
  ocupacao: {
    minutosFuncionamento: number
    minutosBloqueados: number
    minutosDisponiveis: number
    minutosOcupados: number
    minutosLivres: number
    taxa: number | null
  }
  porDia: Array<{
    data: string
    total: number
    concluidos: number
    cancelados: number
    faltas: number
    receitaEstimadaCentavos: number
  }>
  servicos: Array<{
    id: string
    nome: string
    quantidade: number
    receitaEstimadaCentavos: number
    minutos: number
    participacaoReceita: number
  }>
  horarios: Array<{
    hora: string
    agendamentos: number
    concluidos: number
    faltas: number
  }>
  diasSemana: Array<{
    diaSemana: number
    agendamentos: number
    concluidos: number
    faltas: number
    receitaEstimadaCentavos: number
  }>
  clientes: {
    novos: number
    voltaram: number
    maisAgendam: Array<{
      nome: string
      agendamentos: number
      concluidos: number
      faltas: number
      receitaEstimadaCentavos: number
      ultimaData: string | null
    }>
    maisFaltam: Array<{
      nome: string
      faltas: number
      concluidos: number
      ultimaFalta: string | null
    }>
    sumidos: {
      apos30Dias: number
      apos45Dias: number
      apos60Dias: number
      lista: Array<{
        nome: string
        ultimaVisita: string | null
        diasSemVoltar: number
        concluidos: number
      }>
    }
  }
  geradoEm: string
}

// ---------------------------------------------------------------------------
// Erro tipado
// ---------------------------------------------------------------------------

export class ErroApi extends Error {
  readonly status: number
  readonly codigo: string

  constructor(status: number, codigo: string, mensagem: string) {
    super(mensagem)
    this.name = 'ErroApi'
    this.status = status
    this.codigo = codigo
  }
}

/** Mensagem amigável de qualquer erro (da API ou inesperado). */
export function mensagemDeErro(erro: unknown, padrao = 'Algo deu errado. Tente novamente.'): string {
  if (erro instanceof ErroApi) return erro.message
  if (erro instanceof Error && erro.message) return erro.message
  return padrao
}

// ---------------------------------------------------------------------------
// Access token em memória + aviso de sessão expirada
// ---------------------------------------------------------------------------

let accessToken: string | null = null
const ouvintesSessaoExpirada = new Set<() => void>()

export function definirAccessToken(token: string | null): void {
  accessToken = token
}

export function obterAccessToken(): string | null {
  return accessToken
}

/** Registra um ouvinte chamado quando a sessão não pode mais ser renovada. */
export function aoExpirarSessao(ouvinte: () => void): () => void {
  ouvintesSessaoExpirada.add(ouvinte)
  return () => ouvintesSessaoExpirada.delete(ouvinte)
}

function notificarSessaoExpirada(): void {
  accessToken = null
  ouvintesSessaoExpirada.forEach((ouvinte) => ouvinte())
}

// ---------------------------------------------------------------------------
// Núcleo HTTP
// ---------------------------------------------------------------------------

interface OpcoesRequisicao {
  metodo?: string
  corpo?: unknown
  /** Arquivo binário enviado direto no corpo (upload da foto). */
  corpoBinario?: Blob
  /** Envia o Bearer token (padrão: true). Login/renovar/logout não enviam. */
  autenticado?: boolean
  /** Permite a tentativa única de renovação em 401 (padrão: true). */
  tentarRenovar?: boolean
}

async function executar<T>(caminho: string, opcoes: OpcoesRequisicao): Promise<T> {
  const cabecalhos: Record<string, string> = {}
  if (opcoes.corpo !== undefined) cabecalhos['Content-Type'] = 'application/json'
  if (opcoes.corpoBinario) {
    cabecalhos['Content-Type'] = opcoes.corpoBinario.type || 'application/octet-stream'
  }
  if (opcoes.autenticado !== false && accessToken) {
    cabecalhos.Authorization = `Bearer ${accessToken}`
  }

  let resposta: Response
  try {
    resposta = await fetch(`${BASE_API}${caminho}`, {
      method: opcoes.metodo ?? 'GET',
      headers: cabecalhos,
      credentials: 'include',
      body:
        opcoes.corpoBinario ??
        (opcoes.corpo !== undefined ? JSON.stringify(opcoes.corpo) : undefined),
    })
  } catch {
    // Backend caiu durante o uso: a tela de carregamento
    // reaparece imediatamente e volta a consultar /health.
    notificarFalhaDeRede()
    throw new ErroApi(
      0,
      'rede',
      'Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.',
    )
  }

  if (resposta.status === 204) return undefined as T

  const dados: unknown = await resposta.json().catch(() => null)

  if (!resposta.ok) {
    if (resposta.status >= 502) notificarFalhaDeRede()
    const erro = (dados as { erro?: { codigo?: string; mensagem?: string } } | null)?.erro
    throw new ErroApi(
      resposta.status,
      erro?.codigo ?? 'erro_desconhecido',
      erro?.mensagem ?? 'Algo deu errado no servidor. Tente novamente.',
    )
  }

  return dados as T
}

let renovacaoEmAndamento: Promise<Sessao> | null = null

// Cache curto + coalescência de GETs idênticos: navegar entre telas
// do painel não refaz as mesmas chamadas, e rajadas simultâneas
// (abertura do painel, StrictMode em dev) viram uma requisição só.
// Qualquer escrita limpa o cache, então o painel nunca mostra dado
// velho do que ele mesmo alterou.
const cacheLeituras = new Map<string, { valor: unknown; expiraEm: number }>()
const leiturasEmAndamento = new Map<string, Promise<unknown>>()

function ttlDaLeitura(caminho: string): number {
  if (/^\/api\/admin\/(barbeiros|servicos|perfil|bloqueios|avisos)(\/|\?|$)/.test(caminho)) return 30_000
  if (caminho.startsWith('/api/admin/estatisticas')) return 15_000
  return 0 // agendamentos/notificações: só coalescência, sem prazo
}

async function requisicao<T>(caminho: string, opcoes: OpcoesRequisicao = {}): Promise<T> {
  const metodo = opcoes.metodo ?? 'GET'
  if (metodo !== 'GET') {
    cacheLeituras.clear()
    return requisicaoSemCache<T>(caminho, opcoes)
  }
  const entrada = cacheLeituras.get(caminho)
  if (entrada && entrada.expiraEm > Date.now()) return entrada.valor as T
  const pendente = leiturasEmAndamento.get(caminho)
  if (pendente) return pendente as Promise<T>
  const promessa = requisicaoSemCache<T>(caminho, opcoes)
    .then((valor) => {
      const ttl = ttlDaLeitura(caminho)
      if (ttl > 0) cacheLeituras.set(caminho, { valor, expiraEm: Date.now() + ttl })
      return valor
    })
    .finally(() => leiturasEmAndamento.delete(caminho))
  leiturasEmAndamento.set(caminho, promessa)
  return promessa
}

async function requisicaoSemCache<T>(caminho: string, opcoes: OpcoesRequisicao = {}): Promise<T> {
  // Se uma renovação de sessão já está em andamento, aguarda ela em
  // vez de disparar com o token vencido e gerar 401 + repetição.
  if (opcoes.autenticado !== false && renovacaoEmAndamento) {
    await renovacaoEmAndamento.catch(() => undefined)
  }
  try {
    return await executar<T>(caminho, opcoes)
  } catch (erro) {
    // 401 de senha atual incorreta NÃO é sessão expirada: não
    // tenta renovar nem desloga, só mostra o erro aprovado.
    const podeRenovar =
      erro instanceof ErroApi &&
      erro.status === 401 &&
      erro.codigo !== 'senha_atual_incorreta' &&
      !caminho.startsWith('/api/admin/autenticacao/') &&
      opcoes.autenticado !== false &&
      opcoes.tentarRenovar !== false
    if (!podeRenovar) throw erro

    // Uma única tentativa de renovação via cookie httpOnly; depois repete.
    try {
      await renovarSessao()
    } catch (erroRenovacao) {
      // Só desloga com 401 definitivo da renovação (sessão
      // inválida, expirada ou revogada). Falha transitória de
      // rede/servidor não encerra a sessão salva no navegador.
      if (erroRenovacao instanceof ErroApi && erroRenovacao.status === 401) {
        notificarSessaoExpirada()
      }
      throw erro
    }
    return executar<T>(caminho, { ...opcoes, tentarRenovar: false })
  }
}

// ---------------------------------------------------------------------------
// Autenticação
// ---------------------------------------------------------------------------

// Somente o nome de usuário pode ser lembrado no navegador, para
// preencher o campo de login. A senha NUNCA é salva em
// localStorage: quem guarda a autenticação é o cookie httpOnly
// de refresh, inacessível ao JavaScript.
const CHAVE_USUARIO_LEMBRADO = 'agenda_admin_usuario_lembrado'

export function obterUsuarioLembrado(): string {
  try {
    return localStorage.getItem(CHAVE_USUARIO_LEMBRADO) ?? ''
  } catch {
    return ''
  }
}

export function lembrarUsuario(usuario: string | null): void {
  try {
    if (usuario) localStorage.setItem(CHAVE_USUARIO_LEMBRADO, usuario)
    else localStorage.removeItem(CHAVE_USUARIO_LEMBRADO)
  } catch {
    // Navegador sem armazenamento: apenas não lembra.
  }
}

export async function entrar(
  usuario: string,
  senha: string,
  manterConectado = false,
): Promise<Sessao> {
  const sessao = await executar<Sessao>('/api/admin/autenticacao/login', {
    metodo: 'POST',
    corpo: { usuario, senha, manterConectado },
    autenticado: false,
  })
  accessToken = sessao.accessToken
  lembrarUsuario(manterConectado ? sessao.administrador.usuario : null)
  return sessao
}

/** Renova a sessão pelo cookie de refresh. Chamadas simultâneas compartilham a mesma requisição. */
export function renovarSessao(): Promise<Sessao> {
  if (!renovacaoEmAndamento) {
    renovacaoEmAndamento = executar<Sessao>('/api/admin/autenticacao/renovar', {
      metodo: 'POST',
      autenticado: false,
    })
      .then((sessao) => {
        accessToken = sessao.accessToken
        return sessao
      })
      .finally(() => {
        renovacaoEmAndamento = null
      })
  }
  return renovacaoEmAndamento
}

export async function sairDaApi(): Promise<void> {
  try {
    await executar<void>('/api/admin/autenticacao/logout', {
      metodo: 'POST',
      autenticado: false,
    })
  } finally {
    accessToken = null
  }
}

export async function obterAdministradorAtual(): Promise<Administrador> {
  const { administrador } = await requisicao<{ administrador: Administrador }>(
    '/api/admin/autenticacao/eu',
  )
  return administrador
}

/**
 * Troca a senha mantendo a sessão atual: o backend revoga as
 * outras sessões, rotaciona o cookie desta e devolve access
 * token novo. Senha atual errada só retorna o erro, sem deslogar.
 */
export async function trocarSenha(senhaAtual: string, novaSenha: string): Promise<Sessao> {
  const sessao = await requisicao<Sessao>('/api/admin/autenticacao/senha', {
    metodo: 'PUT',
    corpo: { senhaAtual, novaSenha },
    tentarRenovar: false,
  })
  accessToken = sessao.accessToken
  return sessao
}

/** Troca o nome de usuário mantendo a sessão atual, como na senha. */
export async function trocarUsuario(novoUsuario: string, senhaAtual: string): Promise<Sessao> {
  const sessao = await requisicao<Sessao>('/api/admin/autenticacao/usuario', {
    metodo: 'PUT',
    corpo: { novoUsuario, senhaAtual },
    tentarRenovar: false,
  })
  accessToken = sessao.accessToken
  if (obterUsuarioLembrado()) lembrarUsuario(sessao.administrador.usuario)
  return sessao
}

// ---------------------------------------------------------------------------
// Agendamentos
// ---------------------------------------------------------------------------

export async function listarAgendamentos(
  filtros: FiltrosAgendamentos = {},
): Promise<AgendamentoApi[]> {
  const parametros = new URLSearchParams()
  if (filtros.data) parametros.set('data', filtros.data)
  if (filtros.status) parametros.set('status', filtros.status)
  if (filtros.barbeiroId) parametros.set('barbeiroId', filtros.barbeiroId)
  if (filtros.limite !== undefined) parametros.set('limite', String(filtros.limite))
  if (filtros.deslocamento !== undefined) {
    parametros.set('deslocamento', String(filtros.deslocamento))
  }
  const consulta = parametros.toString()
  const { agendamentos } = await requisicao<{ agendamentos: AgendamentoApi[] }>(
    `/api/admin/agendamentos${consulta ? `?${consulta}` : ''}`,
  )
  return agendamentos
}

/** Busca todos os agendamentos (paginando de 500 em 500), para o histórico. */
export async function listarTodosAgendamentos(): Promise<AgendamentoApi[]> {
  const todos: AgendamentoApi[] = []
  const limite = 500
  for (let deslocamento = 0; ; deslocamento += limite) {
    const pagina = await listarAgendamentos({ limite, deslocamento })
    todos.push(...pagina)
    if (pagina.length < limite) return todos
  }
}

export async function criarAgendamento(dados: NovoAgendamento): Promise<AgendamentoApi> {
  const { agendamento } = await requisicao<{ agendamento: AgendamentoApi }>(
    '/api/admin/agendamentos',
    { metodo: 'POST', corpo: dados },
  )
  return agendamento
}

export async function obterAgendamento(id: string): Promise<AgendamentoApi> {
  const { agendamento } = await requisicao<{ agendamento: AgendamentoApi }>(
    `/api/admin/agendamentos/${id}`,
  )
  return agendamento
}

export async function alterarStatusAgendamento(
  id: string,
  status: StatusAgendamentoApi,
): Promise<AgendamentoApi> {
  const { agendamento } = await requisicao<{ agendamento: AgendamentoApi }>(
    `/api/admin/agendamentos/${id}/status`,
    { metodo: 'PATCH', corpo: { status } },
  )
  return agendamento
}

// ---------------------------------------------------------------------------
// Barbeiros e serviços
// ---------------------------------------------------------------------------

export async function listarBarbeiros(): Promise<BarbeiroApi[]> {
  const { barbeiros } = await requisicao<{ barbeiros: BarbeiroApi[] }>('/api/admin/barbeiros')
  return barbeiros
}

export async function criarBarbeiro(dados: DadosBarbeiro): Promise<BarbeiroApi> {
  const { barbeiro } = await requisicao<{ barbeiro: BarbeiroApi }>('/api/admin/barbeiros', {
    metodo: 'POST',
    corpo: dados,
  })
  return barbeiro
}

export async function atualizarBarbeiro(
  id: string,
  dados: Partial<DadosBarbeiro>,
): Promise<BarbeiroApi> {
  const { barbeiro } = await requisicao<{ barbeiro: BarbeiroApi }>(`/api/admin/barbeiros/${id}`, {
    metodo: 'PATCH',
    corpo: dados,
  })
  return barbeiro
}

/** DELETE no backend apenas desativa o barbeiro. */
export async function desativarBarbeiro(id: string): Promise<BarbeiroApi> {
  const { barbeiro } = await requisicao<{ barbeiro: BarbeiroApi }>(`/api/admin/barbeiros/${id}`, {
    metodo: 'DELETE',
  })
  return barbeiro
}

/**
 * Envia a foto escolhida no aparelho. O arquivo vai binário direto
 * no corpo (sem nome de arquivo): o backend confere o tipo real,
 * reprocessa em WebP limitado e grava no banco substituindo a foto
 * anterior do mesmo profissional.
 */
export async function enviarFotoBarbeiro(
  id: string,
  arquivo: File,
): Promise<{ fotoUrl: string; tamanhoBytes: number }> {
  const { foto } = await requisicao<{
    foto: { fotoUrl: string; tamanhoBytes: number }
  }>(`/api/admin/barbeiros/${id}/foto`, { metodo: 'PUT', corpoBinario: arquivo })
  return foto
}

/** Opção "sem imagem": apaga a foto enviada e a URL antiga. */
export async function removerFotoBarbeiro(id: string): Promise<void> {
  await requisicao<void>(`/api/admin/barbeiros/${id}/foto`, { metodo: 'DELETE' })
}

export async function listarServicos(): Promise<ServicoApi[]> {
  const { servicos } = await requisicao<{ servicos: ServicoApi[] }>('/api/admin/servicos')
  return servicos
}

export async function criarServico(dados: DadosServico): Promise<ServicoApi> {
  const { servico } = await requisicao<{ servico: ServicoApi }>('/api/admin/servicos', {
    metodo: 'POST',
    corpo: dados,
  })
  return servico
}

export async function atualizarServico(
  id: string,
  dados: Partial<DadosServico>,
): Promise<ServicoApi> {
  const { servico } = await requisicao<{ servico: ServicoApi }>(`/api/admin/servicos/${id}`, {
    metodo: 'PATCH',
    corpo: dados,
  })
  return servico
}

/** DELETE no backend apenas desativa o serviço. */
export async function desativarServico(id: string): Promise<ServicoApi> {
  const { servico } = await requisicao<{ servico: ServicoApi }>(`/api/admin/servicos/${id}`, {
    metodo: 'DELETE',
  })
  return servico
}

// ---------------------------------------------------------------------------
// Funcionamento, bloqueios, perfil, notificações e estatísticas
// ---------------------------------------------------------------------------

export async function obterFuncionamento(
  barbeiroId: string,
): Promise<PeriodoFuncionamento[]> {
  const { periodos } = await requisicao<{ periodos: PeriodoFuncionamento[] }>(
    `/api/admin/barbeiros/${barbeiroId}/funcionamento`,
  )
  return periodos
}

/** Substitui todos os períodos de funcionamento do barbeiro. */
export async function definirFuncionamento(
  barbeiroId: string,
  periodos: PeriodoFuncionamento[],
): Promise<PeriodoFuncionamento[]> {
  const resposta = await requisicao<{ periodos: PeriodoFuncionamento[] }>(
    `/api/admin/barbeiros/${barbeiroId}/funcionamento`,
    { metodo: 'PUT', corpo: { periodos } },
  )
  return resposta.periodos
}

export async function listarBloqueios(): Promise<BloqueioApi[]> {
  const { bloqueios } = await requisicao<{ bloqueios: BloqueioApi[] }>('/api/admin/bloqueios')
  return bloqueios
}

export async function criarBloqueio(dados: NovoBloqueio): Promise<BloqueioApi> {
  const { bloqueio } = await requisicao<{ bloqueio: BloqueioApi }>('/api/admin/bloqueios', {
    metodo: 'POST',
    corpo: dados,
  })
  return bloqueio
}

export async function removerBloqueio(id: string): Promise<void> {
  await requisicao<void>(`/api/admin/bloqueios/${id}`, { metodo: 'DELETE' })
}

export async function obterPerfil(): Promise<PerfilApi> {
  const { perfil } = await requisicao<{ perfil: PerfilApi }>('/api/admin/perfil')
  return perfil
}

export async function atualizarPerfil(perfil: Partial<PerfilApi>): Promise<PerfilApi> {
  const resposta = await requisicao<{ perfil: PerfilApi }>('/api/admin/perfil', {
    metodo: 'PUT',
    corpo: perfil,
  })
  return resposta.perfil
}

export async function listarNotificacoes(): Promise<NotificacaoApi[]> {
  const { notificacoes } = await requisicao<{ notificacoes: NotificacaoApi[] }>(
    '/api/admin/notificacoes',
  )
  return notificacoes
}

export async function marcarNotificacaoLida(id: string): Promise<void> {
  await requisicao<void>(`/api/admin/notificacoes/${id}/lida`, { metodo: 'PATCH' })
}

/** Marca todas as não lidas numa única chamada (antes: N simultâneas). */
export async function marcarTodasNotificacoesLidas(): Promise<void> {
  await requisicao<void>('/api/admin/notificacoes/lidas', { metodo: 'PATCH' })
}

/** Remove uma do modal (arrastar para o lado): oculta, não apaga do banco. */
export async function ocultarNotificacao(id: string): Promise<void> {
  await requisicao<void>(`/api/admin/notificacoes/${id}/ocultada`, { metodo: 'PATCH' })
}

/** "Remover todas": limpa o modal inteiro numa única chamada. */
export async function ocultarTodasNotificacoes(): Promise<void> {
  await requisicao<void>('/api/admin/notificacoes/ocultadas', { metodo: 'PATCH' })
}

export async function obterEstatisticas(): Promise<EstatisticasApi> {
  const { estatisticas } = await requisicao<{ estatisticas: EstatisticasApi }>(
    '/api/admin/estatisticas',
  )
  return estatisticas
}

export async function obterRelatorio(dataInicio: string, dataFim: string): Promise<RelatorioApi> {
  const parametros = new URLSearchParams({ dataInicio, dataFim })
  const { relatorio } = await requisicao<{ relatorio: RelatorioApi }>(
    `/api/admin/relatorios?${parametros.toString()}`,
  )
  return relatorio
}

// ---------------------------------------------------------------------------
// Avisos aos clientes
// ---------------------------------------------------------------------------

export async function listarAvisos(): Promise<AvisoApi[]> {
  const { avisos } = await requisicao<{ avisos: AvisoApi[] }>('/api/admin/avisos')
  return avisos
}

export async function criarAviso(dados: DadosAviso): Promise<AvisoApi> {
  const { aviso } = await requisicao<{ aviso: AvisoApi }>('/api/admin/avisos', {
    metodo: 'POST',
    corpo: dados,
  })
  return aviso
}

export async function atualizarAviso(id: string, dados: DadosAviso): Promise<AvisoApi> {
  const { aviso } = await requisicao<{ aviso: AvisoApi }>(`/api/admin/avisos/${id}`, {
    metodo: 'PATCH',
    corpo: dados,
  })
  return aviso
}

export async function removerAviso(id: string): Promise<void> {
  await requisicao<void>(`/api/admin/avisos/${id}`, { metodo: 'DELETE' })
}

// ---------------------------------------------------------------------------
// Conversão para o formato usado pelas telas existentes
// ---------------------------------------------------------------------------

const STATUS_PARA_UI: Record<StatusAgendamentoApi, Booking['status']> = {
  confirmado: 'scheduled',
  concluido: 'completed',
  cancelado: 'cancelled',
  faltou: 'no_show',
}

export function paraBookingUi(agendamento: AgendamentoApi): Booking {
  return {
    id: agendamento.id,
    clientName: agendamento.clienteNome,
    clientPhone: agendamento.clienteTelefone,
    professionalId: agendamento.barbeiroId,
    professionalName: agendamento.barbeiroNome,
    serviceId: agendamento.servicoId,
    serviceName: agendamento.servicoNome,
    date: agendamento.data,
    time: agendamento.hora,
    startsAt: agendamento.inicio,
    endsAt: agendamento.fim,
    price: agendamento.precoCentavos / 100,
    status: STATUS_PARA_UI[agendamento.status],
    cancelledBy: agendamento.canceladoPor,
    cancelledByName: agendamento.canceladoPorNome,
    notes: agendamento.observacoes,
  }
}

/** Data de hoje no formato AAAA-MM-DD (fuso local). */
export function hojeLocal(): string {
  const agora = new Date()
  const mes = String(agora.getMonth() + 1).padStart(2, '0')
  const dia = String(agora.getDate()).padStart(2, '0')
  return `${agora.getFullYear()}-${mes}-${dia}`
}

// ---------------------------------------------------------------------------
// Notificações push do administrador
// ---------------------------------------------------------------------------

export interface InscricaoPush {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** Chave pública VAPID do servidor (null se o push não estiver configurado). */
export function buscarChavePublicaPush(): Promise<{
  configurado: boolean
  chavePublica: string | null
}> {
  return requisicao('/api/admin/notificacoes-push/chave-publica')
}

export function registrarInscricaoPush(
  inscricao: InscricaoPush,
): Promise<{ inscrito: boolean; configurado: boolean }> {
  return requisicao('/api/admin/notificacoes-push/inscricoes', {
    metodo: 'POST',
    corpo: { inscricao },
  })
}

export function consultarInscricaoPush(
  endpoint: string,
): Promise<{ inscrito: boolean; configurado: boolean }> {
  return requisicao('/api/admin/notificacoes-push/inscricoes/status', {
    metodo: 'POST',
    corpo: { endpoint },
  })
}

export function removerInscricaoPush(endpoint: string): Promise<{ removida: boolean }> {
  return requisicao('/api/admin/notificacoes-push/inscricoes', {
    metodo: 'DELETE',
    corpo: { endpoint },
  })
}
