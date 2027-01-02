/**
 * Catálogo público e administração de barbeiros, serviços,
 * horários de funcionamento, bloqueios e perfil.
 * (Notificações do painel vivem em modulos/notificacoes.)
 */
import { consultar, comTransacao } from '../../database/conexao.js'
import { dataLocalDe, diaDaSemanaLocal, horaLocalDe, localParaUtc } from '../../utilitarios/datas.js'
import { ErroAplicacao, naoEncontrado, requisicaoInvalida } from '../../utilitarios/erros.js'
import { cacheAplicacao } from '../../utilitarios/cache.js'
import { normalizarFotoProfissional, normalizarImagemServico } from './imagens-servicos.js'

// Leituras quentes e quase estáticas ficam em cache com tempos otimizados:
// - Perfil/Loja: 5s (muda raramente mas precisa ser responsivo para toggles)
// - Catálogo: 60s (barbeiros/serviços mudam menos frequentemente)
// - Estatísticas: 30s
// Coalescência de chamadas simultâneas: uma enxurrada de visitantes
// vira uma única consulta ao banco. Toda escrita invalida as chaves
// afetadas na hora, então o painel nunca vê dado velho.
const CACHE_PERFIL_MS = 5_000
const CACHE_CATALOGO_MS = 60_000
const CACHE_ESTATISTICAS_MS = 30_000

export function invalidarCacheCatalogo() {
  cacheAplicacao.invalidar('catalogo:')
  // Nome de serviço e barbeiro ativo também aparecem nos relatórios.
  cacheAplicacao.invalidar('relatorios:')
}

export function invalidarCacheDisponibilidade() {
  cacheAplicacao.invalidar('disponibilidade:')
  cacheAplicacao.invalidar('estatisticas')
  cacheAplicacao.invalidar('relatorios:')
}

export const formatarBarbeiro = (linha) => {
  // Foto enviada pela dashboard mora em fotos_barbeiros e é servida
  // pela API com a versão do conteúdo na URL (cache longo sem foto
  // velha). Sem envio, vale a URL externa antiga; sem nenhuma das
  // duas, fotoUrl fica indefinido e a tela mostra a imagem padrão
  // do profissional da pasta global.
  const fotoEnviada = linha.foto_checksum
    ? `/api/publico/barbeiros/${linha.id}/foto?v=${String(linha.foto_checksum).slice(0, 16)}`
    : null
  const fotoExterna = normalizarFotoProfissional(linha.foto_url)
  return {
    id: linha.id,
    nome: linha.nome,
    especialidade: linha.especialidade,
    // Logo antiga gravada no banco volta como a logo atual (sem 404).
    fotoUrl: fotoEnviada ?? fotoExterna,
    fotoOrigem: fotoEnviada ? 'enviada' : fotoExterna ? 'externa' : 'sem-imagem',
    ativo: linha.ativo,
  }
}

export const formatarServico = (linha) => ({
  id: linha.id,
  nome: linha.nome,
  descricao: linha.descricao ?? undefined,
  precoCentavos: linha.preco_centavos,
  preco: linha.preco_centavos / 100,
  duracaoMinutos: linha.duracao_minutos,
  // Normaliza na saída: registro antigo em formato variante volta
  // sempre no caminho canônico que os dois frontends servem.
  imagemUrl: normalizarImagemServico(linha.imagem_url) ?? undefined,
  ativo: linha.ativo,
})

export async function listarBarbeiros({ apenasAtivos = true } = {}) {
  return cacheAplicacao.obter(`catalogo:barbeiros:${apenasAtivos ? 'ativos' : 'todos'}`, CACHE_CATALOGO_MS, async () => {
    const { rows } = await consultar(
      `SELECT b.id, b.nome, b.especialidade, b.foto_url, b.ativo,
              f.checksum AS foto_checksum
         FROM barbeiros b
         LEFT JOIN fotos_barbeiros f ON f.barbeiro_id = b.id
        ${apenasAtivos ? 'WHERE b.ativo = TRUE' : ''} ORDER BY b.ordem, b.nome`,
    )
    return rows.map(formatarBarbeiro)
  })
}

export async function listarServicos({ apenasAtivos = true } = {}) {
  return cacheAplicacao.obter(`catalogo:servicos:${apenasAtivos ? 'ativos' : 'todos'}`, CACHE_CATALOGO_MS, async () => {
    const { rows } = await consultar(
      `SELECT id, nome, descricao, preco_centavos, duracao_minutos, imagem_url, ativo
         FROM servicos ${apenasAtivos ? 'WHERE ativo = TRUE' : ''} ORDER BY ordem, nome`,
    )
    return rows.map(formatarServico)
  })
}

export async function criarBarbeiro(dados) {
  // Barbeiro e funcionamento padrão nascem na mesma transação, com
  // uma única inserção dos 12 períodos (segunda a sábado, 08:00-12:00
  // e 14:00-20:00), editável depois no painel.
  const barbeiro = await comTransacao(async (cliente) => {
    const { rows } = await cliente.query(
      `INSERT INTO barbeiros (nome, especialidade, foto_url, ordem)
       VALUES ($1, $2, $3, $4)
       RETURNING id, nome, especialidade, foto_url, ativo`,
      [dados.nome, dados.especialidade ?? 'Barbeiro', dados.fotoUrl ?? null, dados.ordem ?? 0],
    )
    await cliente.query(
      `INSERT INTO horarios_funcionamento (barbeiro_id, dia_semana, abre, fecha)
       SELECT $1, dia, periodo.abre, periodo.fecha
         FROM generate_series(1, 6) AS dia
         CROSS JOIN (VALUES (TIME '08:00', TIME '12:00'), (TIME '14:00', TIME '20:00'))
           AS periodo(abre, fecha)
       ON CONFLICT DO NOTHING`,
      [rows[0].id],
    )
    return formatarBarbeiro(rows[0])
  })
  invalidarCacheCatalogo()
  return barbeiro
}

export async function atualizarBarbeiro(id, dados) {
  // fotoUrl presente (URL externa antiga ou null para "sem imagem")
  // substitui a foto enviada; ausente, a foto atual fica como está.
  // Barbeiro e foto mudam na mesma transação, sem estado no meio.
  const barbeiro = await comTransacao(async (cliente) => {
    const { rows } = await cliente.query(
      `UPDATE barbeiros SET
         nome = COALESCE($2, nome),
         especialidade = COALESCE($3, especialidade),
         foto_url = CASE WHEN $4 THEN $5 ELSE foto_url END,
         ativo = COALESCE($6, ativo),
         ordem = COALESCE($7, ordem),
         atualizado_em = now()
       WHERE id = $1
       RETURNING id, nome, especialidade, foto_url, ativo`,
      [
        id,
        dados.nome ?? null,
        dados.especialidade ?? null,
        dados.fotoUrl !== undefined,
        dados.fotoUrl ?? null,
        dados.ativo ?? null,
        dados.ordem ?? null,
      ],
    )
    if (!rows[0]) throw naoEncontrado('Barbeiro')
    if (dados.fotoUrl !== undefined) {
      await cliente.query('DELETE FROM fotos_barbeiros WHERE barbeiro_id = $1', [id])
      return formatarBarbeiro(rows[0])
    }
    const { rows: fotos } = await cliente.query(
      'SELECT checksum FROM fotos_barbeiros WHERE barbeiro_id = $1',
      [id],
    )
    return formatarBarbeiro({ ...rows[0], foto_checksum: fotos[0]?.checksum ?? null })
  })
  invalidarCacheCatalogo()
  invalidarCacheDisponibilidade()
  return barbeiro
}

export async function criarServico(dados) {
  const { rows } = await consultar(
    `INSERT INTO servicos (nome, descricao, preco_centavos, duracao_minutos, imagem_url, ordem)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, nome, descricao, preco_centavos, duracao_minutos, imagem_url, ativo`,
    [dados.nome, dados.descricao ?? null, dados.precoCentavos, dados.duracaoMinutos, dados.imagemUrl ?? null, dados.ordem ?? 0],
  )
  invalidarCacheCatalogo()
  return formatarServico(rows[0])
}

export async function atualizarServico(id, dados) {
  const { rows } = await consultar(
    `UPDATE servicos SET
       nome = COALESCE($2, nome),
       descricao = COALESCE($3, descricao),
       preco_centavos = COALESCE($4, preco_centavos),
       duracao_minutos = COALESCE($5, duracao_minutos),
       imagem_url = COALESCE($6, imagem_url),
       ativo = COALESCE($7, ativo),
       ordem = COALESCE($8, ordem),
       atualizado_em = now()
     WHERE id = $1 RETURNING id, nome, descricao, preco_centavos, duracao_minutos, imagem_url, ativo`,
    [
      id,
      dados.nome ?? null,
      dados.descricao ?? null,
      dados.precoCentavos ?? null,
      dados.duracaoMinutos ?? null,
      dados.imagemUrl ?? null,
      dados.ativo ?? null,
      dados.ordem ?? null,
    ],
  )
  if (!rows[0]) throw naoEncontrado('Serviço')
  invalidarCacheCatalogo()
  invalidarCacheDisponibilidade()
  return formatarServico(rows[0])
}

/** Exclusão lógica: o histórico de agendamentos nunca é apagado. */
export async function desativarServico(id) {
  return atualizarServico(id, { ativo: false })
}

export async function desativarBarbeiro(id) {
  return atualizarBarbeiro(id, { ativo: false })
}

export async function listarFuncionamento(barbeiroId) {
  return cacheAplicacao.obter(`catalogo:funcionamento:${barbeiroId}`, CACHE_CATALOGO_MS, async () => {
    const { rows } = await consultar(
      `SELECT dia_semana, abre::text AS abre, fecha::text AS fecha
         FROM horarios_funcionamento WHERE barbeiro_id = $1
        ORDER BY dia_semana, abre`,
      [barbeiroId],
    )
    return rows.map((linha) => ({
      diaSemana: linha.dia_semana,
      abre: linha.abre.slice(0, 5),
      fecha: linha.fecha.slice(0, 5),
    }))
  })
}

/** Substitui todos os períodos de funcionamento do barbeiro. */
export async function definirFuncionamento(barbeiroId, periodos) {
  const existe = await consultar('SELECT 1 FROM barbeiros WHERE id = $1', [barbeiroId])
  if (!existe.rows[0]) throw naoEncontrado('Barbeiro')
  await comTransacao(async (cliente) => {
    await cliente.query('DELETE FROM horarios_funcionamento WHERE barbeiro_id = $1', [barbeiroId])
    if (periodos.length > 0) {
      // Uma única inserção com todos os períodos, em vez de uma
      // consulta por período segurando a transação.
      const valores = periodos.map((_, indice) => `($1, $${indice * 3 + 2}, $${indice * 3 + 3}, $${indice * 3 + 4})`).join(', ')
      const parametros = [barbeiroId]
      for (const periodo of periodos) parametros.push(periodo.diaSemana, periodo.abre, periodo.fecha)
      await cliente.query(
        `INSERT INTO horarios_funcionamento (barbeiro_id, dia_semana, abre, fecha) VALUES ${valores}`,
        parametros,
      )
    }
  })
  invalidarCacheCatalogo()
  invalidarCacheDisponibilidade()
  return listarFuncionamento(barbeiroId)
}

const SELECAO_BLOQUEIO = `
  SELECT b.id, b.barbeiro_id, ba.nome AS barbeiro_nome, b.inicio, b.fim, b.motivo
    FROM bloqueios b LEFT JOIN barbeiros ba ON ba.id = b.barbeiro_id`

export function formatarBloqueio(linha) {
  const inicio = new Date(linha.inicio)
  const fim = new Date(linha.fim)
  const dataInicio = dataLocalDe(inicio)
  const dataFim = dataLocalDe(fim)
  // Um período de dias inteiros termina à meia-noite do dia seguinte.
  // Para a tela, o último dia bloqueado é o anterior a esse instante.
  const ultimoDiaBloqueado = dataLocalDe(new Date(fim.getTime() - 1))
  const horaInicio = horaLocalDe(inicio)
  const horaFim = horaLocalDe(fim)
  const quantidadeDias =
    Math.round(
      (Date.parse(`${ultimoDiaBloqueado}T00:00:00Z`) -
        Date.parse(`${dataInicio}T00:00:00Z`)) /
        86_400_000,
    ) + 1

  return {
    id: linha.id,
    barbeiroId: linha.barbeiro_id ?? undefined,
    barbeiroNome: linha.barbeiro_nome ?? undefined,
    inicio: inicio.toISOString(),
    fim: fim.toISOString(),
    // `data` continua na resposta para não quebrar clientes antigos.
    data: dataInicio,
    dataInicio,
    dataFim,
    ultimoDiaBloqueado,
    horaInicio,
    horaFim,
    periodo: ultimoDiaBloqueado > dataInicio,
    diaInteiro: horaInicio === '00:00' && horaFim === '00:00',
    quantidadeDias,
    motivo: linha.motivo ?? undefined,
  }
}

/**
 * Converte o formato antigo de um dia e o novo período contínuo para
 * o mesmo intervalo UTC já usado por disponibilidade e relatórios.
 * Assim, férias de vários dias são um único bloqueio, sem duplicar
 * linhas nem exigir migration.
 */
export function calcularIntervaloBloqueio(dados, agora = new Date()) {
  const dataInicio = dados.data ?? dados.dataInicio
  const dataFim = dados.data ?? dados.dataFim
  const inicio = localParaUtc(dataInicio, dados.horaInicio)
  const fim = localParaUtc(dataFim, dados.horaFim)

  if (fim <= inicio) {
    throw requisicaoInvalida('O fim do bloqueio deve ser depois do início.')
  }
  if (fim.getTime() - inicio.getTime() > 366 * 24 * 60 * 60 * 1000) {
    throw requisicaoInvalida('O bloqueio pode ter no máximo 366 dias.')
  }
  if (fim <= agora) {
    throw requisicaoInvalida('Este bloqueio já terminou. Escolha um período atual ou futuro.')
  }
  return { inicio, fim, dataInicio, dataFim }
}

export async function listarBloqueios() {
  const { rows } = await consultar(
    `${SELECAO_BLOQUEIO}
      WHERE b.fim > now() ORDER BY b.inicio, b.fim LIMIT 500`,
  )
  return rows.map(formatarBloqueio)
}

export async function criarBloqueio(
  dados,
  { agora = new Date(), transacao = comTransacao } = {},
) {
  const { barbeiroId, motivo, confirmarConflitos = false } = dados
  const { inicio, fim } = calcularIntervaloBloqueio(dados, agora)

  const bloqueio = await transacao(async (cliente) => {
    // A trava exclusiva combina com as travas compartilhadas da
    // criação de agendamento: um cliente não consegue confirmar no
    // mesmo instante em que o painel fecha aquele intervalo.
    const chaveTrava = barbeiroId ? `agenda:barbeiro:${barbeiroId}` : 'agenda:global'
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [chaveTrava])

    if (barbeiroId) {
      const { rows: barbeiros } = await cliente.query(
        'SELECT 1 FROM barbeiros WHERE id = $1',
        [barbeiroId],
      )
      if (!barbeiros[0]) throw naoEncontrado('Barbeiro')
    }

    // Repetir exatamente o mesmo bloqueio (clique duplo ou nova
    // tentativa após falha de rede) devolve o registro existente.
    const { rows: existentes } = await cliente.query(
      `${SELECAO_BLOQUEIO}
        WHERE b.barbeiro_id IS NOT DISTINCT FROM $1
          AND b.inicio = $2 AND b.fim = $3
        ORDER BY b.criado_em, b.id
        LIMIT 1`,
      [barbeiroId ?? null, inicio, fim],
    )
    if (existentes[0]) return formatarBloqueio(existentes[0])

    if (!confirmarConflitos) {
      const { rows: conflitos } = await cliente.query(
        `SELECT count(*)::int AS total
           FROM agendamentos
          WHERE status = 'confirmado'
            AND inicio < $2 AND fim > $1
            AND ($3::uuid IS NULL OR barbeiro_id = $3)`,
        [inicio, fim, barbeiroId ?? null],
      )
      const total = Number(conflitos[0]?.total ?? 0)
      if (total > 0) {
        throw new ErroAplicacao(
          409,
          'bloqueio_com_agendamentos',
          `Existem ${total} agendamento${total === 1 ? '' : 's'} confirmado${total === 1 ? '' : 's'} neste intervalo. Eles não serão cancelados automaticamente. Confirme para criar o bloqueio mesmo assim.`,
        )
      }
    }

    const { rows } = await cliente.query(
      `WITH novo AS (
         INSERT INTO bloqueios (barbeiro_id, inicio, fim, motivo)
         VALUES ($1, $2, $3, $4) RETURNING id, barbeiro_id, inicio, fim, motivo
       )
       SELECT n.id, n.barbeiro_id, ba.nome AS barbeiro_nome, n.inicio, n.fim, n.motivo
         FROM novo n LEFT JOIN barbeiros ba ON ba.id = n.barbeiro_id`,
      [barbeiroId ?? null, inicio, fim, motivo?.trim() || null],
    )
    return formatarBloqueio(rows[0])
  })

  invalidarCacheDisponibilidade()
  return bloqueio
}

export async function removerBloqueio(id) {
  const { rowCount } = await consultar('DELETE FROM bloqueios WHERE id = $1', [id])
  if (rowCount === 0) throw naoEncontrado('Bloqueio')
  invalidarCacheDisponibilidade()
}

const PERFIL_PADRAO = {
  nome: 'Jhoninha do Corte',
  slogan: 'Agende seu horário',
  telefone: '',
  whatsapp: '',
  instagram: '',
  instagramAtivo: true,
  whatsappAtivo: true,
  endereco: '',
}

export async function obterPerfil() {
  return cacheAplicacao.obter('catalogo:perfil', CACHE_PERFIL_MS, async () => {
    const { rows } = await consultar("SELECT valor FROM configuracoes WHERE chave = 'perfil'")
    return { ...PERFIL_PADRAO, ...(rows[0]?.valor ?? {}) }
  })
}

export async function atualizarPerfil(perfil) {
  // Merge feito no próprio banco numa única consulta (sem ler antes):
  // campos não enviados mantêm o valor atual.
  const { rows } = await consultar(
    `INSERT INTO configuracoes (chave, valor) VALUES ('perfil', $1::jsonb)
     ON CONFLICT (chave) DO UPDATE
       SET valor = configuracoes.valor || $2::jsonb, atualizado_em = now()
     RETURNING valor`,
    [JSON.stringify({ ...PERFIL_PADRAO, ...perfil }), JSON.stringify(perfil)],
  )
  invalidarCacheCatalogo()
  return { ...PERFIL_PADRAO, ...rows[0].valor }
}

/** Resumo público da loja, incluindo se está aberta agora. */
export async function resumoPublico() {
  const [perfil, barbeiros] = await Promise.all([obterPerfil(), listarBarbeiros()])
  let abertaAgora = false
  const horarios = []
  if (barbeiros[0]) {
    const funcionamento = await listarFuncionamento(barbeiros[0].id)
    const hoje = dataLocalDe(new Date())
    const diaHoje = diaDaSemanaLocal(hoje)
    const agora = new Date()
    abertaAgora = funcionamento.some(
      (periodo) =>
        periodo.diaSemana === diaHoje &&
        agora >= localParaUtc(hoje, periodo.abre) &&
        agora < localParaUtc(hoje, periodo.fecha),
    )
    for (let dia = 0; dia <= 6; dia += 1) {
      horarios.push({
        diaSemana: dia,
        periodos: funcionamento
          .filter((periodo) => periodo.diaSemana === dia)
          .map((periodo) => ({ abre: periodo.abre, fecha: periodo.fecha })),
      })
    }
  }
  // Retorna Instagram e WhatsApp apenas se estiverem ativos
  const perfilPublico = {
    nome: perfil.nome,
    slogan: perfil.slogan,
    telefone: perfil.telefone,
    endereco: perfil.endereco,
    instagram: perfil.instagramAtivo && perfil.instagram ? perfil.instagram : '',
    whatsapp: perfil.whatsappAtivo && perfil.whatsapp ? perfil.whatsapp : '',
    abertaAgora,
    horarios,
  }
  return perfilPublico
}

export async function estatisticas() {
  return cacheAplicacao.obter('estatisticas', CACHE_ESTATISTICAS_MS, calcularEstatisticas)
}

async function calcularEstatisticas() {
  const hoje = dataLocalDe(new Date())
  const inicioHoje = localParaUtc(hoje, '00:00')
  const fimHoje = new Date(inicioHoje.getTime() + 24 * 60 * 60 * 1000)
  const inicioMes = localParaUtc(`${hoje.slice(0, 8)}01`, '00:00')
  // Todas as contagens olham do início do mês em diante (hoje, mês e
  // próximos estão nesse intervalo), então o WHERE usa o índice de
  // inicio em vez de varrer o histórico inteiro a cada abertura.
  const { rows } = await consultar(
    `SELECT
       COUNT(*) FILTER (WHERE inicio >= $1 AND inicio < $2 AND status = 'confirmado')::int AS hoje_confirmados,
       COUNT(*) FILTER (WHERE inicio >= $1 AND inicio < $2 AND status = 'concluido')::int AS hoje_concluidos,
       COUNT(*) FILTER (WHERE inicio >= $3 AND status = 'concluido')::int AS mes_concluidos,
       COALESCE(SUM(preco_centavos) FILTER (WHERE inicio >= $3 AND status = 'concluido'), 0)::int AS mes_receita_centavos,
       COUNT(*) FILTER (WHERE status = 'confirmado' AND inicio >= now())::int AS proximos
     FROM agendamentos
    WHERE inicio >= $3`,
    [inicioHoje, fimHoje, inicioMes],
  )
  const linha = rows[0]
  return {
    hojeConfirmados: linha.hoje_confirmados,
    hojeConcluidos: linha.hoje_concluidos,
    mesConcluidos: linha.mes_concluidos,
    mesReceitaCentavos: linha.mes_receita_centavos,
    proximos: linha.proximos,
  }
}
