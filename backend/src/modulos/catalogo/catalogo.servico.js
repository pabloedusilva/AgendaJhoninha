/**
 * Catálogo público e administração de barbeiros, serviços,
 * horários de funcionamento, bloqueios, perfil e notificações.
 */
import { consultar, comTransacao } from '../../database/conexao.js'
import { dataLocalDe, diaDaSemanaLocal, horaLocalDe, localParaUtc } from '../../utilitarios/datas.js'
import { naoEncontrado } from '../../utilitarios/erros.js'

export const formatarBarbeiro = (linha) => ({
  id: linha.id,
  nome: linha.nome,
  especialidade: linha.especialidade,
  fotoUrl: linha.foto_url ?? undefined,
  ativo: linha.ativo,
})

export const formatarServico = (linha) => ({
  id: linha.id,
  nome: linha.nome,
  descricao: linha.descricao ?? undefined,
  precoCentavos: linha.preco_centavos,
  preco: linha.preco_centavos / 100,
  duracaoMinutos: linha.duracao_minutos,
  imagemUrl: linha.imagem_url ?? undefined,
  ativo: linha.ativo,
})

export async function listarBarbeiros({ apenasAtivos = true } = {}) {
  const { rows } = await consultar(
    `SELECT * FROM barbeiros ${apenasAtivos ? 'WHERE ativo = TRUE' : ''} ORDER BY ordem, nome`,
  )
  return rows.map(formatarBarbeiro)
}

export async function listarServicos({ apenasAtivos = true } = {}) {
  const { rows } = await consultar(
    `SELECT * FROM servicos ${apenasAtivos ? 'WHERE ativo = TRUE' : ''} ORDER BY ordem, nome`,
  )
  return rows.map(formatarServico)
}

export async function criarBarbeiro(dados) {
  const { rows } = await consultar(
    `INSERT INTO barbeiros (nome, especialidade, foto_url, ordem)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [dados.nome, dados.especialidade ?? 'Barbeiro', dados.fotoUrl ?? null, dados.ordem ?? 0],
  )
  // Barbeiro novo nasce com o funcionamento padrão da casa
  // (segunda a sábado, 08:00-12:00 e 14:00-20:00), editável no painel.
  await comTransacao(async (cliente) => {
    for (let dia = 1; dia <= 6; dia += 1) {
      await cliente.query(
        `INSERT INTO horarios_funcionamento (barbeiro_id, dia_semana, abre, fecha)
         VALUES ($1, $2, '08:00', '12:00'), ($1, $2, '14:00', '20:00')
         ON CONFLICT DO NOTHING`,
        [rows[0].id, dia],
      )
    }
  })
  return formatarBarbeiro(rows[0])
}

export async function atualizarBarbeiro(id, dados) {
  const { rows } = await consultar(
    `UPDATE barbeiros SET
       nome = COALESCE($2, nome),
       especialidade = COALESCE($3, especialidade),
       foto_url = COALESCE($4, foto_url),
       ativo = COALESCE($5, ativo),
       ordem = COALESCE($6, ordem),
       atualizado_em = now()
     WHERE id = $1 RETURNING *`,
    [id, dados.nome ?? null, dados.especialidade ?? null, dados.fotoUrl ?? null, dados.ativo ?? null, dados.ordem ?? null],
  )
  if (!rows[0]) throw naoEncontrado('Barbeiro')
  return formatarBarbeiro(rows[0])
}

export async function criarServico(dados) {
  const { rows } = await consultar(
    `INSERT INTO servicos (nome, descricao, preco_centavos, duracao_minutos, imagem_url, ordem)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [dados.nome, dados.descricao ?? null, dados.precoCentavos, dados.duracaoMinutos, dados.imagemUrl ?? null, dados.ordem ?? 0],
  )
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
     WHERE id = $1 RETURNING *`,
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
}

/** Substitui todos os períodos de funcionamento do barbeiro. */
export async function definirFuncionamento(barbeiroId, periodos) {
  const existe = await consultar('SELECT 1 FROM barbeiros WHERE id = $1', [barbeiroId])
  if (!existe.rows[0]) throw naoEncontrado('Barbeiro')
  await comTransacao(async (cliente) => {
    await cliente.query('DELETE FROM horarios_funcionamento WHERE barbeiro_id = $1', [barbeiroId])
    for (const periodo of periodos) {
      await cliente.query(
        `INSERT INTO horarios_funcionamento (barbeiro_id, dia_semana, abre, fecha)
         VALUES ($1, $2, $3, $4)`,
        [barbeiroId, periodo.diaSemana, periodo.abre, periodo.fecha],
      )
    }
  })
  return listarFuncionamento(barbeiroId)
}

export async function listarBloqueios() {
  const { rows } = await consultar(
    `SELECT b.id, b.barbeiro_id, ba.nome AS barbeiro_nome, b.inicio, b.fim, b.motivo
       FROM bloqueios b LEFT JOIN barbeiros ba ON ba.id = b.barbeiro_id
      WHERE b.fim > now() ORDER BY b.inicio`,
  )
  return rows.map((linha) => ({
    id: linha.id,
    barbeiroId: linha.barbeiro_id ?? undefined,
    barbeiroNome: linha.barbeiro_nome ?? undefined,
    inicio: new Date(linha.inicio).toISOString(),
    fim: new Date(linha.fim).toISOString(),
    data: dataLocalDe(new Date(linha.inicio)),
    horaInicio: horaLocalDe(new Date(linha.inicio)),
    horaFim: horaLocalDe(new Date(linha.fim)),
    motivo: linha.motivo ?? undefined,
  }))
}

export async function criarBloqueio({ barbeiroId, data, horaInicio, horaFim, motivo }) {
  const { rows } = await consultar(
    `INSERT INTO bloqueios (barbeiro_id, inicio, fim, motivo)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [barbeiroId ?? null, localParaUtc(data, horaInicio), localParaUtc(data, horaFim), motivo ?? null],
  )
  const bloqueios = await listarBloqueios()
  return bloqueios.find((bloqueio) => bloqueio.id === rows[0].id)
}

export async function removerBloqueio(id) {
  const { rowCount } = await consultar('DELETE FROM bloqueios WHERE id = $1', [id])
  if (rowCount === 0) throw naoEncontrado('Bloqueio')
}

const PERFIL_PADRAO = {
  nome: 'Jhoninha do Corte',
  slogan: 'Agende seu horário',
  telefone: '',
  whatsapp: '',
  instagram: '',
  endereco: '',
}

export async function obterPerfil() {
  const { rows } = await consultar("SELECT valor FROM configuracoes WHERE chave = 'perfil'")
  return { ...PERFIL_PADRAO, ...(rows[0]?.valor ?? {}) }
}

export async function atualizarPerfil(perfil) {
  const atual = await obterPerfil()
  const novo = { ...atual, ...perfil }
  await consultar(
    `INSERT INTO configuracoes (chave, valor) VALUES ('perfil', $1)
     ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = now()`,
    [JSON.stringify(novo)],
  )
  return novo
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
  return { ...perfil, abertaAgora, horarios }
}

export async function listarNotificacoes(limite = 50) {
  const { rows } = await consultar(
    `SELECT id, tipo, titulo, mensagem, agendamento_id, lida, criado_em
       FROM notificacoes ORDER BY criado_em DESC LIMIT $1`,
    [limite],
  )
  return rows.map((linha) => ({
    id: linha.id,
    tipo: linha.tipo,
    titulo: linha.titulo,
    mensagem: linha.mensagem,
    agendamentoId: linha.agendamento_id ?? undefined,
    lida: linha.lida,
    criadoEm: new Date(linha.criado_em).toISOString(),
  }))
}

export async function marcarNotificacaoLida(id) {
  const { rowCount } = await consultar('UPDATE notificacoes SET lida = TRUE WHERE id = $1', [id])
  if (rowCount === 0) throw naoEncontrado('Notificação')
}

export async function estatisticas() {
  const hoje = dataLocalDe(new Date())
  const inicioHoje = localParaUtc(hoje, '00:00')
  const fimHoje = new Date(inicioHoje.getTime() + 24 * 60 * 60 * 1000)
  const inicioMes = localParaUtc(`${hoje.slice(0, 8)}01`, '00:00')
  const { rows } = await consultar(
    `SELECT
       COUNT(*) FILTER (WHERE inicio >= $1 AND inicio < $2 AND status = 'confirmado')::int AS hoje_confirmados,
       COUNT(*) FILTER (WHERE inicio >= $1 AND inicio < $2 AND status = 'concluido')::int AS hoje_concluidos,
       COUNT(*) FILTER (WHERE inicio >= $3 AND status = 'concluido')::int AS mes_concluidos,
       COALESCE(SUM(preco_centavos) FILTER (WHERE inicio >= $3 AND status = 'concluido'), 0)::int AS mes_receita_centavos,
       COUNT(*) FILTER (WHERE status = 'confirmado' AND inicio >= now())::int AS proximos
     FROM agendamentos`,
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
