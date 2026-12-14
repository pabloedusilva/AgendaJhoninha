import { useEffect, useState, useCallback } from 'react'
import { useNotification } from '../../contexts/NotificationContext'
import {
  criarBloqueio,
  definirFuncionamento,
  listarBarbeiros,
  listarBloqueios,
  mensagemDeErro,
  obterFuncionamento,
  removerBloqueio,
  type BarbeiroApi,
  type BloqueioApi,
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
  const [formBloqueio, setFormBloqueio] = useState({
    barbeiroId: '',
    data: '',
    horaInicio: '',
    horaFim: '',
    motivo: ''
  })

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
    document.title = 'AgendaJhoninha - Dashboard | Horários de Funcionamento'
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

  const handleCriarBloqueio = async (e: React.FormEvent) => {
    e.preventDefault()
    setSalvandoBloqueio(true)
    try {
      await criarBloqueio({
        barbeiroId: formBloqueio.barbeiroId || undefined,
        data: formBloqueio.data,
        horaInicio: formBloqueio.horaInicio,
        horaFim: formBloqueio.horaFim,
        motivo: formBloqueio.motivo.trim() || undefined
      })
      setFormBloqueio({ barbeiroId: '', data: '', horaInicio: '', horaFim: '', motivo: '' })
      await loadBloqueios()
      showSuccess('Bloqueio criado!', 'O horário não estará disponível para agendamento.')
    } catch (error) {
      showError('Erro ao criar bloqueio', mensagemDeErro(error))
    } finally {
      setSalvandoBloqueio(false)
    }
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
          Bloqueie horários específicos (folga, compromisso, manutenção). Sem profissional
          selecionado, o bloqueio vale para toda a barbearia.
        </p>

        <form onSubmit={handleCriarBloqueio} className="card mb-6">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-text mb-2">Profissional</label>
              <select
                value={formBloqueio.barbeiroId}
                onChange={(e) => setFormBloqueio({ ...formBloqueio, barbeiroId: e.target.value })}
                className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
              >
                <option value="">Toda a barbearia</option>
                {barbeiros.map((barbeiro) => (
                  <option key={barbeiro.id} value={barbeiro.id}>
                    {barbeiro.nome}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-text mb-2">Data</label>
              <input
                type="date"
                value={formBloqueio.data}
                onChange={(e) => setFormBloqueio({ ...formBloqueio, data: e.target.value })}
                className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text mb-2">Motivo (opcional)</label>
              <input
                type="text"
                value={formBloqueio.motivo}
                onChange={(e) => setFormBloqueio({ ...formBloqueio, motivo: e.target.value })}
                className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text placeholder:text-muted focus:outline-none focus:border-gold transition-colors"
                placeholder="Ex: Folga"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text mb-2">Início</label>
              <input
                type="time"
                value={formBloqueio.horaInicio}
                onChange={(e) => setFormBloqueio({ ...formBloqueio, horaInicio: e.target.value })}
                className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text mb-2">Fim</label>
              <input
                type="time"
                value={formBloqueio.horaFim}
                onChange={(e) => setFormBloqueio({ ...formBloqueio, horaFim: e.target.value })}
                className="w-full px-4 py-3 bg-surface border border-border rounded-xl text-text focus:outline-none focus:border-gold transition-colors"
                required
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={salvandoBloqueio}
                className="btn btn-primary w-full"
              >
                {salvandoBloqueio ? 'Bloqueando...' : 'Bloquear Horário'}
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
                  <p className="text-text font-medium capitalize">
                    {formatarDataBloqueio(bloqueio.data)} • {bloqueio.horaInicio} às{' '}
                    {bloqueio.horaFim}
                  </p>
                  <p className="text-sm text-text-dim">
                    {bloqueio.barbeiroNome ?? 'Toda a barbearia'}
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
    </div>
  )
}
