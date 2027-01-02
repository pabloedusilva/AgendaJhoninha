import { useEffect, useState, useCallback } from 'react'
import { useNotification } from '../../contexts/NotificationContext'
import { DeleteConfirmModal } from '../../components/ui/modals'
import {
  criarBloqueio,
  definirFuncionamento,
  ErroApi,
  hojeLocal,
  listarBarbeiros,
  listarBloqueios,
  mensagemDeErro,
  obterFuncionamento,
  removerBloqueio,
  type BarbeiroApi,
  type BloqueioApi,
  type NovoBloqueio,
  type PeriodoFuncionamento,
} from '../../lib/api'

interface DaySchedule {
  enabled: boolean
  openTime: string
  closeTime: string
  breakStart: string
  breakEnd: string
}

interface WorkingHours {
  monday: DaySchedule
  tuesday: DaySchedule
  wednesday: DaySchedule
  thursday: DaySchedule
  friday: DaySchedule
  saturday: DaySchedule
  sunday: DaySchedule
}

const dayNames = {
  monday: 'Segunda-feira',
  tuesday: 'Terça-feira',
  wednesday: 'Quarta-feira',
  thursday: 'Quinta-feira',
  friday: 'Sexta-feira',
  saturday: 'Sábado',
  sunday: 'Domingo'
}

// Ordem de exibição da tela -> diaSemana da API (0 = domingo)
const DIA_SEMANA: Record<keyof WorkingHours, number> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 0
}

const diaFechado = (): DaySchedule => ({
  enabled: false,
  openTime: '08:00',
  closeTime: '18:00',
  breakStart: '',
  breakEnd: ''
})

const horariosVazios = (): WorkingHours => ({
  monday: diaFechado(),
  tuesday: diaFechado(),
  wednesday: diaFechado(),
  thursday: diaFechado(),
  friday: diaFechado(),
  saturday: diaFechado(),
  sunday: diaFechado()
})

/**
 * A API guarda períodos por dia (ex.: 08:00-12:00 e 14:00-20:00).
 * A tela mostra abertura, pausa e fechamento: a pausa é o intervalo
 * entre o primeiro e o segundo período do dia.
 */
function periodosParaTela(periodos: PeriodoFuncionamento[]): WorkingHours {
  const resultado = horariosVazios()
  ;(Object.keys(DIA_SEMANA) as (keyof WorkingHours)[]).forEach((dia) => {
    const doDia = periodos
      .filter((periodo) => periodo.diaSemana === DIA_SEMANA[dia])
      .sort((a, b) => a.abre.localeCompare(b.abre))
    if (doDia.length === 0) return
    resultado[dia] = {
      enabled: true,
      openTime: doDia[0].abre,
      closeTime: doDia[doDia.length - 1].fecha,
      breakStart: doDia.length > 1 ? doDia[0].fecha : '',
      breakEnd: doDia.length > 1 ? doDia[1].abre : ''
    }
  })
  return resultado
}

function telaParaPeriodos(hours: WorkingHours): PeriodoFuncionamento[] {
  const periodos: PeriodoFuncionamento[] = []
  ;(Object.keys(DIA_SEMANA) as (keyof WorkingHours)[]).forEach((dia) => {
    const schedule = hours[dia]
    if (!schedule.enabled) return
    const temPausa =
      schedule.breakStart &&
      schedule.breakEnd &&
      schedule.breakStart > schedule.openTime &&
      schedule.breakEnd > schedule.breakStart &&
      schedule.breakEnd < schedule.closeTime
    if (temPausa) {
      periodos.push({
        diaSemana: DIA_SEMANA[dia],
        abre: schedule.openTime,
        fecha: schedule.breakStart
      })
      periodos.push({
        diaSemana: DIA_SEMANA[dia],
        abre: schedule.breakEnd,
        fecha: schedule.closeTime
      })
    } else {
      periodos.push({
        diaSemana: DIA_SEMANA[dia],
        abre: schedule.openTime,
        fecha: schedule.closeTime
      })
    }
  })
  return periodos
}

type ModoBloqueio = 'um-dia' | 'periodo'

const formularioBloqueioVazio = () => ({
  modo: 'um-dia' as ModoBloqueio,
  barbeiroId: '',
  data: '',
  dataInicio: '',
  dataFim: '',
  diaInteiro: true,
  horaInicio: '',
  horaFim: '',
  motivo: ''
})

function somarDias(data: string, dias: number): string {
  const [ano, mes, dia] = data.split('-').map(Number)
  const resultado = new Date(Date.UTC(ano, mes - 1, dia + dias))
  return resultado.toISOString().slice(0, 10)
}

function diferencaDias(dataInicio: string, dataFim: string): number {
  return Math.round(
    (Date.parse(`${dataFim}T00:00:00Z`) - Date.parse(`${dataInicio}T00:00:00Z`)) / 86_400_000
  )
}

export default function WorkingHours() {
  const { showSuccess, showError } = useNotification()
  const [barbeiros, setBarbeiros] = useState<BarbeiroApi[]>([])
  const [barbeiroId, setBarbeiroId] = useState('')
  const [hours, setHours] = useState<WorkingHours>(horariosVazios)
  const [isLoading, setIsLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  // Bloqueios de agenda
  const [bloqueios, setBloqueios] = useState<BloqueioApi[]>([])
  const [salvandoBloqueio, setSalvandoBloqueio] = useState(false)
  const [formBloqueio, setFormBloqueio] = useState(formularioBloqueioVazio)
  const [conflitoBloqueio, setConflitoBloqueio] = useState<{
    dados: NovoBloqueio
    mensagem: string
  } | null>(null)

  const loadBloqueios = useCallback(async () => {
    try {
      setBloqueios(await listarBloqueios())
    } catch (error) {
      showError('Erro ao carregar bloqueios', mensagemDeErro(error))
    }
  }, [showError])

  const loadHours = useCallback(async (id: string) => {
    setIsLoading(true)
    setErro(null)
    try {
      setHours(periodosParaTela(await obterFuncionamento(id)))
    } catch (error) {
      setErro(mensagemDeErro(error, 'Não foi possível carregar os horários.'))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard'
    ;(async () => {
      try {
        const lista = await listarBarbeiros()
        setBarbeiros(lista)
        const primeiroAtivo = lista.find((b) => b.ativo) ?? lista[0]
        if (primeiroAtivo) {
          setBarbeiroId(primeiroAtivo.id)
          await loadHours(primeiroAtivo.id)
        } else {
          setIsLoading(false)
        }
      } catch (error) {
        setErro(mensagemDeErro(error, 'Não foi possível carregar os profissionais.'))
        setIsLoading(false)
      }
    })()
    loadBloqueios()
  }, [loadHours, loadBloqueios])

  const handleBarbeiroChange = (id: string) => {
    setBarbeiroId(id)
    loadHours(id)
  }

  const updateDay = (day: keyof WorkingHours, field: keyof DaySchedule, value: string | boolean) => {
    setHours({
      ...hours,
      [day]: {
        ...hours[day],
        [field]: value
      }
    })
  }

  const handleSave = async () => {
    if (!barbeiroId) return
    setIsSaving(true)
    try {
      const periodos = await definirFuncionamento(barbeiroId, telaParaPeriodos(hours))
      setHours(periodosParaTela(periodos))
      showSuccess('Horários salvos!', 'As configurações foram atualizadas com sucesso.')
    } catch (error) {
      showError('Erro ao salvar', mensagemDeErro(error))
    } finally {
      setIsSaving(false)
    }
  }

  const montarDadosBloqueio = (): NovoBloqueio | null => {
    const base = {
      barbeiroId: formBloqueio.barbeiroId || undefined,
      motivo: formBloqueio.motivo.trim() || undefined
    }

    if (formBloqueio.modo === 'um-dia') {
      if (!formBloqueio.data || !formBloqueio.horaInicio || !formBloqueio.horaFim) {
        showError('Confira o bloqueio', 'Informe o dia, o início e o fim.')
        return null
      }
      if (formBloqueio.horaFim <= formBloqueio.horaInicio) {
        showError('Confira o bloqueio', 'O fim deve ser depois do início.')
        return null
      }
      return {
        ...base,
        dataInicio: formBloqueio.data,
        dataFim: formBloqueio.data,
        horaInicio: formBloqueio.horaInicio,
        horaFim: formBloqueio.horaFim
      }
    }

    if (!formBloqueio.dataInicio || !formBloqueio.dataFim) {
      showError('Confira o período', 'Informe o primeiro e o último dia.')
      return null
    }
    if (formBloqueio.dataFim < formBloqueio.dataInicio) {
      showError('Confira o período', 'O último dia deve ser igual ou depois do primeiro dia.')
      return null
    }

    const dias = diferencaDias(formBloqueio.dataInicio, formBloqueio.dataFim) + 1
    if (dias > 366) {
      showError('Confira o período', 'O bloqueio pode ter no máximo 366 dias.')
      return null
    }

    if (formBloqueio.diaInteiro) {
      // A API grava o fim à meia-noite do dia seguinte, para o
      // último dia escolhido ficar bloqueado por inteiro.
      return {
        ...base,
        dataInicio: formBloqueio.dataInicio,
        dataFim: somarDias(formBloqueio.dataFim, 1),
        horaInicio: '00:00',
        horaFim: '00:00'
      }
    }

    if (!formBloqueio.horaInicio || !formBloqueio.horaFim) {
      showError('Confira o período', 'Informe o horário inicial e o horário final.')
      return null
    }
    if (
      formBloqueio.dataInicio === formBloqueio.dataFim &&
      formBloqueio.horaFim <= formBloqueio.horaInicio
    ) {
      showError('Confira o período', 'O fim deve ser depois do início.')
      return null
    }
    return {
      ...base,
      dataInicio: formBloqueio.dataInicio,
      dataFim: formBloqueio.dataFim,
      horaInicio: formBloqueio.horaInicio,
      horaFim: formBloqueio.horaFim
    }
  }

  const enviarBloqueio = async (dados: NovoBloqueio) => {
    setSalvandoBloqueio(true)
    try {
      const bloqueio = await criarBloqueio(dados)
      setConflitoBloqueio(null)
      setFormBloqueio(formularioBloqueioVazio())
      await loadBloqueios()
      showSuccess(
        bloqueio.periodo ? 'Período bloqueado!' : 'Bloqueio criado!',
        bloqueio.periodo
          ? 'Os dias escolhidos não estarão disponíveis para agendamento.'
          : 'O horário não estará disponível para agendamento.'
      )
    } catch (error) {
      if (error instanceof ErroApi && error.codigo === 'bloqueio_com_agendamentos') {
        setConflitoBloqueio({ dados, mensagem: error.message })
      } else {
        showError('Erro ao criar bloqueio', mensagemDeErro(error))
      }
    } finally {
      setSalvandoBloqueio(false)
    }
  }

  const handleCriarBloqueio = async (e: React.FormEvent) => {
    e.preventDefault()
    const dados = montarDadosBloqueio()
    if (dados) await enviarBloqueio(dados)
  }

  const handleConfirmarBloqueioComConflitos = async () => {
    if (!conflitoBloqueio) return
    await enviarBloqueio({ ...conflitoBloqueio.dados, confirmarConflitos: true })
  }

  const handleRemoverBloqueio = async (id: string) => {
    try {
      await removerBloqueio(id)
      setBloqueios((prev) => prev.filter((bloqueio) => bloqueio.id !== id))
      showSuccess('Bloqueio removido!', 'O horário voltou a ficar disponível.')
    } catch (error) {
      showError('Erro ao remover bloqueio', mensagemDeErro(error))
    }
  }

  const resumoBloqueio = (bloqueio: BloqueioApi) => {
    if (bloqueio.diaInteiro && bloqueio.periodo) {
      return `${formatarDataBloqueio(bloqueio.dataInicio)} até ${formatarDataBloqueio(
        bloqueio.ultimoDiaBloqueado
      )} • dia inteiro`
    }
    if (bloqueio.diaInteiro) {
      return `${formatarDataBloqueio(bloqueio.dataInicio)} • dia inteiro`
    }
    if (bloqueio.periodo) {
      return `${formatarDataBloqueio(bloqueio.dataInicio)} às ${bloqueio.horaInicio} até ${formatarDataBloqueio(
        bloqueio.dataFim
      )} às ${bloqueio.horaFim}`
    }
    return `${formatarDataBloqueio(bloqueio.data)} • ${bloqueio.horaInicio} às ${bloqueio.horaFim}`
  }

  const formatarDataBloqueio = (data: string) => {
    const [ano, mes, dia] = data.split('-').map(Number)
    return new Date(ano, mes - 1, dia).toLocaleDateString('pt-BR', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    })
  }


  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-text-dim">Carregando horários...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-8">
      {/* Header */}
      <div className="animate-fade-in flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">Horários de Funcionamento</h1>
          <p className="text-text-dim">Configure os horários de atendimento de cada profissional</p>
        </div>
        {barbeiros.length > 0 && (
          <select
            value={barbeiroId}
            onChange={(e) => handleBarbeiroChange(e.target.value)}
            className="px-4 py-2.5 bg-surface border border-border rounded-full text-text focus:outline-none focus:border-gold transition-colors"
            aria-label="Profissional"
          >
            {barbeiros.map((barbeiro) => (
              <option key={barbeiro.id} value={barbeiro.id}>
                {barbeiro.nome}{barbeiro.ativo ? '' : ' (inativo)'}
              </option>
            ))}
          </select>
        )}
      </div>

      {erro && (
        <div className="card text-center py-8">
          <p className="text-text font-semibold mb-2">Erro ao carregar horários</p>
          <p className="text-text-dim mb-6">{erro}</p>
          <button
            onClick={() => barbeiroId && loadHours(barbeiroId)}
            className="btn btn-primary"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {barbeiros.length === 0 && !erro && (
        <div className="card text-center py-12">
          <p className="text-text-dim">
            Cadastre um profissional na tela de Profissionais para configurar os horários.
          </p>
        </div>
      )}

      {/* Days Schedule */}
      <div className="grid gap-4 animate-fade-in-delayed">
        {Object.entries(hours).map(([day, schedule]) => (
          <div key={day} className="card">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-text">
                {dayNames[day as keyof typeof dayNames]}
              </h3>
              <label className="flex items-center gap-2 cursor-pointer">
                <span className="text-sm text-text-dim">Aberto</span>
                <input
                  type="checkbox"
                  checked={schedule.enabled}
                  onChange={(e) => updateDay(day as keyof WorkingHours, 'enabled', e.target.checked)}
                  className="w-5 h-5 rounded border-border bg-surface text-gold focus:ring-2 focus:ring-gold/60"
                />
              </label>
            </div>

            {schedule.enabled && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs text-text-dim mb-1">Abertura</label>
                  <input
                    type="time"
                    value={schedule.openTime}
                    onChange={(e) => updateDay(day as keyof WorkingHours, 'openTime', e.target.value)}
                    className="w-full px-3 py-2 bg-surface border border-border rounded-lg text-text text-sm focus:outline-none focus:border-gold transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-text-dim mb-1">Fechamento</label>
                  <input
                    type="time"
                    value={schedule.closeTime}
                    onChange={(e) => updateDay(day as keyof WorkingHours, 'closeTime', e.target.value)}
                    className="w-full px-3 py-2 bg-surface border border-border rounded-lg text-text text-sm focus:outline-none focus:border-gold transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-text-dim mb-1">Pausa Início</label>
                  <input
                    type="time"
                    value={schedule.breakStart}
                    onChange={(e) => updateDay(day as keyof WorkingHours, 'breakStart', e.target.value)}
                    className="w-full px-3 py-2 bg-surface border border-border rounded-lg text-text text-sm focus:outline-none focus:border-gold transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-text-dim mb-1">Pausa Fim</label>
                  <input
                    type="time"
                    value={schedule.breakEnd}
                    onChange={(e) => updateDay(day as keyof WorkingHours, 'breakEnd', e.target.value)}
                    className="w-full px-3 py-2 bg-surface border border-border rounded-lg text-text text-sm focus:outline-none focus:border-gold transition-colors"
                  />
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Save Button */}
      <div className="flex justify-end">
        <button
          onClick={handleSave}
          disabled={isSaving || !barbeiroId}
          className="btn btn-primary min-w-[200px]"
        >
          {isSaving ? 'Salvando...' : 'Salvar Alterações'}
        </button>
      </div>

      {/* Bloqueios de agenda */}
      <div className="animate-fade-in-delayed">
        <h2 className="text-2xl font-bold text-text mb-2">Bloqueios de Agenda</h2>
        <p className="text-sm text-text-dim mb-6">
          Bloqueie um horário, um dia ou um período de folga, compromisso ou manutenção. O
          bloqueio pode ser aplicado a um profissional específico ou a toda a barbearia.
        </p>

        <form onSubmit={handleCriarBloqueio} className="card mb-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <div className="sm:col-span-2 md:col-span-3">
              <span className="block text-sm font-medium text-text mb-2">Tipo de bloqueio</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de bloqueio">
                {(
                  [
                    ['um-dia', 'Um dia'],
                    ['periodo', 'Período']
                  ] as const
                ).map(([modo, rotulo]) => (
                  <button
                    key={modo}
                    type="button"
                    aria-pressed={formBloqueio.modo === modo}
                    onClick={() =>
                      setFormBloqueio((atual) => ({
                        ...atual,
                        modo,
                        dataInicio: atual.dataInicio || atual.data,
                        dataFim: atual.dataFim || atual.data
                      }))
                    }
                    className={`rounded-xl border px-2 py-2.5 text-sm transition ${
                      formBloqueio.modo === modo
                        ? 'border-gold bg-gold text-[#1b1408] font-semibold'
                        : 'border-border bg-surface text-text-dim hover:border-gold/50 hover:text-text'
                    }`}
                  >
                    {rotulo}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-text mb-2">Profissional</label>
              <select
                value={formBloqueio.barbeiroId}
                onChange={(e) => setFormBloqueio({ ...formBloqueio, barbeiroId: e.target.value })}
                className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                aria-label="Profissional do bloqueio"
              >
                <option value="">Toda a barbearia</option>
                {barbeiros.map((barbeiro) => (
                  <option key={barbeiro.id} value={barbeiro.id}>
                    {barbeiro.nome}
                  </option>
                ))}
              </select>
            </div>

            {formBloqueio.modo === 'um-dia' ? (
              <div>
                <label className="block text-sm font-medium text-text mb-2">Data</label>
                <input
                  type="date"
                  value={formBloqueio.data}
                  min={hojeLocal()}
                  onChange={(e) => setFormBloqueio({ ...formBloqueio, data: e.target.value })}
                  className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                  aria-label="Data do bloqueio"
                  required
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-sm font-medium text-text mb-2">Primeiro dia</label>
                  <input
                    type="date"
                    value={formBloqueio.dataInicio}
                    min={hojeLocal()}
                    onChange={(e) =>
                      setFormBloqueio((atual) => ({
                        ...atual,
                        dataInicio: e.target.value,
                        dataFim:
                          atual.dataFim && atual.dataFim >= e.target.value
                            ? atual.dataFim
                            : e.target.value
                      }))
                    }
                    className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                    aria-label="Primeiro dia do bloqueio"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-text mb-2">Último dia</label>
                  <input
                    type="date"
                    value={formBloqueio.dataFim}
                    min={formBloqueio.dataInicio || hojeLocal()}
                    onChange={(e) => setFormBloqueio({ ...formBloqueio, dataFim: e.target.value })}
                    className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                    aria-label="Último dia do bloqueio"
                    required
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-text mb-2">Motivo (opcional)</label>
              <input
                type="text"
                value={formBloqueio.motivo}
                maxLength={200}
                onChange={(e) => setFormBloqueio({ ...formBloqueio, motivo: e.target.value })}
                className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                placeholder={formBloqueio.modo === 'periodo' ? 'Ex: Férias' : 'Ex: Folga'}
              />
            </div>

            {formBloqueio.modo === 'periodo' && (
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formBloqueio.diaInteiro}
                    onChange={(e) =>
                      setFormBloqueio({ ...formBloqueio, diaInteiro: e.target.checked })
                    }
                    className="w-5 h-5 rounded border-border bg-surface text-gold focus:ring-2 focus:ring-gold/60"
                  />
                  <span className="text-sm text-text">Dia inteiro</span>
                </label>
              </div>
            )}

            {(formBloqueio.modo === 'um-dia' || !formBloqueio.diaInteiro) && (
              <>
                <div>
                  <label className="block text-sm font-medium text-text mb-2">
                    {formBloqueio.modo === 'periodo' ? 'Horário inicial' : 'Início'}
                  </label>
                  <input
                    type="time"
                    value={formBloqueio.horaInicio}
                    onChange={(e) =>
                      setFormBloqueio({ ...formBloqueio, horaInicio: e.target.value })
                    }
                    className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                    aria-label="Horário inicial do bloqueio"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-text mb-2">
                    {formBloqueio.modo === 'periodo' ? 'Horário final' : 'Fim'}
                  </label>
                  <input
                    type="time"
                    value={formBloqueio.horaFim}
                    onChange={(e) => setFormBloqueio({ ...formBloqueio, horaFim: e.target.value })}
                    className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                    aria-label="Horário final do bloqueio"
                    required
                  />
                </div>
              </>
            )}

            {formBloqueio.modo === 'periodo' && (
              <p className="sm:col-span-2 md:col-span-3 text-xs text-text-dim">
                {formBloqueio.diaInteiro
                  ? 'Todos os dias do primeiro ao último ficam bloqueados por inteiro.'
                  : 'O bloqueio vale do horário inicial do primeiro dia até o horário final do último dia.'}
              </p>
            )}

            <div className="flex items-end sm:col-span-2 md:col-span-1">
              <button
                type="submit"
                disabled={salvandoBloqueio}
                className="btn btn-primary w-full"
              >
                {salvandoBloqueio
                  ? 'Bloqueando...'
                  : formBloqueio.modo === 'periodo'
                    ? 'Bloquear Período'
                    : 'Bloquear Horário'}
              </button>
            </div>
          </div>
        </form>

        {bloqueios.length === 0 ? (
          <div className="card text-center py-8">
            <p className="text-text-dim">Nenhum bloqueio futuro cadastrado</p>
          </div>
        ) : (
          <div className="grid gap-3">
            {bloqueios.map((bloqueio) => (
              <div
                key={bloqueio.id}
                className="card flex items-center justify-between gap-4"
              >
                <div>
                  <p className="text-text font-medium capitalize">{resumoBloqueio(bloqueio)}</p>
                  <p className="text-sm text-text-dim">
                    {bloqueio.barbeiroNome ?? 'Toda a barbearia'}
                    {bloqueio.periodo
                      ? ` • ${bloqueio.quantidadeDias} dias`
                      : ''}
                    {bloqueio.motivo ? ` • ${bloqueio.motivo}` : ''}
                  </p>
                </div>
                <button
                  onClick={() => handleRemoverBloqueio(bloqueio.id)}
                  className="btn btn-outline text-red-400 border-red-500/20 hover:bg-red-500/10 whitespace-nowrap"
                >
                  Remover
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <DeleteConfirmModal
        isOpen={conflitoBloqueio !== null}
        title="Agendamentos neste intervalo"
        message={conflitoBloqueio?.mensagem ?? ''}
        confirmLabel="Criar bloqueio"
        loadingLabel="Bloqueando..."
        onConfirm={handleConfirmarBloqueioComConflitos}
        onCancel={() => setConflitoBloqueio(null)}
        isDeleting={salvandoBloqueio}
      />
    </div>
  )
}
