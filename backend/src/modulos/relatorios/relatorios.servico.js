/**
 * Relatórios administrativos da barbearia.
 *
 * A leitura é agregada no PostgreSQL em uma única consulta
 * parametrizada: a dashboard recebe somente os totais e as listas
 * curtas que exibe, sem baixar o histórico de agendamentos e sem
 * telefone de cliente. A receita é estimada a partir do preço
 * gravado em cada agendamento concluído; o sistema ainda não
 * registra forma de pagamento, então ela não é apresentada como
 * valor efetivamente recebido.
 */
import { consultar } from '../../database/conexao.js'
import { ambiente } from '../../config/ambiente.js'
import { dataLocalDe, dataValida, localParaUtc } from '../../utilitarios/datas.js'
import { requisicaoInvalida } from '../../utilitarios/erros.js'
import { cacheAplicacao } from '../../utilitarios/cache.js'

const CACHE_RELATORIO_MS = 30_000
const MAXIMO_DIAS_RELATORIO = 366
const DIA_MS = 24 * 60 * 60 * 1000

function dataCalendario(data) {
  const [ano, mes, dia] = data.split('-').map(Number)
  return Date.UTC(ano, mes - 1, dia)
}

function somarDias(data, dias) {
  return new Date(dataCalendario(data) + dias * DIA_MS).toISOString().slice(0, 10)
}

/**
 * Valida o período local e calcula a janela anterior de mesmo
 * tamanho, usada na comparação dos cards principais.
 */
export function calcularPeriodoRelatorio({ dataInicio, dataFim } = {}) {
  if (!dataValida(dataInicio) || !dataValida(dataFim)) {
    throw requisicaoInvalida('Informe um período válido para o relatório.')
  }

  const anoInicio = Number(dataInicio.slice(0, 4))
  const anoFim = Number(dataFim.slice(0, 4))
  if (anoInicio < 2000 || anoFim > 2100 || dataFim < dataInicio) {
    throw requisicaoInvalida('Informe um período válido para o relatório.')
  }

  const dias = Math.round((dataCalendario(dataFim) - dataCalendario(dataInicio)) / DIA_MS) + 1
  if (dias > MAXIMO_DIAS_RELATORIO) {
    throw requisicaoInvalida('O relatório pode abranger no máximo 366 dias por vez.')
  }

  const dataInicioAnterior = somarDias(dataInicio, -dias)
  const dataFimAnterior = somarDias(dataInicio, -1)

  return {
    dataInicio,
    dataFim,
    dias,
    anterior: {
      dataInicio: dataInicioAnterior,
      dataFim: dataFimAnterior,
      dias,
    },
    inicioUtc: localParaUtc(dataInicio, '00:00'),
    // O fim é exclusivo: meia-noite local do dia seguinte. Isso
    // inclui o último dia inteiro sem depender de 23:59:59.
    fimUtc: localParaUtc(somarDias(dataFim, 1), '00:00'),
    inicioAnteriorUtc: localParaUtc(dataInicioAnterior, '00:00'),
  }
}

const numero = (valor) => Number(valor ?? 0)
const arredondar = (valor, casas = 2) => {
  const fator = 10 ** casas
  return Math.round(numero(valor) * fator) / fator
}

function variacaoPercentual(atual, anterior) {
  if (anterior === 0) return atual === 0 ? 0 : null
  return arredondar(((atual - anterior) / anterior) * 100, 1)
}

function formatarResumo(linha = {}) {
  const total = numero(linha.total)
  const concluidos = numero(linha.concluidos)
  const cancelados = numero(linha.cancelados)
  const faltas = numero(linha.faltas)
  const receitaEstimadaCentavos = numero(linha.receita_estimada_centavos)
  const decididos = concluidos + faltas

  return {
    total,
    confirmados: numero(linha.confirmados),
    concluidos,
    cancelados,
    faltas,
    receitaEstimadaCentavos,
    ticketMedioCentavos: concluidos > 0 ? Math.round(receitaEstimadaCentavos / concluidos) : 0,
    taxaFalta: decididos > 0 ? arredondar(faltas / decididos, 4) : 0,
    taxaCancelamento: total > 0 ? arredondar(cancelados / total, 4) : 0,
    minutosOcupados: Math.round(numero(linha.minutos_ocupados)),
  }
}

function formatarRelatorio(linha, periodo, agora) {
  const resumo = formatarResumo(linha.resumo)
  const anterior = formatarResumo(linha.anterior)
  const ocupacaoBruta = linha.ocupacao ?? {}
  const minutosFuncionamento = Math.round(numero(ocupacaoBruta.minutos_funcionamento))
  const minutosBloqueados = Math.round(numero(ocupacaoBruta.minutos_bloqueados))
  const minutosDisponiveis = Math.max(0, minutosFuncionamento - minutosBloqueados)
  const minutosOcupados = Math.round(numero(ocupacaoBruta.minutos_ocupados))
  const servicos = (linha.servicos ?? []).map((servico) => ({
    id: servico.id,
    nome: servico.nome,
    quantidade: numero(servico.quantidade),
    receitaEstimadaCentavos: numero(servico.receita_estimada_centavos),
    minutos: Math.round(numero(servico.minutos)),
    participacaoReceita:
      resumo.receitaEstimadaCentavos > 0
        ? arredondar(numero(servico.receita_estimada_centavos) / resumo.receitaEstimadaCentavos, 4)
        : 0,
  }))

  const horariosPorHora = new Map(
    (linha.horarios ?? []).map((horario) => [numero(horario.hora), horario]),
  )
  const horarios = Array.from({ length: 24 }, (_, hora) => {
    const dados = horariosPorHora.get(hora) ?? {}
    return {
      hora: `${String(hora).padStart(2, '0')}:00`,
      agendamentos: numero(dados.agendamentos),
      concluidos: numero(dados.concluidos),
      faltas: numero(dados.faltas),
    }
  })

  const diasSemanaPorNumero = new Map(
    (linha.dias_semana ?? []).map((dia) => [numero(dia.dia_semana), dia]),
  )
  const diasSemana = Array.from({ length: 7 }, (_, diaSemana) => {
    const dados = diasSemanaPorNumero.get(diaSemana) ?? {}
    return {
      diaSemana,
      agendamentos: numero(dados.agendamentos),
      concluidos: numero(dados.concluidos),
      faltas: numero(dados.faltas),
      receitaEstimadaCentavos: numero(dados.receita_estimada_centavos),
    }
  })

  const clientes = linha.clientes ?? {}
  const sumidos = clientes.sumidos ?? {}

  return {
    periodo: {
      dataInicio: periodo.dataInicio,
      dataFim: periodo.dataFim,
      dias: periodo.dias,
      anterior: periodo.anterior,
    },
    resumo: {
      ...resumo,
      comparacao: {
        total: variacaoPercentual(resumo.total, anterior.total),
        concluidos: variacaoPercentual(resumo.concluidos, anterior.concluidos),
        receitaEstimadaCentavos: variacaoPercentual(
          resumo.receitaEstimadaCentavos,
          anterior.receitaEstimadaCentavos,
        ),
        ticketMedioCentavos: variacaoPercentual(
          resumo.ticketMedioCentavos,
          anterior.ticketMedioCentavos,
        ),
        faltas: variacaoPercentual(resumo.faltas, anterior.faltas),
      },
      anterior,
    },
    ocupacao: {
      minutosFuncionamento,
      minutosBloqueados,
      minutosDisponiveis,
      minutosOcupados,
      minutosLivres: Math.max(0, minutosDisponiveis - minutosOcupados),
      taxa:
        minutosDisponiveis > 0
          ? arredondar(Math.min(1, minutosOcupados / minutosDisponiveis), 4)
          : null,
    },
    porDia: (linha.por_dia ?? []).map((dia) => ({
      data: String(dia.data).slice(0, 10),
      total: numero(dia.total),
      concluidos: numero(dia.concluidos),
      cancelados: numero(dia.cancelados),
      faltas: numero(dia.faltas),
      receitaEstimadaCentavos: numero(dia.receita_estimada_centavos),
    })),
    servicos,
    horarios,
    diasSemana,
    clientes: {
      novos: numero(clientes.novos),
      voltaram: numero(clientes.voltaram),
      maisAgendam: (clientes.mais_agendam ?? []).map((cliente) => ({
        nome: cliente.nome,
        agendamentos: numero(cliente.agendamentos),
        concluidos: numero(cliente.concluidos),
        faltas: numero(cliente.faltas),
        receitaEstimadaCentavos: numero(cliente.receita_estimada_centavos),
        ultimaData: cliente.ultima_data ? String(cliente.ultima_data).slice(0, 10) : null,
      })),
      maisFaltam: (clientes.mais_faltam ?? []).map((cliente) => ({
        nome: cliente.nome,
        faltas: numero(cliente.faltas),
        concluidos: numero(cliente.concluidos),
        ultimaFalta: cliente.ultima_falta ? String(cliente.ultima_falta).slice(0, 10) : null,
      })),
      sumidos: {
        apos30Dias: numero(sumidos.apos_30_dias),
        apos45Dias: numero(sumidos.apos_45_dias),
        apos60Dias: numero(sumidos.apos_60_dias),
        lista: (sumidos.lista ?? []).map((cliente) => ({
          nome: cliente.nome,
          ultimaVisita: cliente.ultima_visita
            ? dataLocalDe(new Date(cliente.ultima_visita))
            : null,
          diasSemVoltar: numero(cliente.dias_sem_voltar),
          concluidos: numero(cliente.concluidos),
        })),
      },
    },
    geradoEm: agora.toISOString(),
  }
}

const SQL_RELATORIO = `
WITH agendamentos_periodo AS (
  SELECT
    a.*,
    (a.inicio AT TIME ZONE $6)::date AS data_local,
    EXTRACT(HOUR FROM a.inicio AT TIME ZONE $6)::int AS hora_local,
    EXTRACT(DOW FROM a.inicio AT TIME ZONE $6)::int AS dia_semana_local,
    EXTRACT(EPOCH FROM (a.fim - a.inicio)) / 60 AS duracao_minutos
  FROM agendamentos a
  WHERE a.inicio >= $1 AND a.inicio < $2
),
agendamentos_anterior AS (
  SELECT a.*, EXTRACT(EPOCH FROM (a.fim - a.inicio)) / 60 AS duracao_minutos
  FROM agendamentos a
  WHERE a.inicio >= $3 AND a.inicio < $1
),
resumo_periodo AS (
  SELECT
    COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE status = 'confirmado')::int AS confirmados,
    COUNT(*) FILTER (WHERE status = 'concluido')::int AS concluidos,
    COUNT(*) FILTER (WHERE status = 'cancelado')::int AS cancelados,
    COUNT(*) FILTER (WHERE status = 'faltou')::int AS faltas,
    COALESCE(SUM(preco_centavos) FILTER (WHERE status = 'concluido'), 0)::bigint
      AS receita_estimada_centavos,
    COALESCE(SUM(duracao_minutos) FILTER (
      WHERE status IN ('confirmado', 'concluido')
    ), 0)::double precision AS minutos_ocupados
  FROM agendamentos_periodo
),
resumo_anterior AS (
  SELECT
    COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE status = 'confirmado')::int AS confirmados,
    COUNT(*) FILTER (WHERE status = 'concluido')::int AS concluidos,
    COUNT(*) FILTER (WHERE status = 'cancelado')::int AS cancelados,
    COUNT(*) FILTER (WHERE status = 'faltou')::int AS faltas,
    COALESCE(SUM(preco_centavos) FILTER (WHERE status = 'concluido'), 0)::bigint
      AS receita_estimada_centavos,
    COALESCE(SUM(duracao_minutos) FILTER (
      WHERE status IN ('confirmado', 'concluido')
    ), 0)::double precision AS minutos_ocupados
  FROM agendamentos_anterior
),
dias AS (
  SELECT generate_series($4::date, $5::date, INTERVAL '1 day')::date AS data
),
por_dia AS (
  SELECT
    d.data,
    COUNT(a.id)::int AS total,
    COUNT(a.id) FILTER (WHERE a.status = 'concluido')::int AS concluidos,
    COUNT(a.id) FILTER (WHERE a.status = 'cancelado')::int AS cancelados,
    COUNT(a.id) FILTER (WHERE a.status = 'faltou')::int AS faltas,
    COALESCE(SUM(a.preco_centavos) FILTER (WHERE a.status = 'concluido'), 0)::bigint
      AS receita_estimada_centavos
  FROM dias d
  LEFT JOIN agendamentos_periodo a ON a.data_local = d.data
  GROUP BY d.data
),
servicos_periodo AS (
  SELECT
    s.id,
    s.nome,
    COUNT(*)::int AS quantidade,
    COALESCE(SUM(a.preco_centavos), 0)::bigint AS receita_estimada_centavos,
    COALESCE(SUM(a.duracao_minutos), 0)::double precision AS minutos
  FROM agendamentos_periodo a
  JOIN servicos s ON s.id = a.servico_id
  WHERE a.status = 'concluido'
  GROUP BY s.id, s.nome
),
horarios_periodo AS (
  SELECT
    hora_local AS hora,
    COUNT(*) FILTER (WHERE status <> 'cancelado')::int AS agendamentos,
    COUNT(*) FILTER (WHERE status = 'concluido')::int AS concluidos,
    COUNT(*) FILTER (WHERE status = 'faltou')::int AS faltas
  FROM agendamentos_periodo
  GROUP BY hora_local
),
dias_semana_periodo AS (
  SELECT
    dia_semana_local AS dia_semana,
    COUNT(*) FILTER (WHERE status <> 'cancelado')::int AS agendamentos,
    COUNT(*) FILTER (WHERE status = 'concluido')::int AS concluidos,
    COUNT(*) FILTER (WHERE status = 'faltou')::int AS faltas,
    COALESCE(SUM(preco_centavos) FILTER (WHERE status = 'concluido'), 0)::bigint
      AS receita_estimada_centavos
  FROM agendamentos_periodo
  GROUP BY dia_semana_local
),
primeiro_agendamento_cliente AS (
  SELECT cliente_id, MIN(inicio) AS primeiro_inicio
  FROM agendamentos
  WHERE status <> 'cancelado'
  GROUP BY cliente_id
),
clientes_resumo AS (
  SELECT
    (
      SELECT COUNT(*)::int
      FROM primeiro_agendamento_cliente
      WHERE primeiro_inicio >= $1 AND primeiro_inicio < $2
    ) AS novos,
    (
      SELECT COUNT(DISTINCT atual.cliente_id)::int
      FROM agendamentos_periodo atual
      WHERE atual.status = 'concluido'
        AND EXISTS (
          SELECT 1
          FROM agendamentos anterior
          WHERE anterior.cliente_id = atual.cliente_id
            AND anterior.status = 'concluido'
            AND anterior.inicio < $1
        )
    ) AS voltaram
),
mais_agendam AS (
  SELECT
    c.nome,
    COUNT(*) FILTER (WHERE a.status <> 'cancelado')::int AS agendamentos,
    COUNT(*) FILTER (WHERE a.status = 'concluido')::int AS concluidos,
    COUNT(*) FILTER (WHERE a.status = 'faltou')::int AS faltas,
    COALESCE(SUM(a.preco_centavos) FILTER (WHERE a.status = 'concluido'), 0)::bigint
      AS receita_estimada_centavos,
    MAX(a.data_local) FILTER (WHERE a.status <> 'cancelado') AS ultima_data
  FROM agendamentos_periodo a
  JOIN clientes c ON c.id = a.cliente_id
  GROUP BY c.id, c.nome
  HAVING COUNT(*) FILTER (WHERE a.status <> 'cancelado') > 0
  ORDER BY agendamentos DESC, concluidos DESC, c.nome
  LIMIT 10
),
mais_faltam AS (
  SELECT
    c.nome,
    COUNT(*) FILTER (WHERE a.status = 'faltou')::int AS faltas,
    COUNT(*) FILTER (WHERE a.status = 'concluido')::int AS concluidos,
    MAX(a.data_local) FILTER (WHERE a.status = 'faltou') AS ultima_falta
  FROM agendamentos_periodo a
  JOIN clientes c ON c.id = a.cliente_id
  GROUP BY c.id, c.nome
  HAVING COUNT(*) FILTER (WHERE a.status = 'faltou') > 0
  ORDER BY faltas DESC, ultima_falta DESC, c.nome
  LIMIT 10
),
ultima_visita_cliente AS (
  SELECT
    a.cliente_id,
    c.nome,
    MAX(a.inicio) AS ultima_visita,
    COUNT(*)::int AS concluidos
  FROM agendamentos a
  JOIN clientes c ON c.id = a.cliente_id
  WHERE a.status = 'concluido'
  GROUP BY a.cliente_id, c.nome
),
clientes_sumidos AS (
  SELECT
    u.nome,
    u.ultima_visita,
    u.concluidos,
    FLOOR(EXTRACT(EPOCH FROM ($7::timestamptz - u.ultima_visita)) / 86400)::int
      AS dias_sem_voltar
  FROM ultima_visita_cliente u
  WHERE u.ultima_visita < $7::timestamptz - INTERVAL '30 days'
    AND NOT EXISTS (
      SELECT 1
      FROM agendamentos futuro
      WHERE futuro.cliente_id = u.cliente_id
        AND futuro.status = 'confirmado'
        AND futuro.inicio >= $7::timestamptz
    )
),
sumidos_resumo AS (
  SELECT
    COUNT(*)::int AS apos_30_dias,
    COUNT(*) FILTER (WHERE dias_sem_voltar >= 45)::int AS apos_45_dias,
    COUNT(*) FILTER (WHERE dias_sem_voltar >= 60)::int AS apos_60_dias
  FROM clientes_sumidos
),
funcionamento_bruto AS (
  SELECT
    b.id AS barbeiro_id,
    d.data,
    (d.data + h.abre) AT TIME ZONE $6 AS inicio,
    (d.data + h.fecha) AT TIME ZONE $6 AS fim
  FROM dias d
  JOIN barbeiros b ON b.ativo = TRUE
  JOIN horarios_funcionamento h
    ON h.barbeiro_id = b.id
   AND h.dia_semana = EXTRACT(DOW FROM d.data)::int
),
funcionamento_unido AS (
  SELECT
    barbeiro_id,
    data,
    unnest(range_agg(tstzrange(inicio, fim))) AS intervalo
  FROM funcionamento_bruto
  GROUP BY barbeiro_id, data
),
bloqueios_recortados AS (
  SELECT
    f.barbeiro_id,
    f.data,
    tstzrange(
      GREATEST(lower(f.intervalo), b.inicio),
      LEAST(upper(f.intervalo), b.fim)
    ) AS intervalo
  FROM funcionamento_unido f
  JOIN bloqueios b
    ON (b.barbeiro_id IS NULL OR b.barbeiro_id = f.barbeiro_id)
   AND tstzrange(b.inicio, b.fim) && f.intervalo
),
bloqueios_unidos AS (
  SELECT
    barbeiro_id,
    data,
    unnest(range_agg(intervalo)) AS intervalo
  FROM bloqueios_recortados
  WHERE NOT isempty(intervalo)
  GROUP BY barbeiro_id, data
),
ocupados_recortados AS (
  SELECT
    f.barbeiro_id,
    f.data,
    tstzrange(
      GREATEST(lower(f.intervalo), a.inicio),
      LEAST(upper(f.intervalo), a.fim)
    ) AS intervalo
  FROM funcionamento_unido f
  JOIN agendamentos a
    ON a.barbeiro_id = f.barbeiro_id
   AND a.status IN ('confirmado', 'concluido')
   AND tstzrange(a.inicio, a.fim) && f.intervalo
),
ocupados_unidos AS (
  SELECT
    barbeiro_id,
    data,
    unnest(range_agg(intervalo)) AS intervalo
  FROM ocupados_recortados
  WHERE NOT isempty(intervalo)
  GROUP BY barbeiro_id, data
),
ocupacao_resumo AS (
  SELECT
    COALESCE((
      SELECT SUM(EXTRACT(EPOCH FROM (upper(intervalo) - lower(intervalo))) / 60)
      FROM funcionamento_unido
    ), 0)::double precision AS minutos_funcionamento,
    COALESCE((
      SELECT SUM(EXTRACT(EPOCH FROM (upper(intervalo) - lower(intervalo))) / 60)
      FROM bloqueios_unidos
    ), 0)::double precision AS minutos_bloqueados,
    COALESCE((
      SELECT SUM(EXTRACT(EPOCH FROM (upper(intervalo) - lower(intervalo))) / 60)
      FROM ocupados_unidos
    ), 0)::double precision AS minutos_ocupados
)
SELECT
  (SELECT row_to_json(resumo_periodo) FROM resumo_periodo) AS resumo,
  (SELECT row_to_json(resumo_anterior) FROM resumo_anterior) AS anterior,
  (SELECT row_to_json(ocupacao_resumo) FROM ocupacao_resumo) AS ocupacao,
  COALESCE((
    SELECT json_agg(row_to_json(por_dia) ORDER BY data) FROM por_dia
  ), '[]'::json) AS por_dia,
  COALESCE((
    SELECT json_agg(row_to_json(servicos_periodo)
                    ORDER BY quantidade DESC, receita_estimada_centavos DESC, nome)
    FROM servicos_periodo
  ), '[]'::json) AS servicos,
  COALESCE((
    SELECT json_agg(row_to_json(horarios_periodo) ORDER BY hora)
    FROM horarios_periodo
  ), '[]'::json) AS horarios,
  COALESCE((
    SELECT json_agg(row_to_json(dias_semana_periodo) ORDER BY dia_semana)
    FROM dias_semana_periodo
  ), '[]'::json) AS dias_semana,
  json_build_object(
    'novos', (SELECT novos FROM clientes_resumo),
    'voltaram', (SELECT voltaram FROM clientes_resumo),
    'mais_agendam', COALESCE((
      SELECT json_agg(row_to_json(mais_agendam)) FROM mais_agendam
    ), '[]'::json),
    'mais_faltam', COALESCE((
      SELECT json_agg(row_to_json(mais_faltam)) FROM mais_faltam
    ), '[]'::json),
    'sumidos', json_build_object(
      'apos_30_dias', (SELECT apos_30_dias FROM sumidos_resumo),
      'apos_45_dias', (SELECT apos_45_dias FROM sumidos_resumo),
      'apos_60_dias', (SELECT apos_60_dias FROM sumidos_resumo),
      'lista', COALESCE((
        SELECT json_agg(row_to_json(sumidos_lista))
        FROM (
          SELECT nome, ultima_visita, concluidos, dias_sem_voltar
          FROM clientes_sumidos
          ORDER BY dias_sem_voltar DESC, nome
          LIMIT 10
        ) sumidos_lista
      ), '[]'::json)
    )
  ) AS clientes
`

async function consultarRelatorio(periodo, executor, agora) {
  const { rows } = await executor(SQL_RELATORIO, [
    periodo.inicioUtc,
    periodo.fimUtc,
    periodo.inicioAnteriorUtc,
    periodo.dataInicio,
    periodo.dataFim,
    ambiente.FUSO_HORARIO,
    agora,
  ])
  return formatarRelatorio(rows[0] ?? {}, periodo, agora)
}

/**
 * Gera o relatório do período local informado. O cache curto com
 * coalescência evita repetir a agregação quando a tela é aberta ou
 * atualizada várias vezes; escritas de agenda/catálogo invalidam o
 * prefixo `relatorios:` junto com as estatísticas existentes.
 */
export async function gerarRelatorio(
  { dataInicio, dataFim } = {},
  executor = consultar,
  agora = new Date(),
) {
  const periodo = calcularPeriodoRelatorio({ dataInicio, dataFim })
  if (executor !== consultar) return consultarRelatorio(periodo, executor, agora)

  return cacheAplicacao.obter(
    `relatorios:${periodo.dataInicio}:${periodo.dataFim}`,
    CACHE_RELATORIO_MS,
    () => consultarRelatorio(periodo, executor, agora),
  )
}
