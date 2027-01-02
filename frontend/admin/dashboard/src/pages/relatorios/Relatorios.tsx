import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  mensagemDeErro,
  obterRelatorio,
  type RelatorioApi,
} from '../../lib/api'

type Preset = 'hoje' | 'semana' | 'mes' | 'personalizado'

interface Periodo {
  dataInicio: string
  dataFim: string
}

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
const DIA_MS = 24 * 60 * 60 * 1000

function hojeNaBarbearia(): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const valores = Object.fromEntries(partes.map((parte) => [parte.type, parte.value]))
  return `${valores.year}-${valores.month}-${valores.day}`
}

function somarDias(data: string, dias: number): string {
  return new Date(Date.parse(`${data}T00:00:00Z`) + dias * DIA_MS)
    .toISOString()
    .slice(0, 10)
}

function periodoDoPreset(preset: Exclude<Preset, 'personalizado'>): Periodo {
  const hoje = hojeNaBarbearia()
  if (preset === 'hoje') return { dataInicio: hoje, dataFim: hoje }
  if (preset === 'mes') {
    const [ano, mes] = hoje.split('-').map(Number)
    const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate()
    return {
      dataInicio: `${hoje.slice(0, 8)}01`,
      dataFim: `${hoje.slice(0, 8)}${String(ultimoDia).padStart(2, '0')}`,
    }
  }

  const diaSemana = new Date(`${hoje}T12:00:00Z`).getUTCDay()
  const distanciaSegunda = diaSemana === 0 ? 6 : diaSemana - 1
  const segunda = somarDias(hoje, -distanciaSegunda)
  return { dataInicio: segunda, dataFim: somarDias(segunda, 6) }
}

function formatarData(data: string | null): string {
  if (!data) return '—'
  const [ano, mes, dia] = data.split('-')
  return `${dia}/${mes}/${ano}`
}

function formatarMoeda(centavos: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(centavos / 100)
}

function formatarPercentual(valor: number | null): string {
  if (valor === null) return '—'
  return new Intl.NumberFormat('pt-BR', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(valor)
}

function formatarMinutos(minutos: number): string {
  if (minutos < 60) return `${minutos} min`
  const horas = Math.floor(minutos / 60)
  const resto = minutos % 60
  return resto === 0 ? `${horas}h` : `${horas}h ${resto}min`
}

function textoComparacao(valor: number | null, inverter = false): { texto: string; classe: string } {
  if (valor === null) return { texto: 'Sem base no período anterior', classe: 'text-text-dim' }
  if (valor === 0) return { texto: 'Igual ao período anterior', classe: 'text-text-dim' }
  const subiu = valor > 0
  const bom = inverter ? !subiu : subiu
  return {
    texto: `${subiu ? '↑' : '↓'} ${Math.abs(valor).toLocaleString('pt-BR', {
      maximumFractionDigits: 1,
    })}% vs. período anterior`,
    classe: bom ? 'text-emerald-400' : 'text-red-400',
  }
}

function Barra({
  valor,
  maximo,
  rotulo,
}: {
  valor: number
  maximo: number
  rotulo: string
}) {
  const percentual = maximo > 0 ? Math.min(100, (valor / maximo) * 100) : 0
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-surface"
      role="progressbar"
      aria-label={rotulo}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percentual)}
    >
      <div
        className="h-full rounded-full bg-gold transition-[width] duration-500"
        style={{ width: `${percentual}%` }}
      />
    </div>
  )
}

function CartaoResumo({
  titulo,
  valor,
  detalhe,
  comparacao,
  inverterComparacao = false,
  destaque = false,
}: {
  titulo: string
  valor: string
  detalhe?: string
  comparacao?: number | null
  inverterComparacao?: boolean
  destaque?: boolean
}) {
  const comparacaoFormatada =
    comparacao === undefined ? null : textoComparacao(comparacao, inverterComparacao)
  return (
    <article
      className={`stat-card card-hover group ${
        destaque
          ? 'border-gold/30 bg-gradient-to-br from-gold/5 via-bg-soft to-bg-soft shadow-lg shadow-gold/5'
          : ''
      }`}
    >
      <p className={`text-sm leading-tight ${destaque ? 'font-bold text-gold' : 'text-text-dim'}`}>
        {titulo}
      </p>
      <p
        className={`mt-3 whitespace-nowrap text-xl font-bold min-[420px]:text-2xl lg:text-3xl ${
          destaque ? 'text-gold' : 'text-text'
        }`}
      >
        {valor}
      </p>
      {detalhe && <p className="mt-1 text-xs text-text-dim">{detalhe}</p>}
      {comparacaoFormatada && (
        <p className={`mt-2 text-xs font-medium ${comparacaoFormatada.classe}`}>
          {comparacaoFormatada.texto}
        </p>
      )}
    </article>
  )
}

function TituloSecao({ titulo, descricao }: { titulo: string; descricao?: string }) {
  return (
    <div>
      <h2 className="text-xl font-semibold text-text">{titulo}</h2>
      {descricao && <p className="mt-1 text-sm text-text-dim">{descricao}</p>}
    </div>
  )
}

function EstadoVazio({ texto }: { texto: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-8 text-center text-sm text-text-dim">
      {texto}
    </div>
  )
}

export default function Relatorios() {
  const periodoInicial = useMemo(() => periodoDoPreset('mes'), [])
  const [preset, setPreset] = useState<Preset>('mes')
  const [periodo, setPeriodo] = useState<Periodo>(periodoInicial)
  const [personalizado, setPersonalizado] = useState<Periodo>(periodoInicial)
  const [relatorio, setRelatorio] = useState<RelatorioApi | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [atualizando, setAtualizando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const sequenciaRequisicao = useRef(0)

  const carregar = useCallback(async (periodoSolicitado: Periodo) => {
    const sequencia = ++sequenciaRequisicao.current
    setAtualizando(true)
    setErro(null)
    try {
      const dados = await obterRelatorio(periodoSolicitado.dataInicio, periodoSolicitado.dataFim)
      if (sequencia !== sequenciaRequisicao.current) return
      setRelatorio(dados)
    } catch (error) {
      if (sequencia !== sequenciaRequisicao.current) return
      setErro(mensagemDeErro(error, 'Não foi possível carregar os relatórios.'))
    } finally {
      if (sequencia === sequenciaRequisicao.current) {
        setCarregando(false)
        setAtualizando(false)
      }
    }
  }, [])

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard'
    carregar(periodoInicial)
  }, [carregar, periodoInicial])

  const escolherPreset = (novoPreset: Preset) => {
    setPreset(novoPreset)
    if (novoPreset === 'personalizado') return
    const novoPeriodo = periodoDoPreset(novoPreset)
    setPeriodo(novoPeriodo)
    setPersonalizado(novoPeriodo)
    carregar(novoPeriodo)
  }

  const aplicarPersonalizado = (evento: React.FormEvent) => {
    evento.preventDefault()
    if (!personalizado.dataInicio || !personalizado.dataFim) {
      setErro('Escolha o primeiro e o último dia do relatório.')
      return
    }
    if (personalizado.dataFim < personalizado.dataInicio) {
      setErro('O dia final deve ser igual ou depois do dia inicial.')
      return
    }
    const dias =
      Math.round(
        (Date.parse(`${personalizado.dataFim}T00:00:00Z`) -
          Date.parse(`${personalizado.dataInicio}T00:00:00Z`)) /
          DIA_MS,
      ) + 1
    if (dias > 366) {
      setErro('O relatório pode abranger no máximo 366 dias por vez.')
      return
    }
    setPeriodo(personalizado)
    carregar(personalizado)
  }

  const horariosMaisProcurados = useMemo(
    () =>
      [...(relatorio?.horarios ?? [])]
        .filter((horario) => horario.agendamentos > 0)
        .sort((a, b) => b.agendamentos - a.agendamentos || a.hora.localeCompare(b.hora))
        .slice(0, 6),
    [relatorio],
  )
  const maiorDia = Math.max(1, ...(relatorio?.porDia.map((dia) => dia.concluidos) ?? [1]))
  const maiorServico = Math.max(
    1,
    ...(relatorio?.servicos.map((servico) => servico.quantidade) ?? [1]),
  )
  const maiorHorario = Math.max(
    1,
    ...horariosMaisProcurados.map((horario) => horario.agendamentos),
  )
  const maiorDiaSemana = Math.max(
    1,
    ...(relatorio?.diasSemana.map((dia) => dia.agendamentos) ?? [1]),
  )
  const classeCampo =
    'w-full rounded-xl border border-border bg-surface px-4 py-3 text-text outline-none transition focus:border-gold/60'

  return (
    <div className="grid gap-8">
      <div className="animate-fade-in">
        <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">Relatórios</h1>
        <p className="text-text-dim">
          Resultado, ocupação, serviços e clientes da barbearia
        </p>
      </div>

      <section className="card grid gap-5 animate-fade-in-delayed" aria-label="Período do relatório">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TituloSecao
            titulo="Período"
            descricao={
              relatorio
                ? `${formatarData(relatorio.periodo.dataInicio)} até ${formatarData(
                    relatorio.periodo.dataFim,
                  )}`
                : 'Escolha o intervalo que deseja analisar'
            }
          />
          {atualizando && !carregando && (
            <span className="text-sm text-gold" role="status">
              Atualizando…
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Períodos prontos">
          {(
            [
              ['hoje', 'Hoje'],
              ['semana', 'Semana'],
              ['mes', 'Mês'],
              ['personalizado', 'Personalizado'],
            ] as const
          ).map(([valor, rotulo]) => (
            <button
              key={valor}
              type="button"
              aria-pressed={preset === valor}
              onClick={() => escolherPreset(valor)}
              className={`rounded-xl border px-3 py-2.5 text-sm transition ${
                preset === valor
                  ? 'border-gold bg-gold font-semibold text-[#1b1408]'
                  : 'border-border bg-surface text-text-dim hover:border-gold/50 hover:text-text'
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>

        {preset === 'personalizado' && (
          <form onSubmit={aplicarPersonalizado} className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="grid gap-2">
              <span className="text-sm font-medium text-text-dim">Primeiro dia</span>
              <input
                type="date"
                className={classeCampo}
                value={personalizado.dataInicio}
                onChange={(evento) =>
                  setPersonalizado((atual) => ({ ...atual, dataInicio: evento.target.value }))
                }
                required
              />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-medium text-text-dim">Último dia</span>
              <input
                type="date"
                className={classeCampo}
                value={personalizado.dataFim}
                min={personalizado.dataInicio || undefined}
                onChange={(evento) =>
                  setPersonalizado((atual) => ({ ...atual, dataFim: evento.target.value }))
                }
                required
              />
            </label>
            <button type="submit" className="btn btn-primary py-3" disabled={atualizando}>
              Aplicar
            </button>
          </form>
        )}
      </section>

      {carregando ? (
        <div className="card text-center py-16" role="status">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-text-dim">Carregando relatórios…</p>
        </div>
      ) : erro && !relatorio ? (
        <div className="card text-center py-12">
          <p className="text-text font-semibold mb-2">Erro ao carregar os relatórios</p>
          <p className="text-text-dim mb-6">{erro}</p>
          <button type="button" onClick={() => carregar(periodo)} className="btn btn-primary">
            Tentar novamente
          </button>
        </div>
      ) : relatorio ? (
        <>
          {erro && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300" role="alert">
              {erro} Os dados abaixo são da última leitura concluída.
            </div>
          )}

          <section className="grid grid-cols-2 gap-4 md:grid-cols-3 md:gap-6 animate-fade-in-delayed" aria-label="Resumo do período">
            <CartaoResumo
              titulo="Receita estimada"
              valor={formatarMoeda(relatorio.resumo.receitaEstimadaCentavos)}
              detalhe="Preço gravado nos concluídos"
              comparacao={relatorio.resumo.comparacao.receitaEstimadaCentavos}
              destaque
            />
            <CartaoResumo
              titulo="Concluídos"
              valor={String(relatorio.resumo.concluidos)}
              detalhe={`${relatorio.resumo.total} agendamentos no período`}
              comparacao={relatorio.resumo.comparacao.concluidos}
            />
            <CartaoResumo
              titulo="Ticket médio"
              valor={formatarMoeda(relatorio.resumo.ticketMedioCentavos)}
              detalhe="Por atendimento concluído"
              comparacao={relatorio.resumo.comparacao.ticketMedioCentavos}
            />
            <CartaoResumo
              titulo="Faltas"
              valor={String(relatorio.resumo.faltas)}
              detalhe={`${formatarPercentual(relatorio.resumo.taxaFalta)} dos atendimentos decididos`}
              comparacao={relatorio.resumo.comparacao.faltas}
              inverterComparacao
            />
            <CartaoResumo
              titulo="Cancelados"
              valor={String(relatorio.resumo.cancelados)}
              detalhe={`${formatarPercentual(relatorio.resumo.taxaCancelamento)} do total`}
            />
            <CartaoResumo
              titulo="Ocupação"
              valor={formatarPercentual(relatorio.ocupacao.taxa)}
              detalhe={`${formatarMinutos(relatorio.ocupacao.minutosOcupados)} ocupados`}
            />
          </section>

          <section className="card grid gap-6 animate-fade-in-delayed" aria-label="Atendimentos por dia">
            <TituloSecao
              titulo="Atendimentos concluídos por dia"
              descricao="Cada barra representa um dia do período escolhido"
            />
            {relatorio.resumo.total === 0 ? (
              <EstadoVazio texto="Nenhum agendamento neste período." />
            ) : (
              <div className="overflow-x-auto pb-2">
                <div
                  className="flex h-48 min-w-full items-end gap-1.5"
                  style={{ minWidth: `${Math.max(320, relatorio.porDia.length * 32)}px` }}
                  role="img"
                  aria-label={`Gráfico de concluídos entre ${formatarData(
                    relatorio.periodo.dataInicio,
                  )} e ${formatarData(relatorio.periodo.dataFim)}`}
                >
                  {relatorio.porDia.map((dia) => (
                    <div key={dia.data} className="flex min-w-[26px] flex-1 flex-col items-center gap-2">
                      <span className="text-xs font-semibold text-text">{dia.concluidos}</span>
                      <div className="flex h-32 w-full items-end rounded-t-lg bg-surface">
                        <div
                          className="w-full rounded-t-lg bg-gold transition-[height] duration-500"
                          style={{ height: `${(dia.concluidos / maiorDia) * 100}%` }}
                          title={`${formatarData(dia.data)}: ${dia.concluidos} concluídos, ${formatarMoeda(
                            dia.receitaEstimadaCentavos,
                          )}`}
                        />
                      </div>
                      <span className="whitespace-nowrap text-[10px] text-text-dim">
                        {dia.data.slice(8, 10)}/{dia.data.slice(5, 7)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <div className="grid gap-6 xl:grid-cols-2">
            <section className="card grid content-start gap-6" aria-label="Ocupação da agenda">
              <TituloSecao
                titulo="Ocupação da agenda"
                descricao="Funcionamento atual, descontando bloqueios do período"
              />
              <div>
                <div className="mb-2 flex items-end justify-between gap-3">
                  <span className="text-3xl font-bold text-gold">
                    {formatarPercentual(relatorio.ocupacao.taxa)}
                  </span>
                  <span className="text-sm text-text-dim">
                    {formatarMinutos(relatorio.ocupacao.minutosLivres)} livres
                  </span>
                </div>
                <Barra
                  valor={relatorio.ocupacao.minutosOcupados}
                  maximo={relatorio.ocupacao.minutosDisponiveis}
                  rotulo="Taxa de ocupação da agenda"
                />
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {[
                  ['Funcionamento', relatorio.ocupacao.minutosFuncionamento],
                  ['Bloqueado', relatorio.ocupacao.minutosBloqueados],
                  ['Disponível', relatorio.ocupacao.minutosDisponiveis],
                  ['Ocupado', relatorio.ocupacao.minutosOcupados],
                ].map(([rotulo, minutos]) => (
                  <div key={rotulo} className="rounded-xl border border-border bg-surface px-4 py-3">
                    <dt className="text-text-dim">{rotulo}</dt>
                    <dd className="mt-1 font-semibold text-text">{formatarMinutos(Number(minutos))}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="card grid content-start gap-6" aria-label="Serviços mais feitos">
              <TituloSecao titulo="Serviços mais feitos" descricao="Somente atendimentos concluídos" />
              {relatorio.servicos.length === 0 ? (
                <EstadoVazio texto="Nenhum serviço concluído neste período." />
              ) : (
                <div className="grid gap-5">
                  {relatorio.servicos.map((servico) => (
                    <div key={servico.id} className="grid gap-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="font-semibold text-text">{servico.nome}</p>
                        <p className="text-sm text-gold">{formatarMoeda(servico.receitaEstimadaCentavos)}</p>
                      </div>
                      <Barra
                        valor={servico.quantidade}
                        maximo={maiorServico}
                        rotulo={`${servico.nome}: ${servico.quantidade} atendimentos`}
                      />
                      <p className="text-xs text-text-dim">
                        {servico.quantidade} atendimentos · {formatarMinutos(servico.minutos)} ·{' '}
                        {formatarPercentual(servico.participacaoReceita)} da receita estimada
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card grid content-start gap-6" aria-label="Horários mais procurados">
              <TituloSecao
                titulo="Horários mais procurados"
                descricao="Agendamentos que não foram cancelados"
              />
              {horariosMaisProcurados.length === 0 ? (
                <EstadoVazio texto="Nenhum horário procurado neste período." />
              ) : (
                <div className="grid gap-5">
                  {horariosMaisProcurados.map((horario) => (
                    <div key={horario.hora} className="grid gap-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="font-semibold text-text">{horario.hora}</p>
                        <p className="text-sm text-text-dim">{horario.agendamentos} agendamentos</p>
                      </div>
                      <Barra
                        valor={horario.agendamentos}
                        maximo={maiorHorario}
                        rotulo={`${horario.hora}: ${horario.agendamentos} agendamentos`}
                      />
                      <p className="text-xs text-text-dim">
                        {horario.concluidos} concluídos · {horario.faltas} faltas
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card grid content-start gap-6" aria-label="Dias da semana">
              <TituloSecao titulo="Dias da semana" descricao="Procura e receita estimada por dia" />
              <div className="grid gap-5">
                {relatorio.diasSemana.map((dia) => (
                  <div key={dia.diaSemana} className="grid gap-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-semibold text-text">{DIAS_SEMANA[dia.diaSemana]}</p>
                      <p className="text-sm text-text-dim">
                        {dia.agendamentos} agendamentos · {formatarMoeda(dia.receitaEstimadaCentavos)}
                      </p>
                    </div>
                    <Barra
                      valor={dia.agendamentos}
                      maximo={maiorDiaSemana}
                      rotulo={`${DIAS_SEMANA[dia.diaSemana]}: ${dia.agendamentos} agendamentos`}
                    />
                  </div>
                ))}
              </div>
            </section>
          </div>

          <section className="grid gap-6" aria-label="Clientes">
            <TituloSecao titulo="Clientes" descricao="Movimento do período e quem está sem voltar" />
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5 md:gap-6">
              <CartaoResumo titulo="Novos" valor={String(relatorio.clientes.novos)} detalhe="Primeiro agendamento" />
              <CartaoResumo titulo="Voltaram" valor={String(relatorio.clientes.voltaram)} detalhe="Já tinham concluído antes" />
              <CartaoResumo titulo="Sem voltar há 30 dias" valor={String(relatorio.clientes.sumidos.apos30Dias)} />
              <CartaoResumo titulo="Sem voltar há 45 dias" valor={String(relatorio.clientes.sumidos.apos45Dias)} />
              <CartaoResumo titulo="Sem voltar há 60 dias" valor={String(relatorio.clientes.sumidos.apos60Dias)} />
            </div>

            <div className="grid gap-6 xl:grid-cols-3">
              <section className="card grid content-start gap-5" aria-label="Clientes que mais agendam">
                <h3 className="text-lg font-semibold text-text">Quem mais agenda</h3>
                {relatorio.clientes.maisAgendam.length === 0 ? (
                  <EstadoVazio texto="Nenhum cliente neste período." />
                ) : (
                  <ol className="grid gap-4">
                    {relatorio.clientes.maisAgendam.map((cliente, indice) => (
                      <li key={`${cliente.nome}-${indice}`} className="flex gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gold/40 bg-gold/10 text-sm font-bold text-gold">
                          {indice + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-text">{cliente.nome}</p>
                          <p className="text-xs text-text-dim">
                            {cliente.agendamentos} agendamentos · {cliente.concluidos} concluídos ·{' '}
                            {formatarMoeda(cliente.receitaEstimadaCentavos)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              <section className="card grid content-start gap-5" aria-label="Clientes que mais faltam">
                <h3 className="text-lg font-semibold text-text">Quem mais falta</h3>
                {relatorio.clientes.maisFaltam.length === 0 ? (
                  <EstadoVazio texto="Nenhuma falta neste período." />
                ) : (
                  <ol className="grid gap-4">
                    {relatorio.clientes.maisFaltam.map((cliente, indice) => (
                      <li key={`${cliente.nome}-${indice}`} className="flex gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-red-500/40 bg-red-500/10 text-sm font-bold text-red-400">
                          {cliente.faltas}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-text">{cliente.nome}</p>
                          <p className="text-xs text-text-dim">
                            Última falta em {formatarData(cliente.ultimaFalta)} · {cliente.concluidos} concluídos
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              <section className="card grid content-start gap-5" aria-label="Clientes sem voltar">
                <h3 className="text-lg font-semibold text-text">Sem voltar</h3>
                {relatorio.clientes.sumidos.lista.length === 0 ? (
                  <EstadoVazio texto="Nenhum cliente há 30 dias ou mais sem voltar." />
                ) : (
                  <ol className="grid gap-4">
                    {relatorio.clientes.sumidos.lista.map((cliente, indice) => (
                      <li key={`${cliente.nome}-${indice}`} className="flex gap-3">
                        <span className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface px-2 text-xs font-bold text-gold">
                          {cliente.diasSemVoltar}d
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-text">{cliente.nome}</p>
                          <p className="text-xs text-text-dim">
                            Última visita em {formatarData(cliente.ultimaVisita)} · {cliente.concluidos} concluídos
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </section>

          <p className="text-xs leading-relaxed text-text-dim">
            Receita estimada usa o preço gravado em cada agendamento concluído e não confirma a forma
            de pagamento. A ocupação usa os horários de funcionamento atuais, descontando os bloqueios
            registrados no período. Clientes com agendamento futuro confirmado não entram na lista de
            quem está sem voltar.
          </p>
        </>
      ) : null}
    </div>
  )
}
