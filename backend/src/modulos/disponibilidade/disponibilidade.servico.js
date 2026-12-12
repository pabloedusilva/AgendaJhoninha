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
import { naoEncontrado } from '../../utilitarios/erros.js'

const ANTECEDENCIA_MINIMA_MINUTOS = 30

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

/** Intervalos ocupados (agendamentos ativos + bloqueios) que tocam o dia. */
async function intervalosOcupados(barbeiroId, data) {
  const inicioDia = localParaUtc(data, '00:00')
  const fimDia = new Date(inicioDia.getTime() + 24 * 60 * 60 * 1000)
  const { rows } = await consultar(
    `SELECT inicio, fim FROM agendamentos
      WHERE barbeiro_id = $1 AND status IN ('confirmado', 'concluido')
        AND inicio < $3 AND fim > $2
     UNION ALL
     SELECT inicio, fim FROM bloqueios
      WHERE (barbeiro_id = $1 OR barbeiro_id IS NULL)
        AND inicio < $3 AND fim > $2`,
    [barbeiroId, inicioDia, fimDia],
  )
  return rows.map((linha) => ({ inicio: new Date(linha.inicio), fim: new Date(linha.fim) }))
}

const sobrepoe = (inicioA, fimA, inicioB, fimB) => inicioA < fimB && inicioB < fimA

/**
 * Horários do dia com a marca de disponibilidade.
 * Retorna também os ocupados/passados para a interface poder mostrá-los
 * desabilitados sem que a grade mude de forma.
 */
export async function horariosDoDia({ barbeiroId, servicoId, data, agora = new Date() }) {
  const servico = await buscarServicoAtivo(servicoId)
  await buscarBarbeiroAtivo(barbeiroId)
  const [periodos, ocupados] = await Promise.all([
    periodosDoDia(barbeiroId, data),
    intervalosOcupados(barbeiroId, data),
  ])
  const limiteMinimo = new Date(agora.getTime() + ANTECEDENCIA_MINIMA_MINUTOS * 60_000)
  const horarios = []
  for (const periodo of periodos) {
    let atual = periodo.abre
    while (minutosDaHora(atual) + servico.duracao_minutos <= minutosDaHora(periodo.fecha)) {
      const inicio = localParaUtc(data, atual)
      const fim = new Date(inicio.getTime() + servico.duracao_minutos * 60_000)
      const livre = !ocupados.some((ocupado) => sobrepoe(inicio, fim, ocupado.inicio, ocupado.fim))
      horarios.push({
        hora: atual,
        disponivel: livre && inicio >= limiteMinimo,
      })
      atual = somarMinutosHora(atual, servico.duracao_minutos)
    }
  }
  return { data, duracaoMinutos: servico.duracao_minutos, horarios }
}

/** Confere, dentro da transação, se o intervalo cabe no funcionamento e está livre. */
export async function validarIntervaloAgendavel(cliente, { barbeiroId, data, hora, duracaoMinutos }) {
  const inicio = localParaUtc(data, hora)
  const fim = new Date(inicio.getTime() + duracaoMinutos * 60_000)
  const { rows: periodos } = await cliente.query(
    `SELECT abre::text AS abre, fecha::text AS fecha FROM horarios_funcionamento
      WHERE barbeiro_id = $1 AND dia_semana = $2`,
    [barbeiroId, diaDaSemanaLocal(data)],
  )
  const dentroDoFuncionamento = periodos.some((periodo) => {
    const abre = localParaUtc(data, periodo.abre.slice(0, 5))
    const fecha = localParaUtc(data, periodo.fecha.slice(0, 5))
    return inicio >= abre && fim <= fecha
  })
  if (!dentroDoFuncionamento) return { ok: false, motivo: 'fora_do_funcionamento' }
  const { rows: bloqueios } = await cliente.query(
    `SELECT 1 FROM bloqueios
      WHERE (barbeiro_id = $1 OR barbeiro_id IS NULL) AND inicio < $3 AND fim > $2
      LIMIT 1`,
    [barbeiroId, inicio, fim],
  )
  if (bloqueios.length > 0) return { ok: false, motivo: 'bloqueado' }
  return { ok: true, inicio, fim }
}

export { dataLocalDe }
