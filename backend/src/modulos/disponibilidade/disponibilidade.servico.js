/**
 * Cálculo de disponibilidade de horários.
 *
 * Os horários oferecidos nascem dos períodos de funcionamento do
 * barbeiro no dia da semana, com passo igual à duração do serviço,
 * e são removidos quando colidem com agendamentos ativos, bloqueios
 * ou já passaram. A grade é ancorada no início de cada período, então
 * nenhum horário "some" por causa de um agendamento vizinho: os demais
 * continuam exatamente nos mesmos lugares.
 */
import { consultar } from '../../database/conexao.js'
import { dataLocalDe, diaDaSemanaLocal, localParaUtc, minutosDaHora, somarMinutosHora } from '../../utilitarios/datas.js'
import { naoEncontrado, requisicaoInvalida } from '../../utilitarios/erros.js'
import { cacheAplicacao } from '../../utilitarios/cache.js'
import { ambiente } from '../../config/ambiente.js'

const ANTECEDENCIA_MINIMA_MINUTOS = 30
// Grade em cache por poucos segundos, com coalescência: clicar em
// várias datas ou muitos clientes ao mesmo tempo não vira uma
// enxurrada de consultas. A garantia final continua sendo a
// constraint do banco na criação (409 tratado na tela), e toda
// escrita de agendamento/bloqueio invalida este cache na hora.
const CACHE_DISPONIBILIDADE_MS = 5_000

export async function buscarBarbeiroAtivo(barbeiroId) {
  const { rows } = await consultar(
    'SELECT id, nome, especialidade, foto_url FROM barbeiros WHERE id = $1 AND ativo = TRUE',
    [barbeiroId],
  )
  if (!rows[0]) throw naoEncontrado('Barbeiro')
  return rows[0]
}

export async function buscarServicoAtivo(servicoId) {
  const { rows } = await consultar(
    `SELECT id, nome, descricao, preco_centavos, duracao_minutos, imagem_url
       FROM servicos WHERE id = $1 AND ativo = TRUE`,
    [servicoId],
  )
  if (!rows[0]) throw naoEncontrado('Serviço')
  return rows[0]
}

/** Períodos de funcionamento do barbeiro numa data local. */
export async function periodosDoDia(barbeiroId, data) {
  const { rows } = await consultar(
    `SELECT abre::text AS abre, fecha::text AS fecha
       FROM horarios_funcionamento
      WHERE barbeiro_id = $1 AND dia_semana = $2
      ORDER BY abre`,
    [barbeiroId, diaDaSemanaLocal(data)],
  )
  return rows.map((linha) => ({ abre: linha.abre.slice(0, 5), fecha: linha.fecha.slice(0, 5) }))
}

const sobrepoe = (inicioA, fimA, inicioB, fimB) => inicioA < fimB && inicioB < fimA

/**
 * Horários do dia com a marca de disponibilidade.
 * Retorna também os ocupados/passados para a interface poder mostrá-los
 * desabilitados sem que a grade mude de forma.
 *
 * Uma única consulta traz serviço, existência do barbeiro, períodos
 * de funcionamento e intervalos ocupados (antes eram 4 consultas por
 * chamada, a rota pública mais acessada do sistema).
 */
export async function horariosDoDia({ barbeiroId, servicoId, data, agora = new Date() }) {
  // Janela válida igual à da criação (até 60 dias), com 1 dia de
  // folga para trás: data fora disso nem chega ao banco.
  const hoje = dataLocalDe(agora)
  const limitePassado = new Date(localParaUtc(hoje, '00:00').getTime() - 24 * 60 * 60 * 1000)
  const limiteFuturo = new Date(localParaUtc(hoje, '00:00').getTime() + 61 * 24 * 60 * 60 * 1000)
  const inicioPedido = localParaUtc(data, '00:00')
  if (inicioPedido < limitePassado || inicioPedido > limiteFuturo) {
    throw requisicaoInvalida('Data fora do período de agendamento.')
  }
  const chave = `disponibilidade:${barbeiroId}:${servicoId}:${data}`
  const base = await cacheAplicacao.obter(chave, CACHE_DISPONIBILIDADE_MS, async () => {
    const inicioDia = localParaUtc(data, '00:00')
    const fimDia = new Date(inicioDia.getTime() + 24 * 60 * 60 * 1000)
    const { rows } = await consultar(
      `SELECT
         (SELECT duracao_minutos FROM servicos WHERE id = $2 AND ativo = TRUE) AS duracao_minutos,
         EXISTS (SELECT 1 FROM barbeiros WHERE id = $1 AND ativo = TRUE) AS barbeiro_ativo,
         COALESCE((SELECT json_agg(json_build_object('abre', abre::text, 'fecha', fecha::text) ORDER BY abre)
                     FROM horarios_funcionamento
                    WHERE barbeiro_id = $1 AND dia_semana = $3), '[]'::json) AS periodos,
         COALESCE((SELECT json_agg(json_build_object('inicio', inicio, 'fim', fim, 'motivo', motivo))
                     FROM (SELECT inicio, fim, NULL::text as motivo FROM agendamentos
                            WHERE barbeiro_id = $1 AND status IN ('confirmado', 'concluido')
                              AND tstzrange(inicio, fim) && tstzrange($4, $5)
                           UNION ALL
                           SELECT inicio, fim, motivo FROM bloqueios
                            WHERE (barbeiro_id = $1 OR barbeiro_id IS NULL)
                              AND tstzrange(inicio, fim) && tstzrange($4, $5)) ocupados), '[]'::json) AS ocupados`,
      [barbeiroId, servicoId, diaDaSemanaLocal(data), inicioDia, fimDia],
    )
    const linha = rows[0]
    if (linha.duracao_minutos === null) throw naoEncontrado('Serviço')
    if (!linha.barbeiro_ativo) throw naoEncontrado('Barbeiro')
    return {
      duracaoMinutos: linha.duracao_minutos,
      periodos: linha.periodos.map((periodo) => ({
        abre: periodo.abre.slice(0, 5),
        fecha: periodo.fecha.slice(0, 5),
      })),
      ocupados: linha.ocupados.map((ocupado) => ({
        inicio: new Date(ocupado.inicio),
        fim: new Date(ocupado.fim),
        motivo: ocupado.motivo,
      })),
    }
  })
  // A marca de "já passou/antecedência" é calculada fora do cache,
  // sempre com o relógio da requisição atual.
  const limiteMinimo = new Date(agora.getTime() + ANTECEDENCIA_MINIMA_MINUTOS * 60_000)
  const horarios = []
  
  // Se não há períodos de funcionamento, retorna vazio
  if (base.periodos.length === 0) {
    return { data, duracaoMinutos: base.duracaoMinutos, horarios: [], motivo: null }
  }
  
  // Verifica se há bloqueio que cobre todos os períodos de funcionamento
  const inicioDia = localParaUtc(data, '00:00')
  const todosOsPeriodosBloqueados = base.periodos.every((periodo) => {
    const inicioPeriodo = localParaUtc(data, periodo.abre)
    const fimPeriodo = localParaUtc(data, periodo.fecha)
    
    // Verifica se algum bloqueio cobre completamente este período
    return base.ocupados.some((ocupado) => {
      return ocupado.inicio <= inicioPeriodo && ocupado.fim >= fimPeriodo
    })
  })
  
  if (todosOsPeriodosBloqueados) {
    // Encontra o bloqueio com motivo (se houver)
    const bloqueioComMotivo = base.ocupados.find((ocupado) => ocupado.motivo)
    return { 
      data, 
      duracaoMinutos: base.duracaoMinutos, 
      horarios: [],
      motivo: bloqueioComMotivo?.motivo || null
    }
  }
  
  for (const periodo of base.periodos) {
    let atual = periodo.abre
    while (minutosDaHora(atual) + base.duracaoMinutos <= minutosDaHora(periodo.fecha)) {
      const inicio = localParaUtc(data, atual)
      const fim = new Date(inicio.getTime() + base.duracaoMinutos * 60_000)
      const livre = !base.ocupados.some((ocupado) => sobrepoe(inicio, fim, ocupado.inicio, ocupado.fim))
      horarios.push({ hora: atual, disponivel: livre && inicio >= limiteMinimo })
      atual = somarMinutosHora(atual, base.duracaoMinutos)
    }
  }
  return { data, duracaoMinutos: base.duracaoMinutos, horarios, motivo: null }
}

/** Confere, dentro da transação, se o intervalo cabe no funcionamento e está livre. */
export async function validarIntervaloAgendavel(cliente, { barbeiroId, data, hora, duracaoMinutos }) {
  const inicio = localParaUtc(data, hora)
  const fim = new Date(inicio.getTime() + duracaoMinutos * 60_000)
  // Travas compartilhadas, sempre nesta ordem: criação de bloqueio
  // global ou do barbeiro espera esta transação terminar, mas dois
  // agendamentos continuam concorrentes entre si. Isso fecha a
  // corrida entre conferir o bloqueio e gravar o agendamento.
  await cliente.query(
    `SELECT pg_advisory_xact_lock_shared(hashtext($1)),
            pg_advisory_xact_lock_shared(hashtext($2))`,
    ['agenda:global', `agenda:barbeiro:${barbeiroId}`],
  )
  const { rows } = await cliente.query(
    `SELECT
       EXISTS (SELECT 1 FROM horarios_funcionamento
                WHERE barbeiro_id = $1 AND dia_semana = $2
                  AND $3::timestamptz >= ($5::date + abre) AT TIME ZONE $6
                  AND $4::timestamptz <= ($5::date + fecha) AT TIME ZONE $6) AS dentro_do_funcionamento,
       EXISTS (SELECT 1 FROM bloqueios
                WHERE (barbeiro_id = $1 OR barbeiro_id IS NULL)
                  AND inicio < $4 AND fim > $3) AS bloqueado`,
    [barbeiroId, diaDaSemanaLocal(data), inicio, fim, data, ambiente.FUSO_HORARIO],
  )
  if (!rows[0].dentro_do_funcionamento) return { ok: false, motivo: 'fora_do_funcionamento' }
  if (rows[0].bloqueado) return { ok: false, motivo: 'bloqueado' }
  return { ok: true, inicio, fim }
}

export { dataLocalDe }

/** Barbeiro e serviço ativos numa única consulta (criação de agendamento). */
export async function buscarBarbeiroEServicoAtivos(barbeiroId, servicoId) {
  const { rows } = await consultar(
    `SELECT
       (SELECT row_to_json(b) FROM (SELECT id, nome, especialidade, foto_url
          FROM barbeiros WHERE id = $1 AND ativo = TRUE) b) AS barbeiro,
       (SELECT row_to_json(s) FROM (SELECT id, nome, descricao, preco_centavos, duracao_minutos, imagem_url
          FROM servicos WHERE id = $2 AND ativo = TRUE) s) AS servico`,
    [barbeiroId, servicoId],
  )
  if (!rows[0].barbeiro) throw naoEncontrado('Barbeiro')
  if (!rows[0].servico) throw naoEncontrado('Serviço')
  return { barbeiro: rows[0].barbeiro, servico: rows[0].servico }
}
